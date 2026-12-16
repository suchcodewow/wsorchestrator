/**
 * A workshop's Kubernetes cluster, read into snapshot items and written back
 * from kept manifests.
 *
 * Cloud-neutral: each cloud's module works out how to reach its cluster and
 * hands over a `ClusterConnection`; everything here talks to the API server
 * directly. The runner carries no Kubernetes client and no YAML library, so
 * this is plain HTTPS with JSON both ways. Node's global fetch cannot take a
 * per-request CA, which a cluster's self-signed endpoint needs, hence
 * `node:https`.
 *
 * Reading keeps only what a person made: objects inside system namespaces,
 * objects some controller owns, and the defaults every cluster comes with are
 * left out, and what remains is cut down to a manifest that could be applied
 * again. Secret values never leave the cluster; only their key names do.
 */

import https from "node:https";

import { SECRET_REDACTED, hashBody, stripVolatile } from "./canonical.js";
import type { ApplyOutcome, ClusterConnection, SnapshotGap, SnapshotItem } from "./types.js";

/** One kind Contribute reads and applies, with where the API server keeps it. */
export type KubernetesKind = {
  kind: string;
  /** `""` for the core group. */
  group: string;
  version: string;
  plural: string;
  namespaced: boolean;
  /** When `applyManifests` writes it: lower first. */
  applyTier: 0 | 1 | 2 | 3;
};

/**
 * Every kind `readCluster` lists, and the paths `applyManifests` uses for
 * them. Tier 0 is namespaces, 1 what workloads mount or run as, 2 the
 * workloads, 3 what points at workloads.
 */
export const KUBERNETES_KINDS: readonly KubernetesKind[] = [
  { kind: "Namespace", group: "", version: "v1", plural: "namespaces", namespaced: false, applyTier: 0 },
  { kind: "ServiceAccount", group: "", version: "v1", plural: "serviceaccounts", namespaced: true, applyTier: 1 },
  { kind: "Role", group: "rbac.authorization.k8s.io", version: "v1", plural: "roles", namespaced: true, applyTier: 1 },
  { kind: "RoleBinding", group: "rbac.authorization.k8s.io", version: "v1", plural: "rolebindings", namespaced: true, applyTier: 1 },
  { kind: "ClusterRole", group: "rbac.authorization.k8s.io", version: "v1", plural: "clusterroles", namespaced: false, applyTier: 1 },
  {
    kind: "ClusterRoleBinding",
    group: "rbac.authorization.k8s.io",
    version: "v1",
    plural: "clusterrolebindings",
    namespaced: false,
    applyTier: 1,
  },
  { kind: "ConfigMap", group: "", version: "v1", plural: "configmaps", namespaced: true, applyTier: 1 },
  { kind: "Secret", group: "", version: "v1", plural: "secrets", namespaced: true, applyTier: 1 },
  { kind: "PersistentVolumeClaim", group: "", version: "v1", plural: "persistentvolumeclaims", namespaced: true, applyTier: 1 },
  { kind: "Deployment", group: "apps", version: "v1", plural: "deployments", namespaced: true, applyTier: 2 },
  { kind: "StatefulSet", group: "apps", version: "v1", plural: "statefulsets", namespaced: true, applyTier: 2 },
  { kind: "DaemonSet", group: "apps", version: "v1", plural: "daemonsets", namespaced: true, applyTier: 2 },
  { kind: "ReplicaSet", group: "apps", version: "v1", plural: "replicasets", namespaced: true, applyTier: 2 },
  { kind: "Job", group: "batch", version: "v1", plural: "jobs", namespaced: true, applyTier: 2 },
  { kind: "CronJob", group: "batch", version: "v1", plural: "cronjobs", namespaced: true, applyTier: 2 },
  { kind: "Service", group: "", version: "v1", plural: "services", namespaced: true, applyTier: 3 },
  { kind: "Ingress", group: "networking.k8s.io", version: "v1", plural: "ingresses", namespaced: true, applyTier: 3 },
  { kind: "NetworkPolicy", group: "networking.k8s.io", version: "v1", plural: "networkpolicies", namespaced: true, applyTier: 3 },
  {
    kind: "HorizontalPodAutoscaler",
    group: "autoscaling",
    version: "v2",
    plural: "horizontalpodautoscalers",
    namespaced: true,
    applyTier: 3,
  },
];

/** Namespaces the cluster and its cloud own. Nothing in them is read, and nothing is applied to them. */
const SYSTEM_NAMESPACE_PREFIXES = ["kube-", "gke-", "gmp-", "azure-", "calico-", "tigera-", "amazon-"];

/** `ignore` entries are exact names, or a prefix ending in `*`. */
export function isSystemNamespace(name: string, ignore: readonly string[] = []): boolean {
  if (SYSTEM_NAMESPACE_PREFIXES.some((p) => name.startsWith(p))) return true;
  return ignore.some((i) => (i.endsWith("*") ? name.startsWith(i.slice(0, -1)) : name === i));
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

export type KubeRequest = { method: string; path: string; headers: Record<string, string>; body?: string };
export type KubeResponse = { status: number; body: string };
/** Sends one request to the API server. Replaced in tests; nothing else should need to. */
export type KubeTransport = (conn: ClusterConnection, req: KubeRequest) => Promise<KubeResponse>;

const TIMEOUT_MS = 30_000;

/** kubeconfig carries PEM base64-encoded; accept it raw too. */
function pem(data: string): Buffer {
  return data.trimStart().startsWith("-----BEGIN") ? Buffer.from(data) : Buffer.from(data, "base64");
}

const httpsTransport: KubeTransport = (conn, req) =>
  new Promise((resolve, reject) => {
    const url = new URL(conn.server.replace(/\/+$/, "") + req.path);
    const headers = { ...req.headers };
    if (req.body !== undefined) headers["Content-Length"] = String(Buffer.byteLength(req.body));
    const request = https.request(
      {
        method: req.method,
        hostname: url.hostname.replace(/^\[|\]$/g, ""),
        port: url.port || 443,
        path: url.pathname + url.search,
        headers,
        ca: pem(conn.certificateAuthorityData),
        cert: conn.clientCertificateData ? pem(conn.clientCertificateData) : undefined,
        key: conn.clientKeyData ? pem(conn.clientKeyData) : undefined,
        timeout: TIMEOUT_MS,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
        res.on("error", reject);
      },
    );
    request.on("timeout", () => request.destroy(new Error(`${req.method} ${req.path}: no answer after ${TIMEOUT_MS / 1000}s`)));
    request.on("error", reject);
    if (req.body !== undefined) request.write(req.body);
    request.end();
  });

let transport: KubeTransport = httpsTransport;

/** For tests only: route every request through `t`, or back to HTTPS when omitted. */
export function setKubeTransportForTests(t?: KubeTransport): void {
  transport = t ?? httpsTransport;
}

/** A non-2xx answer from the API server. `reason` is the Status object's, such as `NotFound` or `Forbidden`. */
export class KubeError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string | undefined,
    message: string,
  ) {
    super(message);
    this.name = "KubeError";
  }
}

/**
 * One JSON request to the cluster's API server, authenticated from `conn`.
 * Resolves with the parsed answer (or `null` for an empty one); rejects with a
 * `KubeError` for a non-2xx status, using the Status object's message.
 */
export async function requestJson(
  conn: ClusterConnection,
  method: string,
  path: string,
  body?: unknown,
  contentType = "application/json",
): Promise<unknown> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (conn.token) headers.Authorization = `Bearer ${conn.token}`;
  if (body !== undefined) headers["Content-Type"] = contentType;
  const res = await transport(conn, { method, path, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let parsed: unknown = null;
  if (res.body.trim()) {
    try {
      parsed = JSON.parse(res.body);
    } catch {
      parsed = undefined;
    }
  }
  if (res.status < 200 || res.status >= 300) {
    const status = parsed && typeof parsed === "object" ? (parsed as { message?: unknown; reason?: unknown }) : {};
    const message = typeof status.message === "string" ? status.message : res.body.trim().slice(0, 300) || "no message";
    throw new KubeError(
      res.status,
      typeof status.reason === "string" ? status.reason : undefined,
      `${method} ${path}: ${res.status} ${message}`,
    );
  }
  if (parsed === undefined) throw new Error(`${method} ${path}: answer was not JSON`);
  return parsed;
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

function groupVersionPath(group: string, version: string): string {
  return group ? `/apis/${group}/${version}` : `/api/${version}`;
}

function collectionPath(group: string, version: string, plural: string, namespace?: string): string {
  const ns = namespace === undefined ? "" : `/namespaces/${encodeURIComponent(namespace)}`;
  return `${groupVersionPath(group, version)}${ns}/${plural}`;
}

function apiVersionOf(group: string, version: string): string {
  return group ? `${group}/${version}` : version;
}

function splitApiVersion(apiVersion: string): { group: string; version: string } {
  const slash = apiVersion.indexOf("/");
  return slash < 0 ? { group: "", version: apiVersion } : { group: apiVersion.slice(0, slash), version: apiVersion.slice(slash + 1) };
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

type Metadata = {
  name?: string;
  namespace?: string;
  labels?: Record<string, string>;
  annotations?: Record<string, string>;
  ownerReferences?: unknown[];
};
type KubeObject = { metadata?: Metadata; [field: string]: unknown };

/** Every page of a list. */
async function listAll(conn: ClusterConnection, path: string): Promise<KubeObject[]> {
  const out: KubeObject[] = [];
  let cont = "";
  do {
    const query = `?limit=500${cont ? `&continue=${encodeURIComponent(cont)}` : ""}`;
    const page = (await requestJson(conn, "GET", path + query)) as { items?: KubeObject[]; metadata?: { continue?: string } } | null;
    out.push(...(page?.items ?? []));
    cont = page?.metadata?.continue ?? "";
  } while (cont);
  return out;
}

/** Keys dropped at any depth outside `data`, beyond `stripVolatile`'s own: assigned by the cluster, not chosen. */
const K8S_VOLATILE = ["finalizers", "nodePort", "healthCheckNodePort", "volumeName"];

/** Annotations a controller or the API server writes. */
const DROP_ANNOTATIONS = new Set([
  "kubectl.kubernetes.io/last-applied-configuration",
  "kubectl.kubernetes.io/restartedAt",
  "deployment.kubernetes.io/revision",
  "deployment.kubernetes.io/desired-replicas",
  "deployment.kubernetes.io/max-replicas",
  "pv.kubernetes.io/bind-completed",
  "pv.kubernetes.io/bound-by-controller",
  "volume.beta.kubernetes.io/storage-provisioner",
  "volume.kubernetes.io/storage-provisioner",
  "volume.kubernetes.io/selected-node",
  "control-plane.alpha.kubernetes.io/leader",
  "endpoints.kubernetes.io/last-change-trigger-time",
  "batch.kubernetes.io/job-tracking",
  "batch.kubernetes.io/cronjob-scheduled-timestamp",
  "cloud.google.com/neg",
  "cloud.google.com/neg-status",
]);
const DROP_ANNOTATION_PREFIXES = ["ingress.kubernetes.io/", "autoscaling.alpha.kubernetes.io/", "autopilot.gke.io/"];

/** Labels the API server or the Job controller writes. */
const DROP_LABELS = new Set([
  "kubernetes.io/metadata.name",
  "controller-uid",
  "batch.kubernetes.io/controller-uid",
  "job-name",
  "batch.kubernetes.io/job-name",
]);

/** Secrets the cluster or Helm writes, which are never content of their own. */
const SKIP_SECRET_TYPES = new Set(["kubernetes.io/service-account-token", "helm.sh/release.v1", "bootstrap.kubernetes.io/token"]);

/** Labels that mark a cluster-scoped object as one the cluster or its add-on manager installed. */
const DEFAULT_LABELS = ["kubernetes.io/bootstrapping", "addonmanager.kubernetes.io/mode"];
const DEFAULT_NAME_PREFIXES = ["system:", "eks:"];

function cleanMap(map: Record<string, string> | undefined, drop: (key: string) => boolean): Record<string, string> | undefined {
  if (!map) return undefined;
  const out = Object.fromEntries(Object.entries(map).filter(([k]) => !drop(k)));
  return Object.keys(out).length ? out : undefined;
}

const dropAnnotation = (k: string) => DROP_ANNOTATIONS.has(k) || DROP_ANNOTATION_PREFIXES.some((p) => k.startsWith(p));
const dropLabel = (k: string) => DROP_LABELS.has(k);

/** Whether an object is a person's, rather than made by something else that is captured or by the cluster. */
function isCapturable(spec: KubernetesKind, obj: KubeObject): boolean {
  const meta = obj.metadata ?? {};
  const name = meta.name ?? "";
  if (!name) return false;
  if (meta.ownerReferences?.length) return false;
  switch (spec.kind) {
    case "ConfigMap":
      return name !== "kube-root-ca.crt";
    case "Secret":
      return !SKIP_SECRET_TYPES.has(String(obj.type ?? ""));
    case "ServiceAccount":
      return name !== "default";
    case "Service":
      return !(meta.namespace === "default" && name === "kubernetes");
    case "ClusterRole":
    case "ClusterRoleBinding":
      return !DEFAULT_NAME_PREFIXES.some((p) => name.startsWith(p)) && !DEFAULT_LABELS.some((l) => meta.labels?.[l] !== undefined);
    default:
      return true;
  }
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => !!v && typeof v === "object" && !Array.isArray(v);

/** Pod-template metadata, which controllers annotate (`restartedAt`) and the Job controller labels. */
function cleanTemplate(template: unknown): void {
  if (!isObject(template) || !isObject(template.metadata)) return;
  const meta = template.metadata as Metadata & Json;
  const labels = cleanMap(meta.labels, dropLabel);
  const annotations = cleanMap(meta.annotations, dropAnnotation);
  if (labels) meta.labels = labels;
  else delete meta.labels;
  if (annotations) meta.annotations = annotations;
  else delete meta.annotations;
  if (!Object.keys(meta).length) delete template.metadata;
}

/** The manifest a person could apply again to make this object. */
function manifestFor(spec: KubernetesKind, obj: KubeObject): Json {
  const meta = obj.metadata ?? {};
  const metadata: Json = { name: meta.name };
  if (spec.namespaced) metadata.namespace = meta.namespace;
  const labels = cleanMap(meta.labels, dropLabel);
  const annotations = cleanMap(meta.annotations, dropAnnotation);
  if (labels) metadata.labels = labels;
  if (annotations) metadata.annotations = annotations;

  const body: Json = { apiVersion: apiVersionOf(spec.group, spec.version), kind: spec.kind, metadata };
  for (const [field, value] of Object.entries(obj)) {
    if (field === "apiVersion" || field === "kind" || field === "metadata" || field === "status") continue;
    if (field === "data" || field === "stringData" || field === "binaryData") {
      // Keys under data are a person's own names; `stripVolatile` would drop one called `status`.
      body[field] =
        spec.kind === "Secret" && isObject(value) ? Object.fromEntries(Object.keys(value).map((k) => [k, SECRET_REDACTED])) : value;
      continue;
    }
    const stripped = stripVolatile(value, K8S_VOLATILE);
    if (isObject(stripped) && !Object.keys(stripped).length) continue;
    body[field] = stripped;
  }

  const s = isObject(body.spec) ? body.spec : undefined;
  switch (spec.kind) {
    case "Service":
      if (s) {
        if (s.clusterIP !== "None") delete s.clusterIP;
        if (!(Array.isArray(s.clusterIPs) && s.clusterIPs.includes("None"))) delete s.clusterIPs;
      }
      break;
    case "ServiceAccount":
      // Token secrets the controller lists here on clusters before 1.24.
      delete body.secrets;
      break;
    case "Job":
      if (s && !s.manualSelector) delete s.selector;
      break;
    case "ClusterRole":
      // An aggregated role's rules are filled in by a controller from its selectors.
      if (body.aggregationRule) delete body.rules;
      break;
  }
  if (s) cleanTemplate(s.template);
  if (s && isObject(s.jobTemplate) && isObject(s.jobTemplate.spec)) cleanTemplate(s.jobTemplate.spec.template);
  return body;
}

/**
 * Everything a person made in the cluster, one `SnapshotItem` per object.
 * Never throws: a kind the cluster does not serve, or will not list, is a gap.
 */
export async function readCluster(
  conn: ClusterConnection,
  opts: { ignoreNamespaces?: string[] } = {},
): Promise<{ items: SnapshotItem[]; gaps: SnapshotGap[] }> {
  const gaps: SnapshotGap[] = [];
  const gap = (detail: string) => gaps.push({ source: conn.cloud, detail: `Kubernetes: ${detail}` });
  const ignore = opts.ignoreNamespaces ?? [];
  const found: { spec: KubernetesKind; namespace?: string; name: string; body: Json }[] = [];

  const take = (spec: KubernetesKind, objects: KubeObject[]) => {
    for (const obj of objects) {
      if (!isCapturable(spec, obj)) continue;
      found.push({
        spec,
        namespace: spec.namespaced ? obj.metadata?.namespace : undefined,
        name: obj.metadata!.name!,
        body: manifestFor(spec, obj),
      });
    }
  };
  const listKind = async (spec: KubernetesKind, namespace?: string): Promise<KubeObject[] | "unserved" | "failed"> => {
    try {
      return await listAll(conn, collectionPath(spec.group, spec.version, spec.plural, namespace));
    } catch (e) {
      if (e instanceof KubeError && e.status === 404) {
        gap(`${spec.kind} (${apiVersionOf(spec.group, spec.version)}) is not served by this cluster`);
        return "unserved";
      }
      gap(`could not list ${spec.kind}${namespace ? ` in ${namespace}` : ""}: ${errorText(e)}`);
      return "failed";
    }
  };

  const nsSpec = KUBERNETES_KINDS.find((k) => k.kind === "Namespace")!;
  const namespaces = await listKind(nsSpec);
  if (!Array.isArray(namespaces)) return { items: [], gaps };
  const userNamespaces = namespaces.filter((ns) => ns.metadata?.name && !isSystemNamespace(ns.metadata.name, ignore));
  // `default` is in every cluster; what is inside it is read, the namespace itself is not.
  take(
    nsSpec,
    userNamespaces.filter((ns) => ns.metadata!.name !== "default"),
  );

  for (const spec of KUBERNETES_KINDS) {
    if (spec.kind === "Namespace") continue;
    if (!spec.namespaced) {
      const objects = await listKind(spec);
      if (Array.isArray(objects)) take(spec, objects);
      continue;
    }
    for (const ns of userNamespaces) {
      const objects = await listKind(spec, ns.metadata!.name!);
      if (objects === "unserved") break;
      if (Array.isArray(objects)) take(spec, objects);
    }
  }

  const keyOf = (kind: string, namespace: string | undefined, name: string) => `${namespace ?? "_cluster"}/${kind}/${name}`;
  const byKey = new Map(found.map((f) => [keyOf(f.spec.kind, f.namespace, f.name), f]));

  // An autoscaler moves its target's replica count; that is not a change anyone made.
  for (const f of found) {
    if (f.spec.kind !== "HorizontalPodAutoscaler") continue;
    const ref = isObject(f.body.spec) && isObject(f.body.spec.scaleTargetRef) ? f.body.spec.scaleTargetRef : undefined;
    if (!ref || typeof ref.kind !== "string" || typeof ref.name !== "string") continue;
    const target = byKey.get(keyOf(ref.kind, f.namespace, ref.name));
    if (target && isObject(target.body.spec)) delete target.body.spec.replicas;
  }

  const items: SnapshotItem[] = found.map((f) => ({
    source: conn.cloud,
    kind: `k8s:${f.spec.kind}`,
    key: keyOf(f.spec.kind, f.namespace, f.name),
    name: f.name,
    // A namespace groups with what is inside it.
    group: f.spec.kind === "Namespace" ? f.name : f.namespace,
    body: f.body,
    hash: hashBody(f.body),
  }));
  return { items, gaps };
}

// ---------------------------------------------------------------------------
// Applying
// ---------------------------------------------------------------------------

type ResolvedKind = { plural: string; namespaced: boolean };
type ApiResource = { name?: string; kind?: string; namespaced?: boolean };

function tierOf(manifest: Json): number {
  const kind = String(manifest.kind ?? "");
  if (kind === "CustomResourceDefinition") return 0;
  const { group } = splitApiVersion(String(manifest.apiVersion ?? ""));
  return KUBERNETES_KINDS.find((k) => k.kind === kind && k.group === group)?.applyTier ?? 3;
}

function describe(manifest: Json): string {
  const meta = isObject(manifest.metadata) ? manifest.metadata : {};
  const ns = typeof meta.namespace === "string" ? `${meta.namespace}/` : "";
  return `${String(manifest.kind ?? "object")} ${ns}${String(meta.name ?? "(no name)")}`;
}

function holdsRedacted(value: unknown): boolean {
  return isObject(value) && Object.values(value).some((v) => v === SECRET_REDACTED);
}

/**
 * Server-side apply of `manifests`, namespaces first and whatever points at a
 * workload last. Applies everything it can; the outcome names the first
 * object that failed.
 */
export async function applyManifests(conn: ClusterConnection, manifests: Record<string, unknown>[]): Promise<ApplyOutcome> {
  const discovery = new Map<string, Promise<ApiResource[]>>();
  const discover = (group: string, version: string): Promise<ApiResource[]> => {
    const gv = apiVersionOf(group, version);
    let p = discovery.get(gv);
    if (!p) {
      p = requestJson(conn, "GET", groupVersionPath(group, version)).then(
        (r) => (r as { resources?: ApiResource[] } | null)?.resources ?? [],
      );
      discovery.set(gv, p);
    }
    return p;
  };

  const resolve = async (group: string, version: string, kind: string): Promise<ResolvedKind> => {
    const known = KUBERNETES_KINDS.find((k) => k.kind === kind && k.group === group);
    if (known) return known;
    let resources: ApiResource[];
    try {
      resources = await discover(group, version);
    } catch (e) {
      if (e instanceof KubeError && e.status === 404) throw new Error(`${apiVersionOf(group, version)} is not served by this cluster`);
      throw e;
    }
    const r = resources.find((x) => x.kind === kind && typeof x.name === "string" && !x.name.includes("/"));
    if (!r) throw new Error(`${apiVersionOf(group, version)} has no kind ${kind} on this cluster`);
    return { plural: r.name!, namespaced: !!r.namespaced };
  };

  const applyOne = async (manifest: Json): Promise<void> => {
    const { apiVersion, kind } = manifest;
    const metadata = isObject(manifest.metadata) ? { ...manifest.metadata } : undefined;
    if (
      typeof apiVersion !== "string" ||
      !apiVersion ||
      typeof kind !== "string" ||
      !kind ||
      typeof metadata?.name !== "string" ||
      !metadata.name
    )
      throw new Error("manifest needs apiVersion, kind and metadata.name");
    const name = metadata.name;
    const named = kind === "Namespace" ? name : typeof metadata.namespace === "string" ? metadata.namespace : "";
    if (named && isSystemNamespace(named)) throw new Error(`${named} is a system namespace; Contribute does not write to it`);
    const { group, version } = splitApiVersion(apiVersion);
    const target = await resolve(group, version, kind);

    let namespace: string | undefined;
    if (target.namespaced) {
      namespace = typeof metadata.namespace === "string" && metadata.namespace ? metadata.namespace : "default";
      metadata.namespace = namespace;
    } else {
      delete metadata.namespace;
    }
    if (kind === "Secret" && (holdsRedacted(manifest.data) || holdsRedacted(manifest.stringData)))
      throw new Error("its values were redacted when it was captured; fill them in before it is applied");

    // An apply carrying a resourceVersion is a conditional write and would conflict.
    for (const k of ["resourceVersion", "uid", "creationTimestamp", "managedFields", "generation", "selfLink"]) delete metadata[k];
    const body: Json = { ...manifest, metadata };
    delete body.status;

    const path = `${collectionPath(group, version, target.plural, namespace)}/${encodeURIComponent(name)}?fieldManager=workshop-orchestrator&force=true`;
    await requestJson(conn, "PATCH", path, body, "application/apply-patch+yaml");
  };

  const ordered = manifests.map((m, i) => ({ m: m as Json, i, tier: tierOf(m as Json) })).sort((a, b) => a.tier - b.tier || a.i - b.i);
  let applied = 0;
  let firstFailure: string | undefined;
  for (const { m } of ordered) {
    try {
      await applyOne(m);
      applied++;
    } catch (e) {
      firstFailure ??= `${describe(m)}: ${errorText(e)}`;
    }
  }
  const total = manifests.length;
  if (firstFailure) return { ok: false, detail: `applied ${applied} of ${total} Kubernetes objects; first failure on ${firstFailure}` };
  return { ok: true, detail: `applied ${applied} Kubernetes object${applied === 1 ? "" : "s"}` };
}
