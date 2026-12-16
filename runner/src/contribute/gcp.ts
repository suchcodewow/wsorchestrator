/**
 * Contribute's GCP side: reading a workshop's project into snapshot items,
 * reaching its GKE cluster, and replaying a kept change into a new project.
 *
 * Everything in the project is read in one listing from Cloud Asset Inventory,
 * so a resource of a kind nobody thought of is still captured. The listing is
 * billed to the workshop's own project (`x-goog-user-project`), which is why
 * gcp-base turns `cloudasset.googleapis.com` on there. The runner's service
 * account is owner on the workshops folder, so it may name the project.
 *
 * Calls go through `fetch` with a token from google-auth-library rather than
 * the auth client's own transport, so tests can stand in for Google.
 */

import { GoogleAuth } from "google-auth-library";

import type { RunRow } from "../db.js";
import { summarize, withRetry } from "../retry.js";
import { hashBody, SECRET_REDACTED, stripVolatile } from "./canonical.js";
import { fillPlaceholders, fillString, unfilled } from "./placeholders.js";
import type { ApplyContext, ApplyOutcome, ClusterConnection, CloudReader, Recipe, SnapshotGap, SnapshotItem } from "./types.js";

const CLOUD_ASSET_API = "https://cloudasset.googleapis.com/v1";
const CONTAINER_API = "https://container.googleapis.com/v1";
const SCOPES = ["https://www.googleapis.com/auth/cloud-platform"];

/** ListAssets' largest page. */
const PAGE_SIZE = 500;
/** 50,000 resources: far past any workshop, and a stop for a listing that never ends. */
const MAX_PAGES = 100;

/** How long a replayed step's long-running operation may take: a GKE node pool or a Cloud SQL instance fits. */
const OPERATION_DEADLINE_MS = 30 * 60 * 1000;
const FIRST_POLL_MS = 250;
const MAX_POLL_MS = 10_000;

/** Statuses retried before an answer is taken as Google's. */
const TRANSIENT_STATUS = new Set([429, 500, 502, 503, 504]);

/* ------------------------------------------------------------------ */
/* Talking to Google                                                   */
/* ------------------------------------------------------------------ */

let auth: GoogleAuth | undefined;

/** A bearer token for the runner's own credentials. */
async function accessToken(): Promise<string> {
  auth ??= new GoogleAuth({ scopes: SCOPES });
  const token = await auth.getAccessToken();
  if (!token) throw new Error("google-auth-library returned no access token for the runner's credentials");
  return token;
}

type GoogleReply = { status: number; data: unknown };

const isOk = (status: number) => status >= 200 && status < 300;

/**
 * One call to a Google API. Any status comes back as a reply; rate limiting and
 * a passing 5xx are retried first, and only a call that never got an answer
 * throws.
 */
async function google(
  method: "GET" | "POST" | "PUT" | "PATCH",
  url: string,
  opts: { label: string; body?: unknown; quotaProject?: string },
): Promise<GoogleReply> {
  return withRetry(
    async () => {
      const headers: Record<string, string> = { authorization: `Bearer ${await accessToken()}`, accept: "application/json" };
      if (opts.body !== undefined) headers["content-type"] = "application/json";
      if (opts.quotaProject) headers["x-goog-user-project"] = opts.quotaProject;
      const res = await fetch(url, {
        method,
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: AbortSignal.timeout(60_000),
      });
      const text = await res.text();
      let data: unknown = text;
      try {
        data = text ? JSON.parse(text) : undefined;
      } catch {
        // Not JSON: keep the text, which an error message can quote.
      }
      if (TRANSIENT_STATUS.has(res.status)) {
        throw Object.assign(new Error(googleMessage({ status: res.status, data })), { status: res.status });
      }
      return { status: res.status, data };
    },
    { label: opts.label },
  );
}

/** Google's own words for a failed reply. */
function googleMessage(reply: GoogleReply): string {
  const data = reply.data as { error?: { message?: unknown; status?: unknown; errors?: { message?: unknown }[] } } | string | undefined;
  if (typeof data === "string" && data.trim()) return `HTTP ${reply.status}: ${data.replace(/\s+/g, " ").trim().slice(0, 300)}`;
  if (data && typeof data === "object" && data.error) {
    const e = data.error;
    const message = typeof e.message === "string" ? e.message : e.errors?.map((x) => x.message).find((m) => typeof m === "string");
    const code = typeof e.status === "string" ? ` ${e.status}` : "";
    if (typeof message === "string") return `HTTP ${reply.status}${code}: ${message}`;
  }
  return `HTTP ${reply.status}`;
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);

function projectOf(run: RunRow): string | undefined {
  return str(run.gcp_project_id) ?? str(run.outputs?.gcp_project_id);
}

/* ------------------------------------------------------------------ */
/* Reading the project                                                 */
/* ------------------------------------------------------------------ */

type Asset = {
  name?: string;
  assetType?: string;
  ancestors?: string[];
  resource?: { data?: Record<string, unknown>; location?: string; parent?: string };
};

type AssetPage = { assets?: Asset[]; nextPageToken?: string };

/**
 * Asset types that only reflect other assets or Google's own bookkeeping, so
 * every capture would show them changing without anyone having done anything.
 */
const SKIPPED_TYPES = new Map<string, string>([
  // API enablements: Terraform's and every dependency Google turns on with them.
  ["serviceusage.googleapis.com/Service", "API enablements"],
  // Keys rotate on their own (Google-managed) and a key's material is a credential.
  ["iam.googleapis.com/ServiceAccountKey", "service account keys"],
  // Project-wide metadata, whose fingerprint moves whenever GKE or the console writes to it.
  ["compute.googleapis.com/Project", "Compute project metadata"],
  // The project, its billing and its OS inventory belong to the build and to Google.
  ["cloudresourcemanager.googleapis.com/Project", "the project itself"],
  ["cloudbilling.googleapis.com/ProjectBillingInfo", "billing"],
  ["osconfig.googleapis.com/Inventory", "OS inventory reports"],
]);

/** Kubernetes objects Cloud Asset mirrors from GKE: the cluster reader reads them from the cluster itself. */
const isKubernetesType = (type: string) => /(^|\.)k8s\.io\//.test(type);

/** Nodes, their disks, instance groups and firewalls that GKE makes and replaces for a cluster. */
function isGkeManaged(type: string, name: string, data: Record<string, unknown>): boolean {
  if (!type.startsWith("compute.googleapis.com/")) return false;
  const last = name.split("/").pop() ?? "";
  if (last.startsWith("gke-") || (typeof data.name === "string" && data.name.startsWith("gke-"))) return true;
  const labels = data.labels;
  return !!labels && typeof labels === "object" && Object.keys(labels).some((k) => k.startsWith("goog-gke-"));
}

/** Why an asset is left out, or undefined to keep it. */
function skipReason(type: string, name: string, data: Record<string, unknown>): string | undefined {
  const skipped = SKIPPED_TYPES.get(type);
  if (skipped) return skipped;
  if (isKubernetesType(type)) return "Kubernetes objects (read from the cluster)";
  if (isGkeManaged(type, name, data)) return "GKE-managed nodes and their parts";
  return undefined;
}

/**
 * Fields GCP changes by itself, beyond the shared set: numeric ids handed out
 * at creation, runtime state, and links to what Google manages for a resource.
 */
const GCP_VOLATILE = [
  "selfLinkWithId",
  "metageneration",
  "timeStorageClassUpdated",
  "currentMasterVersion",
  "currentNodeVersion",
  "currentNodeCount",
  "conditions",
  "statusMessage",
  "instanceGroupUrls",
  "cpuPlatform",
  "satisfiesPzs",
  "satisfiesPzi",
  "lastModifiedTime",
  "effectiveTime",
];

/** Keys whose names say they change on their own: `fingerprint`, `labelFingerprint`, `lastStartTimestamp`. */
const VOLATILE_PATTERN = /(^fingerprint$|Fingerprint$|Timestamp$)/;

const isNumericId = (v: unknown) => typeof v === "number" || (typeof v === "string" && /^\d+$/.test(v));

/** A key name that says its value is a credential, compared without case, `_` or `-`. */
const SECRET_NAME =
  /(password|passwd|secret|privatekey|clientkey|apikey|accesskey|accesstoken|refreshtoken|authtoken|bearertoken|credential|^token$)/;
const looksSecretName = (name: string) => SECRET_NAME.test(name.toLowerCase().replace(/[-_\s]/g, ""));

/** A reference to where a secret lives (`projects/p/secrets/s`), which is configuration, not the secret. */
const isReference = (v: string) => /^(projects\/|\/\/|https:\/\/)/.test(v);

const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;

/**
 * A copy of `value` with every secret-looking value replaced: a string under a
 * secret-sounding key, the `value` of a `{ key|name, value }` pair whose name is
 * secret-sounding (instance metadata, environment variables), and any PEM
 * private key wherever it sits.
 */
function redactSecrets(value: unknown): unknown {
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return PRIVATE_KEY.test(v) ? SECRET_REDACTED : v;
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== "object") return v;
    const obj = v as Record<string, unknown>;
    const pairName = str(obj.key) ?? str(obj.name);
    const secretPair = pairName !== undefined && looksSecretName(pairName) && "value" in obj;
    const out: Record<string, unknown> = {};
    for (const [k, inner] of Object.entries(obj)) {
      if (secretPair && k === "value" && (typeof inner === "string" || typeof inner === "number")) out[k] = SECRET_REDACTED;
      else if (looksSecretName(k) && typeof inner === "string" && !isReference(inner)) out[k] = SECRET_REDACTED;
      else if (looksSecretName(k) && typeof inner === "number") out[k] = SECRET_REDACTED;
      else out[k] = walk(inner);
    }
    return out;
  };
  return walk(value);
}

/** Drop GCP's own volatile keys, at any depth. */
function dropGcpVolatile(value: unknown): unknown {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== "object") return v;
    const out: Record<string, unknown> = {};
    for (const [k, inner] of Object.entries(v as Record<string, unknown>)) {
      if (VOLATILE_PATTERN.test(k)) continue;
      if (k === "id" && isNumericId(inner)) continue;
      out[k] = walk(inner);
    }
    return out;
  };
  return stripVolatile(walk(value), GCP_VOLATILE);
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Write this workshop's project id as `{{project_id}}` and its number as
 * `{{project_number}}`, so the same resource in two workshops reads the same.
 */
function genericizeProject(projectId: string, projectNumber: string | undefined): (s: string) => string {
  const id = new RegExp(escapeRegExp(projectId), "g");
  const number = projectNumber ? new RegExp(`(?<!\\d)${escapeRegExp(projectNumber)}(?!\\d)`, "g") : undefined;
  return (s) => {
    const out = s.replace(id, "{{project_id}}");
    return number ? out.replace(number, "{{project_number}}") : out;
  };
}

function mapStrings(value: unknown, fn: (s: string) => string): unknown {
  if (typeof value === "string") return fn(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, mapStrings(v, fn)]));
  }
  return value;
}

/**
 * An asset's key: its full name with the `//` and every `projects/<this
 * project>` segment taken out, so `//compute.googleapis.com/projects/p/zones/z/instances/vm`
 * is `compute.googleapis.com/zones/z/instances/vm` in any workshop. The project
 * named anywhere else in it is genericized as in the body.
 */
function assetKey(name: string, projectId: string, projectNumber: string | undefined, generic: (s: string) => string): string {
  const segments = name.replace(/^\/\//, "").split("/");
  const kept: string[] = [];
  for (let i = 0; i < segments.length; i++) {
    if (segments[i] === "projects" && (segments[i + 1] === projectId || (projectNumber && segments[i + 1] === projectNumber))) {
      i++;
      continue;
    }
    kept.push(segments[i]);
  }
  return generic(kept.join("/"));
}

/** What a person would call it: its display name, else the last part of its own name. */
function displayName(name: string, data: Record<string, unknown>): string {
  const named = str(data.displayName) ?? str(data.email) ?? str(data.name);
  return (named ?? name).split("/").pop() || name;
}

/** The project's number, from an asset's ancestry (`projects/123`, then folders). */
function numberFrom(asset: Asset): string | undefined {
  const first = asset.ancestors?.[0];
  return first?.startsWith("projects/") ? first.slice("projects/".length) : undefined;
}

/** Everything in a workshop's GCP project, one item per Cloud Asset resource. */
export const readGcp: CloudReader = async ({ run, log }) => {
  const items: SnapshotItem[] = [];
  const gaps: SnapshotGap[] = [];
  const gap = (detail: string) => gaps.push({ source: "gcp", detail });

  const projectId = projectOf(run);
  if (!projectId) {
    if (run.clouds.includes("gcp")) gap("The workshop has no GCP project recorded, so there was nothing to read.");
    return { items, gaps };
  }
  if (run.mode !== "workshop") {
    gap("Only a workshop's single GCP project can be read; a challenge's per-competitor projects are not.");
    return { items, gaps };
  }

  let projectNumber: string | undefined;
  let generic = genericizeProject(projectId, undefined);
  const skipped = new Map<string, number>();
  let pageToken: string | undefined;
  let pages = 0;

  do {
    const params = new URLSearchParams({ contentType: "RESOURCE", pageSize: String(PAGE_SIZE) });
    if (pageToken) params.set("pageToken", pageToken);
    const url = `${CLOUD_ASSET_API}/projects/${encodeURIComponent(projectId)}/assets?${params}`;

    let reply: GoogleReply;
    try {
      reply = await google("GET", url, { label: "Cloud Asset Inventory (list assets)", quotaProject: projectId });
    } catch (err) {
      gap(`Could not list the resources in GCP project ${projectId}: ${summarize(err)}`);
      break;
    }
    if (!isOk(reply.status)) {
      gap(`Could not list the resources in GCP project ${projectId}: ${googleMessage(reply)}`);
      break;
    }

    const page = (reply.data ?? {}) as AssetPage;
    for (const asset of Array.isArray(page.assets) ? page.assets : []) {
      try {
        const name = str(asset?.name);
        const type = str(asset?.assetType);
        if (!name || !type) {
          gap("Cloud Asset Inventory returned a resource with no name or type.");
          continue;
        }
        const data = asset.resource?.data;
        if (!data || typeof data !== "object") {
          gap(`${type} ${name}: Cloud Asset Inventory returned no configuration for it.`);
          continue;
        }
        const reason = skipReason(type, name, data);
        if (reason) {
          skipped.set(reason, (skipped.get(reason) ?? 0) + 1);
          continue;
        }
        if (!projectNumber) {
          projectNumber = numberFrom(asset);
          if (projectNumber) generic = genericizeProject(projectId, projectNumber);
        }

        const body = mapStrings(dropGcpVolatile(redactSecrets(data)), generic);
        const location = str(asset.resource?.location);
        items.push({
          source: "gcp",
          kind: type,
          key: assetKey(name, projectId, projectNumber, generic),
          name: displayName(name, data),
          ...(location ? { group: location } : {}),
          body,
          hash: hashBody(body),
        });
      } catch (err) {
        gap(`${asset?.assetType ?? "A resource"} ${asset?.name ?? ""}: could not be read (${summarize(err)}).`);
      }
    }

    pageToken = str(page.nextPageToken);
    if (pageToken && ++pages >= MAX_PAGES) {
      gap(`Stopped after ${MAX_PAGES} pages of resources; the rest of GCP project ${projectId} was not read.`);
      break;
    }
  } while (pageToken);

  const skippedNote = [...skipped].map(([why, n]) => `${n} ${why}`).join(", ");
  await log(`GCP: read ${items.length} resource(s) in ${projectId}${skippedNote ? `; left out ${skippedNote}` : ""}.`);
  return { items, gaps };
};

/* ------------------------------------------------------------------ */
/* The cluster                                                         */
/* ------------------------------------------------------------------ */

/** The workshop's GKE cluster, reached as the runner, or null when it has none. */
export async function gcpCluster(run: RunRow): Promise<ClusterConnection | null> {
  const name = str(run.outputs?.gke_cluster_name);
  const location = str(run.outputs?.gke_cluster_location);
  const projectId = projectOf(run);
  if (!name || !location || !projectId) return null;

  const url = `${CONTAINER_API}/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(location)}/clusters/${encodeURIComponent(name)}`;
  const reply = await google("GET", url, { label: "GKE (get cluster)", quotaProject: projectId });
  if (reply.status === 404) return null;
  if (!isOk(reply.status)) throw new Error(`Could not read GKE cluster ${name}: ${googleMessage(reply)}`);

  const cluster = reply.data as { endpoint?: unknown; masterAuth?: { clusterCaCertificate?: unknown } };
  const endpoint = str(cluster.endpoint);
  const ca = str(cluster.masterAuth?.clusterCaCertificate);
  if (!endpoint || !ca) throw new Error(`GKE cluster ${name} has no endpoint or CA certificate yet.`);

  return { cloud: "gcp", server: `https://${endpoint}`, certificateAuthorityData: ca, token: await accessToken() };
}

/* ------------------------------------------------------------------ */
/* Replaying a recipe                                                  */
/* ------------------------------------------------------------------ */

/**
 * Every project a URL names: each `projects/<x>` in its path, and in its query
 * the `project`/`projectId` parameters (Cloud Storage's bucket insert) and any
 * `projects/<x>` a parameter carries.
 */
function projectsNamedBy(url: URL): string[] {
  const named: string[] = [];
  const fromPath = (text: string) => {
    for (const m of text.matchAll(/(?:^|\/)projects\/([^/:?#]+)/g)) named.push(m[1]);
  };
  let path = url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    // A malformed escape: read the path as it is.
  }
  fromPath(path);
  for (const [k, v] of url.searchParams) {
    if (k === "project" || k === "projectId") named.push(v);
    fromPath(v);
  }
  return named;
}

/** Why a step's URL may not be called for this project, or undefined when it may. */
function targetRefusal(rawUrl: string, projectId: string): string | undefined {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return `${rawUrl} is not a URL`;
  }
  if (url.protocol !== "https:" || !url.hostname.endsWith(".googleapis.com")) return `${url.origin} is not a Google API`;
  const named = projectsNamedBy(url);
  if (named.length === 0) return `${rawUrl} does not name the workshop's project`;
  const other = named.find((p) => p !== projectId);
  if (other !== undefined) return `${rawUrl} targets project ${other}, not the workshop's project ${projectId}`;
  return undefined;
}

type Operation = {
  name?: unknown;
  done?: unknown;
  status?: unknown;
  kind?: unknown;
  selfLink?: unknown;
  error?: { code?: unknown; message?: unknown; errors?: { code?: unknown; message?: unknown }[] };
  statusMessage?: unknown;
};

/**
 * Whether a reply is a long-running operation still to be waited on, and
 * where to ask after it. Two shapes exist: google.longrunning (`name`, `done`),
 * and Compute's and GKE's own (`status` RUNNING or DONE, with a `selfLink`).
 */
function operationOf(reply: unknown, requestUrl: URL): { pollUrl: string; style: "lro" | "status" } | undefined {
  if (!reply || typeof reply !== "object") return undefined;
  const op = reply as Operation;
  const selfLink = str(op.selfLink);
  if (op.kind === "compute#operation" || (typeof op.status === "string" && selfLink?.includes("/operations/"))) {
    return selfLink ? { pollUrl: selfLink, style: "status" } : undefined;
  }
  const name = str(op.name);
  if (name && /(^|\/)operations\//.test(name) && ("done" in op || "metadata" in op)) {
    const version = requestUrl.pathname.split("/").filter(Boolean)[0] ?? "v1";
    return { pollUrl: `${requestUrl.origin}/${version}/${name}`, style: "lro" };
  }
  return undefined;
}

/** Done, and how it ended, or undefined while it is still running. */
function operationResult(op: Operation, style: "lro" | "status"): { error?: string; alreadyExists: boolean } | undefined {
  const finished = style === "lro" ? op.done === true : op.status === "DONE";
  if (!finished) return undefined;
  const e = op.error;
  if (!e) return { alreadyExists: false };
  const first = e.errors?.[0];
  const message = str(e.message) ?? str(first?.message) ?? str(op.statusMessage) ?? "the operation failed";
  // google.rpc.Code 6 is ALREADY_EXISTS; Compute says RESOURCE_ALREADY_EXISTS.
  const alreadyExists = e.code === 6 || e.code === "ALREADY_EXISTS" || first?.code === "RESOURCE_ALREADY_EXISTS";
  return { error: message, alreadyExists };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitForOperation(
  pollUrl: string,
  style: "lro" | "status",
  first: Operation,
  projectId: string,
): Promise<{ error?: string; alreadyExists: boolean }> {
  const poll = new URL(pollUrl);
  // The token goes only to Google.
  if (poll.protocol !== "https:" || !poll.hostname.endsWith(".googleapis.com")) {
    return { error: `the operation is tracked at ${poll.origin}, which is not a Google API`, alreadyExists: false };
  }
  const deadline = Date.now() + OPERATION_DEADLINE_MS;
  let op = first;
  let delay = FIRST_POLL_MS;
  for (;;) {
    const result = operationResult(op, style);
    if (result) return result;
    if (Date.now() > deadline) return { error: `still running after ${OPERATION_DEADLINE_MS / 60_000} minutes`, alreadyExists: false };
    await sleep(delay);
    delay = Math.min(delay * 2, MAX_POLL_MS);
    const reply = await google("GET", pollUrl, { label: "Google (operation status)", quotaProject: projectId });
    if (!isOk(reply.status)) return { error: `could not read the operation: ${googleMessage(reply)}`, alreadyExists: false };
    op = (reply.data ?? {}) as Operation;
  }
}

/** Build a kept GCP change again, as REST calls into this workshop's project and no other. */
export async function applyGcp(ctx: ApplyContext, recipe: Extract<Recipe, { type: "gcp_rest" }>): Promise<ApplyOutcome> {
  const projectId = ctx.placeholders.project_id;
  if (!projectId) return { ok: false, detail: "This workshop has no GCP project to build the change into." };

  const notes: string[] = [];
  for (const [i, step] of recipe.steps.entries()) {
    const label = `step ${i + 1} of ${recipe.steps.length}`;
    const url = fillString(step.url, ctx.placeholders);
    const body = step.body === undefined ? undefined : fillPlaceholders(step.body, ctx.placeholders);

    const missing = unfilled([url, body]);
    if (missing.length) return { ok: false, detail: `${label}: this workshop has no ${missing.map((m) => `{{${m}}}`).join(", ")}.` };
    const refusal = targetRefusal(url, projectId);
    if (refusal) return { ok: false, detail: `${label} refused: ${refusal}.` };

    const alreadyDone = step.alreadyDone ?? [409];
    await ctx.log(`GCP: ${label}, ${step.method} ${url}`);

    let reply: GoogleReply;
    try {
      reply = await google(step.method, url, { label: `Google (${label})`, body, quotaProject: projectId });
    } catch (err) {
      return { ok: false, detail: `${label}: ${summarize(err)}` };
    }

    if (alreadyDone.includes(reply.status)) {
      notes.push(`${label} was already there`);
      continue;
    }
    if (!isOk(reply.status)) return { ok: false, detail: `${label}: ${googleMessage(reply)}` };

    const operation = operationOf(reply.data, new URL(url));
    if (operation) {
      let result: { error?: string; alreadyExists: boolean };
      try {
        result = await waitForOperation(operation.pollUrl, operation.style, reply.data as Operation, projectId);
      } catch (err) {
        return { ok: false, detail: `${label}: ${summarize(err)}` };
      }
      if (result.error) {
        if (result.alreadyExists && alreadyDone.includes(409)) {
          notes.push(`${label} was already there`);
          continue;
        }
        return { ok: false, detail: `${label}: ${result.error}` };
      }
    }
    notes.push(`${label} done`);
  }
  return { ok: true, detail: notes.join("; ") || "nothing to do" };
}
