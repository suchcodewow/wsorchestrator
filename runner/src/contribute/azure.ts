/**
 * Contribute's Azure half: reading what is in a workshop's resource group, the
 * workshop's AKS cluster, and building a kept change again from an ARM template.
 *
 * **Reading.** Each resource the group lists is read with its own GET, at the
 * newest stable api-version its resource provider publishes. That is chosen
 * over `exportTemplate` because export is all or nothing (one resource type it
 * cannot export fails the lot, or leaves it out with only a warning), answers
 * long-running with a Location to poll, and returns the configuration rewritten
 * as template parameters; a GET per resource returns the configuration Azure
 * holds, and a resource it cannot read becomes one gap rather than a missing
 * snapshot. Child resources (subnets, AKS agent pools, VM extensions) are not
 * listed by the group; they come inside their parent's body.
 *
 * Not read: the resource group itself (the runner creates it), the role
 * assignments scoped to it (they name this workshop's own Entra users, so
 * they would not replay), and AKS's node resource group (`MC_…`), which AKS
 * owns and rebuilds. Skipped as noise: what Azure creates by itself beside an
 * Application Insights component (the "Failure Anomalies" smart detector
 * rule and the "Application Insights Smart Detection" action group) and a
 * Network Watcher, all of which come back on their own when what caused them
 * is built again.
 *
 * **Building.** A recipe is one ARM template, deployed in incremental mode
 * into the new workshop's resource group and nowhere else.
 */

import { azureCfg, makeResourceGroupName } from "../config.js";
import type { RunRow } from "../db.js";
import { aksAccessToken, armGet, armPath, armPost, armPut } from "../graph.js";
import { httpStatusOf, mapConcurrent, summarize } from "../retry.js";
import { SECRET_REDACTED, hashBody, stripVolatile } from "./canonical.js";
import { fillPlaceholders, unfilled } from "./placeholders.js";
import type { ApplyContext, ApplyOutcome, ClusterConnection, CloudReader, Recipe, SnapshotGap, SnapshotItem } from "./types.js";

const RESOURCES_API = "2021-04-01";
const PROVIDERS_API = "2021-04-01";
const DEPLOYMENTS_API = "2024-03-01";
const AKS_API = "2024-05-01";

/**
 * Fields Azure changes by itself, beyond what `stripVolatile` drops everywhere:
 * runtime state (power state, node image, the version an upgrade reached),
 * timestamps, and storage's failover status.
 */
const AZURE_VOLATILE = [
  "powerState",
  "nodeImageVersion",
  "currentKubernetesVersion",
  "currentOrchestratorVersion",
  "createdTime",
  "changedTime",
  "creationTime",
  "keyCreationTime",
  "lastGeoFailoverTime",
  "statusOfPrimary",
  "statusOfSecondary",
  "lastModifiedTimeUtc",
  "state",
  "usageState",
  "availabilityState",
  "instanceView",
];

// ---------------------------------------------------------------------------
// Which resource group, and keys

/** The run's workshop resource group: the one its outputs name, or the one config.ts derives. */
export function runResourceGroup(run: RunRow): string {
  const named = run.outputs?.azure_resource_group;
  return typeof named === "string" && named ? named : makeResourceGroupName(run.slug, run.id);
}

/**
 * A resource's key: its id, lowercased, without the subscription and group in
 * front, so the same resource reads the same in two snapshots and the key names
 * nothing of this workshop's own.
 */
export function azureItemKey(id: string, subscriptionId: string, resourceGroup: string): string {
  const lower = id.toLowerCase();
  const prefix = `/subscriptions/${subscriptionId.toLowerCase()}/resourcegroups/${resourceGroup.toLowerCase()}`;
  return lower.startsWith(prefix) ? lower.slice(prefix.length) : lower;
}

// ---------------------------------------------------------------------------
// Secrets

/** A key whose value is a secret. */
const SECRET_KEY =
  /password|passwd|secret|connectionstring|accesskey|accountkey|primarykey|secondarykey|sharedkey|sastoken|apikey|token|privatekey|instrumentationkey|credential/i;
/** A key that only refers to or describes a secret: a vault reference, a flag, a name. */
const REFERENCE_KEY = /(id|ids|uri|url|name|names|type|kind|version|enabled|interval|policy|source|expiration|expiry)$/i;
/** A value that is a secret whatever its key: a connection string with a key in it, a SAS, a JWT. */
const SECRET_VALUE = [
  /(AccountKey|SharedAccessKey|SharedAccessSignature|Password|Pwd)\s*=/i,
  /[?&]sig=[^&\s]+/i,
  /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]*/,
];

function isSecretKey(key: string): boolean {
  return SECRET_KEY.test(key) && !REFERENCE_KEY.test(key);
}

/**
 * A copy of `value` with every secret-looking value replaced by
 * `SECRET_REDACTED`: a string or number under a secret-named key, a `value`
 * beside a secret-named `name` (app settings, environment variables), and any
 * string that carries a key, a SAS signature or a token. Flags and references
 * under secret-named keys are kept.
 */
export function redactSecrets(value: unknown): unknown {
  const walk = (v: unknown, key?: string): unknown => {
    if (typeof v === "string") {
      if (key && isSecretKey(key) && !/^(true|false)$/i.test(v)) return SECRET_REDACTED;
      return SECRET_VALUE.some((re) => re.test(v)) ? SECRET_REDACTED : v;
    }
    if (typeof v === "number" && key && isSecretKey(key)) return SECRET_REDACTED;
    if (Array.isArray(v)) return v.map((inner) => walk(inner, key));
    if (v && typeof v === "object") {
      const obj = v as Record<string, unknown>;
      const namedSecret = typeof obj.name === "string" && isSecretKey(obj.name);
      const out: Record<string, unknown> = {};
      for (const [k, inner] of Object.entries(obj)) {
        out[k] = namedSecret && k === "value" && inner !== null && inner !== "" ? SECRET_REDACTED : walk(inner, k);
      }
      return out;
    }
    return v;
  };
  return walk(value);
}

/**
 * The body a snapshot keeps of one resource: volatile fields gone, secrets
 * redacted, and the subscription and group written as `{{subscription_id}}`
 * and `{{resource_group}}` wherever they appear, so a body names nothing of
 * this workshop's scope and is ready to become a recipe.
 */
export function azureBody(resource: unknown, subscriptionId: string, resourceGroup: string): unknown {
  const sub = new RegExp(escapeRegExp(subscriptionId), "gi");
  const rg = new RegExp(`(?<![a-z0-9-])${escapeRegExp(resourceGroup)}(?![a-z0-9-])`, "gi");
  const scope = (v: unknown): unknown => {
    if (typeof v === "string") return v.replace(sub, "{{subscription_id}}").replace(rg, "{{resource_group}}");
    if (Array.isArray(v)) return v.map(scope);
    if (v && typeof v === "object")
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, inner]) => [k, scope(inner)]));
    return v;
  };
  return scope(redactSecrets(stripVolatile(resource, AZURE_VOLATILE)));
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// ---------------------------------------------------------------------------
// Reading

type ListedResource = { id: string; name: string; type: string };

/** What Azure creates by itself and a snapshot leaves out; see the header. */
export function isAzureNoise(r: { type: string; name: string }): boolean {
  const type = r.type.toLowerCase();
  if (type === "microsoft.alertsmanagement/smartdetectoralertrules" && /^failure anomalies - /i.test(r.name)) return true;
  if (type === "microsoft.insights/actiongroups" && r.name === "Application Insights Smart Detection") return true;
  if (type === "microsoft.network/networkwatchers") return true;
  return false;
}

type ProviderMeta = { resourceTypes?: { resourceType?: string; apiVersions?: string[] }[] };

/** The newest stable api-version of each type a provider publishes, by lowercased type. */
export function apiVersionsOf(meta: ProviderMeta): Map<string, string> {
  const out = new Map<string, string>();
  for (const t of meta.resourceTypes ?? []) {
    const versions = [...(t.apiVersions ?? [])].sort().reverse();
    const pick = versions.find((v) => !/preview|beta|alpha/i.test(v)) ?? versions[0];
    if (t.resourceType && pick) out.set(t.resourceType.toLowerCase(), pick);
  }
  return out;
}

export const readAzure: CloudReader = async ({ run, log }) => {
  const items: SnapshotItem[] = [];
  const gaps: SnapshotGap[] = [];
  if (!run.clouds.includes("azure")) return { items, gaps };
  if (run.mode !== "workshop") {
    gaps.push({ source: "azure", detail: `Contribute reads a workshop's resource group; this run is a ${run.mode}` });
    return { items, gaps };
  }

  const subscriptionId = azureCfg().subscriptionId;
  const rg = runResourceGroup(run);
  const groupPath = `/subscriptions/${subscriptionId}/resourceGroups/${encodeURIComponent(rg)}`;

  const listed: ListedResource[] = [];
  try {
    let next: string | undefined = `${groupPath}/resources?api-version=${RESOURCES_API}`;
    while (next) {
      const page: { value?: ListedResource[]; nextLink?: string } = await armGet(next);
      listed.push(...(page.value ?? []));
      next = page.nextLink ? armPath(page.nextLink) : undefined;
    }
  } catch (err) {
    gaps.push({ source: "azure", detail: `Could not list resource group ${rg}: ${summarize(err)}` });
    return { items, gaps };
  }

  const resources = listed.filter((r) => !isAzureNoise(r));
  await log(`Azure: reading ${resources.length} resources in ${rg}`);

  // One provider lookup per namespace, shared by every resource of it.
  const providers = new Map<string, Promise<Map<string, string>>>();
  const versionFor = (type: string): Promise<string | undefined> => {
    const [namespace, ...rest] = type.split("/");
    const ns = namespace.toLowerCase();
    if (!providers.has(ns)) {
      providers.set(
        ns,
        armGet<ProviderMeta>(`/subscriptions/${subscriptionId}/providers/${namespace}?api-version=${PROVIDERS_API}`).then(apiVersionsOf),
      );
    }
    return providers.get(ns)!.then((m) => m.get(rest.join("/").toLowerCase()));
  };

  await mapConcurrent(resources, 4, async (r) => {
    try {
      const version = await versionFor(r.type);
      if (!version) {
        gaps.push({ source: "azure", detail: `${r.type} ${r.name}: its provider publishes no api-version for it` });
        return;
      }
      const full = await armGet<unknown>(`${r.id}?api-version=${version}`);
      const body = azureBody(full, subscriptionId, rg);
      items.push({
        source: "azure",
        kind: r.type,
        key: azureItemKey(r.id, subscriptionId, rg),
        name: r.name,
        group: rg,
        body,
        hash: hashBody(body),
      });
    } catch (err) {
      gaps.push({ source: "azure", detail: `${r.type} ${r.name}: ${summarize(err)}` });
    }
  });

  items.sort((a, b) => a.key.localeCompare(b.key));
  return { items, gaps };
};

// ---------------------------------------------------------------------------
// The AKS cluster

export type ParsedKubeconfig = {
  server: string;
  certificateAuthorityData: string;
  token?: string;
  clientCertificateData?: string;
  clientKeyData?: string;
  /** The user authenticates through an exec plugin (`kubelogin`), so the file carries no credential. */
  exec: boolean;
};

type Yaml = string | null | Yaml[] | { [key: string]: Yaml };
type Line = { indent: number; text: string };

/**
 * The subset of YAML a kubeconfig is written in: block maps, block sequences
 * (indented or not under their key), plain and quoted scalars, and `{}`/`[]`.
 * No anchors, block scalars or flow collections with content, which AKS never
 * writes.
 */
export function parseSimpleYaml(text: string): Yaml {
  const lines: Line[] = [];
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim() || /^\s*#/.test(raw) || raw.trim() === "---") continue;
    lines.push({ indent: raw.length - raw.trimStart().length, text: raw.trim() });
  }
  if (lines.length === 0) return null;
  return parseBlock(lines, 0, lines[0].indent)[0];
}

const isItem = (text: string) => text === "-" || text.startsWith("- ");
const KEY_VALUE = /^([^\s:][^:]*?):(?:\s+(.*))?$/;

function scalar(raw: string): Yaml {
  const v = raw.trim();
  if (v === "" || v === "~" || v === "null") return null;
  if (v === "{}") return {};
  if (v === "[]") return [];
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) return v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v.replace(/\s+#.*$/, "");
}

function parseBlock(lines: Line[], start: number, indent: number): [Yaml, number] {
  return isItem(lines[start].text) ? parseSeq(lines, start, indent) : parseMap(lines, start, indent);
}

function parseSeq(lines: Line[], start: number, indent: number): [Yaml[], number] {
  const out: Yaml[] = [];
  let i = start;
  while (i < lines.length && lines[i].indent === indent && isItem(lines[i].text)) {
    const rest = lines[i].text === "-" ? "" : lines[i].text.slice(2).trim();
    if (rest === "") {
      if (i + 1 < lines.length && lines[i + 1].indent > indent) {
        const [v, next] = parseBlock(lines, i + 1, lines[i + 1].indent);
        out.push(v);
        i = next;
      } else {
        out.push(null);
        i++;
      }
    } else if (KEY_VALUE.test(rest) && !/^["']/.test(rest)) {
      // `- key: value`: a map whose first key sits where `rest` begins.
      const inner = indent + (lines[i].text.length - rest.length);
      const copy = lines.slice();
      copy[i] = { indent: inner, text: rest };
      const [v, next] = parseMap(copy, i, inner);
      out.push(v);
      i = next;
    } else {
      out.push(scalar(rest));
      i++;
    }
  }
  return [out, i];
}

function parseMap(lines: Line[], start: number, indent: number): [{ [key: string]: Yaml }, number] {
  const out: { [key: string]: Yaml } = {};
  let i = start;
  while (i < lines.length && lines[i].indent === indent && !isItem(lines[i].text)) {
    const m = KEY_VALUE.exec(lines[i].text);
    if (!m) throw new Error(`Unreadable kubeconfig line: ${lines[i].text.slice(0, 60)}`);
    const key = m[1].trim();
    const value = m[2];
    i++;
    if (value !== undefined && value.trim() !== "") {
      out[key] = scalar(value);
    } else if (i < lines.length && (lines[i].indent > indent || (lines[i].indent === indent && isItem(lines[i].text)))) {
      const [v, next] = parseBlock(lines, i, lines[i].indent);
      out[key] = v;
      i = next;
    } else {
      out[key] = null;
    }
  }
  return [out, i];
}

const asMap = (v: Yaml | undefined): { [key: string]: Yaml } => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const asList = (v: Yaml | undefined): Yaml[] => (Array.isArray(v) ? v : []);
const asString = (v: Yaml | undefined): string | undefined => (typeof v === "string" && v ? v : undefined);

/**
 * The server, CA and credential of a kubeconfig's current context (or its first
 * cluster and user when it names none).
 */
export function parseKubeconfig(text: string): ParsedKubeconfig {
  const doc = asMap(parseSimpleYaml(text));
  const named = (section: string, name: string | undefined) => {
    const entries = asList(doc[section]).map(asMap);
    return (name && entries.find((e) => e.name === name)) || entries[0] || {};
  };
  const context = asMap(named("contexts", asString(doc["current-context"])).context);
  const cluster = asMap(named("clusters", asString(context.cluster)).cluster);
  const user = asMap(named("users", asString(context.user)).user);

  const server = asString(cluster.server);
  const ca = asString(cluster["certificate-authority-data"]);
  if (!server || !ca) throw new Error("The kubeconfig names no server or certificate authority");
  return {
    server,
    certificateAuthorityData: ca,
    token: asString(user.token),
    clientCertificateData: asString(user["client-certificate-data"]),
    clientKeyData: asString(user["client-key-data"]),
    exec: Object.keys(asMap(user.exec)).length > 0,
  };
}

type CredentialResults = { kubeconfigs?: { name?: string; value?: string }[] };

async function kubeconfigFrom(path: string): Promise<ParsedKubeconfig> {
  const res = await armPost<CredentialResults>(path);
  const value = res?.kubeconfigs?.[0]?.value;
  if (!value) throw new Error(`Azure returned no kubeconfig from ${path.split("?")[0]}`);
  return parseKubeconfig(Buffer.from(value, "base64").toString("utf8"));
}

/**
 * How to reach the workshop's AKS cluster, or null when it has none.
 *
 * The admin credential first, which carries a client certificate. A cluster
 * with local accounts turned off refuses it, and then the user credential's
 * kubeconfig names `kubelogin`; the runner's own Entra token stands in for it.
 */
export async function azureCluster(run: RunRow): Promise<ClusterConnection | null> {
  const name = run.outputs?.aks_cluster_name;
  if (!run.clouds.includes("azure") || typeof name !== "string" || !name) return null;

  const base = `/subscriptions/${azureCfg().subscriptionId}/resourceGroups/${encodeURIComponent(runResourceGroup(run))}/providers/Microsoft.ContainerService/managedClusters/${encodeURIComponent(name)}`;
  let parsed: ParsedKubeconfig;
  try {
    parsed = await kubeconfigFrom(`${base}/listClusterAdminCredential?api-version=${AKS_API}`);
  } catch (err) {
    if (httpStatusOf(err) !== 400 && httpStatusOf(err) !== 403) throw err;
    parsed = await kubeconfigFrom(`${base}/listClusterUserCredential?api-version=${AKS_API}`);
  }

  const connection: ClusterConnection = {
    cloud: "azure",
    server: parsed.server,
    certificateAuthorityData: parsed.certificateAuthorityData,
  };
  if (parsed.clientCertificateData && parsed.clientKeyData) {
    connection.clientCertificateData = parsed.clientCertificateData;
    connection.clientKeyData = parsed.clientKeyData;
  } else if (parsed.token) {
    connection.token = parsed.token;
  } else if (parsed.exec) {
    connection.token = await aksAccessToken();
  } else {
    throw new Error(`The kubeconfig for ${name} carries no credential`);
  }
  return connection;
}

// ---------------------------------------------------------------------------
// Building a kept change again

/** ARM functions that take a scope as an argument. */
const SCOPED_CALL = /\b(resourceGroup|subscription|managementGroup)\(\s*[^)\s]/i;
/** `resourceId(` and friends, with their first argument, which is a resource type unless a scope comes first. */
const ID_CALL = /\b(resourceId|subscriptionResourceId)\(\s*([^,)]*)/gi;
/** The expressions that name the deployment's own subscription and group. */
const OWN_SCOPE = { subscriptionId: "[subscription().subscriptionid]", resourceGroup: "[resourcegroup().name]" };

/**
 * Why `template` must not be deployed into `target`, or null if it may. A
 * template is refused when it is not resource-group scoped, creates a resource
 * group, sets `subscriptionId` or `resourceGroup` on a resource or nested
 * deployment to anything else, names another subscription or group in a
 * literal id, or calls an ARM function with a scope argument. Conservative: a
 * template that only reads like it reaches elsewhere is refused too.
 */
export function templateScopeRefusal(
  template: Record<string, unknown>,
  target: { subscriptionId: string; resourceGroup: string },
): string | null {
  const schema = typeof template.$schema === "string" ? template.$schema : "";
  if (schema && !/\/deploymentTemplate\.json/i.test(schema)) return `its schema is not a resource-group deployment (${schema})`;

  const sub = target.subscriptionId.toLowerCase();
  const rg = target.resourceGroup.toLowerCase();
  let refusal: string | null = null;

  const checkString = (s: string, where: string) => {
    for (const m of s.matchAll(/\/subscriptions\/([^/'"\s\]]+)/gi)) {
      if (m[1].toLowerCase() !== sub) return `${where} names subscription ${m[1]}`;
    }
    for (const m of s.matchAll(/\/resourceGroups\/([^/'"\s\]]+)/gi)) {
      if (m[1].toLowerCase() !== rg) return `${where} names resource group ${m[1]}`;
    }
    if (s.startsWith("[")) {
      const scoped = SCOPED_CALL.exec(s);
      if (scoped) return `${where} calls ${scoped[1]}() with a scope`;
      for (const m of s.matchAll(ID_CALL)) {
        const first = m[2].trim();
        if (!/^'[^']*\/[^']*'$/.test(first)) return `${where} calls ${m[1]}() with a scope or a computed type`;
      }
    }
    return null;
  };

  const walk = (v: unknown, where: string): void => {
    if (refusal) return;
    if (typeof v === "string") {
      refusal = checkString(v, where);
      return;
    }
    if (Array.isArray(v)) return v.forEach((inner, n) => walk(inner, `${where}[${n}]`));
    if (v && typeof v === "object") {
      const obj = v as Record<string, unknown>;
      if (typeof obj.type === "string" && obj.type.toLowerCase() === "microsoft.resources/resourcegroups") {
        refusal = `${where} creates a resource group`;
        return;
      }
      for (const field of ["subscriptionId", "resourceGroup"] as const) {
        if (field in obj && typeof obj.type === "string") {
          const value = obj[field];
          const expected = field === "subscriptionId" ? sub : rg;
          const own =
            typeof value === "string" && (value.toLowerCase() === expected || value.replace(/\s/g, "").toLowerCase() === OWN_SCOPE[field]);
          if (!own) {
            refusal = `${where} deploys to ${field} ${JSON.stringify(value)}`;
            return;
          }
        }
      }
      for (const [k, inner] of Object.entries(obj)) walk(inner, `${where}.${k}`);
    }
  };
  walk(template, "template");
  return refusal;
}

/** ARM's parameters shape, `{ name: { value } }`, from either that or plain values. */
export function armParameters(parameters: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(parameters ?? {})) {
    const wrapped = v && typeof v === "object" && !Array.isArray(v) && ("value" in v || "reference" in v);
    out[k] = wrapped ? v : { value: v };
  }
  return out;
}

type ArmError = { code?: string; message?: string; details?: ArmError[] };
type Deployment = { properties?: { provisioningState?: string; error?: ArmError } };

/** The innermost errors of a failed deployment, which are the ones that say what went wrong. */
function leafErrors(e: ArmError | undefined): ArmError[] {
  if (!e) return [];
  if (e.details?.length) return e.details.flatMap(leafErrors);
  return [e];
}

const ALREADY_THERE_CODES = new Set(["RoleAssignmentExists", "ResourceAlreadyExists", "AlreadyExists", "StorageAccountAlreadyExists"]);

/** Whether every failure in a deployment says only that what it builds is already there. */
export function onlyAlreadyExists(error: ArmError | undefined): boolean {
  const leaves = leafErrors(error);
  return leaves.length > 0 && leaves.every((e) => ALREADY_THERE_CODES.has(e.code ?? "") || /already exists/i.test(e.message ?? ""));
}

function describeError(error: ArmError | undefined): string {
  const leaves = leafErrors(error);
  if (leaves.length === 0) return "Azure gave no reason";
  return leaves
    .map((e) => `${e.code ?? "error"}: ${e.message ?? ""}`.trim())
    .join("; ")
    .slice(0, 1000);
}

const TERMINAL = new Set(["succeeded", "failed", "canceled"]);

export type ApplyAzureOptions = { pollMs?: number; timeoutMs?: number };

/**
 * Build a kept change again: fill its placeholders, check it stays inside the
 * run's resource group, deploy it there in incremental mode, and wait for the
 * deployment to finish. The deployment's name is derived from what it deploys,
 * so a retry of the same recipe is the same deployment again, which ARM makes
 * harmless.
 */
export async function applyAzure(
  ctx: ApplyContext,
  recipe: Extract<Recipe, { type: "arm_template" }>,
  opts: ApplyAzureOptions = {},
): Promise<ApplyOutcome> {
  const pollMs = opts.pollMs ?? 10_000;
  const timeoutMs = opts.timeoutMs ?? 15 * 60_000;
  const subscriptionId = azureCfg().subscriptionId;
  const rg = runResourceGroup(ctx.run);

  if (ctx.placeholders.resource_group && ctx.placeholders.resource_group.toLowerCase() !== rg.toLowerCase()) {
    return { ok: false, detail: `The placeholders name resource group ${ctx.placeholders.resource_group}, not this run's ${rg}` };
  }
  if (ctx.placeholders.subscription_id && ctx.placeholders.subscription_id.toLowerCase() !== subscriptionId.toLowerCase()) {
    return { ok: false, detail: `The placeholders name subscription ${ctx.placeholders.subscription_id}, not the runner's` };
  }

  const template = fillPlaceholders(recipe.template, ctx.placeholders);
  const parameters = armParameters(fillPlaceholders(recipe.parameters, ctx.placeholders));
  const missing = unfilled([template, parameters]);
  if (missing.length) return { ok: false, detail: `This workshop has no value for ${missing.map((n) => `{{${n}}}`).join(", ")}` };

  const refusal = templateScopeRefusal(template, { subscriptionId, resourceGroup: rg });
  if (refusal) return { ok: false, detail: `Refused to deploy outside ${rg}: ${refusal}` };

  const name = `contribute-${hashBody({ template, parameters }).slice(0, 16)}`;
  const path = `/subscriptions/${subscriptionId}/resourceGroups/${encodeURIComponent(rg)}/providers/Microsoft.Resources/deployments/${name}?api-version=${DEPLOYMENTS_API}`;
  await ctx.log(`Azure: deploying ${name} into ${rg}`);

  let state: Deployment | undefined;
  try {
    state = await armPut<Deployment>(path, { properties: { mode: "Incremental", template, parameters } });
  } catch (err) {
    // 409: a deployment of this name is still running, from an earlier try. Wait for it.
    if (httpStatusOf(err) !== 409) return { ok: false, detail: summarize(err) };
    await ctx.log(`Azure: ${name} is already running; waiting for it`);
  }

  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const phase = (state?.properties?.provisioningState ?? "").toLowerCase();
    if (TERMINAL.has(phase)) break;
    if (Date.now() >= deadline) return { ok: false, detail: `${name} had not finished after ${Math.round(timeoutMs / 60_000)} minutes` };
    if (state) await new Promise((r) => setTimeout(r, pollMs));
    try {
      state = await armGet<Deployment>(path);
    } catch (err) {
      return { ok: false, detail: `Could not read deployment ${name}: ${summarize(err)}` };
    }
  }

  const phase = (state?.properties?.provisioningState ?? "").toLowerCase();
  if (phase === "succeeded") return { ok: true, detail: `Deployed ${name} into ${rg}` };
  if (phase === "failed" && onlyAlreadyExists(state?.properties?.error)) {
    return { ok: true, detail: `Already in ${rg}: ${describeError(state?.properties?.error)}` };
  }
  return { ok: false, detail: `${name} ${phase}: ${describeError(state?.properties?.error)}` };
}
