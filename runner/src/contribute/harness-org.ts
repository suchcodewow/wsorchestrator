import { harnessCfg } from "../config.js";
import {
  FILTER_SERVICES,
  dataOf,
  detailOf,
  listPages,
  listPolicy,
  ok,
  request,
  type Json,
  type Query,
  type Reply,
} from "../org-content.js";
import { hashBody, stripVolatile, SECRET_REDACTED } from "./canonical.js";
import type { SnapshotGap, SnapshotItem } from "./types.js";

/**
 * Reading one Harness organization's own content, for Contribute.
 *
 * This is the read half of what `org-content.ts` copies in: the same kinds,
 * listed through the same endpoints and its own `request`/`listPages`, so what
 * a workshop is compared on is exactly what a workshop is built from. The
 * org's own level is always read, and so is each project ticked in the
 * Capture dialog, every one of them when none were chosen. Beyond those kinds
 * it reads Harness Code repositories and Artifact Registry registries at both
 * levels, and in a project its pipelines, IaCM workspaces and variable sets,
 * and Database DevOps schemas with their instances, which live only there.
 *
 * Two things make a body comparable between two readings:
 *
 *   * **The org's own identifier becomes `{{org_id}}`**, and a project's
 *     becomes `{{harness_project_id}}`. A template copied from a source org
 *     names that org; the same template in a workshop names the workshop's.
 *     Written as a placeholder, the two read alike, and the body is already a
 *     recipe that `placeholders.ts` can fill for a new org.
 *   * **What Harness changes on its own is stripped**: timestamps, versions,
 *     connectivity checks, git sync details, and the provenance tag the copy
 *     adds, which is not something an author changed.
 *
 * Secrets are read by name and kind only. Harness never returns a value, and
 * this does not ask; a secret someone added shows as "needs a value".
 */

export type HarnessScope = {
  token: string;
  accountId: string;
  /** The org; the account's own level when absent. */
  org?: string;
  /** A project in the org; the org's own level when absent. */
  project?: string;
  /** Keys and items say which org or the account they came from, for a read that spans several. */
  labelOrg?: boolean;
};

/** Harness's own bookkeeping, which changes without anyone editing anything. */
const HARNESS_VOLATILE = [
  "accountIdentifier",
  "projectIdentifier",
  "createdAt",
  "lastModifiedAt",
  "lastModifiedBy",
  "createdBy",
  "connectivityStatus",
  "activityDetails",
  "entityValidityDetails",
  "gitDetails",
  "governanceMetadata",
  "harnessManaged",
  "lastUpdatedTemplate",
  "isStableTemplate",
  "stableTemplate",
  "updated",
  "created",
  "deleted",
  "storeType",
  "connectorType",
  "yamlGitConfigRef",
];

/** The tag `org-content.ts` and the catalog put on everything they make. */
const PROVENANCE_TAG = "managed_by";

const scopeQuery = (scope: HarnessScope): Query => ({
  accountIdentifier: scope.accountId,
  ...(scope.org ? { orgIdentifier: scope.org } : {}),
  ...(scope.project ? { projectIdentifier: scope.project } : {}),
});

/** Where a scope lives as Code and Artifact Registry address it: `account/org[/project]`. */
const spaceRef = (scope: HarnessScope) => [scope.accountId, scope.org, scope.project].filter(Boolean).join("/");

/**
 * An item's key: `kind:[project:][group/]identifier`. A project identifier is
 * letters, digits and underscores only, so the colon after it cannot be part
 * of it.
 */
export const itemKey = (kind: string, identifier: string, group?: string, project?: string) =>
  `${kind}:${project ? `${project}:` : ""}${group ? `${group}/` : ""}${identifier}`;

/** Every occurrence of the org's identifier, as a whole word, becomes `{{org_id}}`. */
export function placeholderOrg<T>(value: T, org: string): T {
  return placeholderWord(value, org, "{{org_id}}");
}

function placeholderWord<T>(value: T, word: string, placeholder: string): T {
  const pattern = new RegExp(`(?<![\\w-])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`, "g");
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return v.replace(pattern, placeholder);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value) as T;
}

/** Tags without the provenance one, or nothing when that was the only tag. */
function withoutProvenance(body: Json): Json {
  const tags = body.tags;
  if (!tags || typeof tags !== "object" || Array.isArray(tags)) return body;
  const rest = { ...(tags as Json) };
  delete rest[PROVENANCE_TAG];
  const out = { ...body };
  if (Object.keys(rest).length === 0) delete out.tags;
  else out.tags = rest;
  return out;
}

/** True when the copy or the catalog made it: what an older workshop compares on. */
export function madeByOrchestrator(body: unknown): boolean {
  const tags = (body as { tags?: unknown } | null)?.tags;
  return !!tags && typeof tags === "object" && (tags as Json)[PROVENANCE_TAG] === "workshop-orchestrator";
}

/**
 * The YAML a template, environment or service carries, made comparable: the
 * lines that say where it lives are dropped, since a copy rewrites exactly
 * those (`rescopeYaml`), and trailing whitespace goes.
 */
export function comparableYaml(yaml: string): string {
  return yaml
    .split("\n")
    .filter((line) => !/^\s*(orgIdentifier|projectIdentifier):/.test(line))
    .map((line) => line.replace(/\s+$/, ""))
    .join("\n")
    .trim();
}

type Reading = { items: SnapshotItem[]; gaps: SnapshotGap[]; tagged: Set<string> };

function add(reading: Reading, scope: HarnessScope, kind: string, identifier: string, name: string, raw: Json, group?: string): void {
  const key = (scope.labelOrg ? `${scope.org ? `org:${scope.org}` : "account"}|` : "") + itemKey(kind, identifier, group, scope.project);
  if (madeByOrchestrator(raw)) reading.tagged.add(key);
  let body = withoutProvenance(stripVolatile(raw, HARNESS_VOLATILE) as Json);
  if (typeof body.yaml === "string") body = { ...body, yaml: comparableYaml(body.yaml) };
  if (scope.org) body = placeholderOrg(body, scope.org);
  if (scope.project) body = placeholderWord(body, scope.project, "{{harness_project_id}}");
  delete body.orgIdentifier;
  reading.items.push({
    source: "harness",
    kind,
    key,
    name,
    ...(group ? { group } : {}),
    ...(scope.project ? { project: scope.project } : {}),
    ...(scope.labelOrg && scope.org ? { org: scope.org } : {}),
    body,
    hash: hashBody(body),
  });
}

/** Only the named fields, leaving out any Harness did not return. */
function pick(raw: Json, fields: readonly string[]): Json {
  return Object.fromEntries(fields.filter((f) => raw[f] !== undefined && raw[f] !== null).map((f) => [f, raw[f]]));
}

/** A reply's JSON: the `data` envelope's contents when there is one, the body as it is when not. */
function jsonOf(reply: Reply): unknown {
  try {
    const parsed = JSON.parse(reply.text) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && "data" in parsed) return (parsed as { data: unknown }).data;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Paging for the modules that answer with a bare array (Code, IaCM, Database
 * DevOps): page after page until one comes back short. `first` is the number
 * of the first page, which is 1 for some and 0 for others.
 */
async function listArray(
  scope: HarnessScope,
  path: string,
  names: { page: string; size: string; first: number; max: number },
  extract: (data: unknown) => unknown[] | null = (d) => (Array.isArray(d) ? d : null),
): Promise<{ ok: true; items: Json[] } | { ok: false; detail: string }> {
  const items: Json[] = [];
  for (let page = names.first; page < names.first + 20; page++) {
    const reply = await request(scope.token, "GET", path, {
      ...scopeQuery(scope),
      [names.page]: String(page),
      [names.size]: String(names.max),
    });
    if (!ok(reply)) return { ok: false, detail: detailOf(reply) };
    const batch = extract(jsonOf(reply));
    if (!batch) return { ok: false, detail: "Harness returned something other than a list" };
    items.push(...(batch.filter((x) => x && typeof x === "object") as Json[]));
    if (batch.length < names.max) break;
  }
  return { ok: true, items };
}

const gap = (reading: Reading, detail: string) => reading.gaps.push({ source: "harness", detail });

async function readConnectors(scope: HarnessScope, r: Reading) {
  const listed = await listPages<{ connector?: Json; harnessManaged?: boolean }>(
    scope.token,
    "GET",
    "/ng/api/connectors",
    scopeQuery(scope),
    {
      page: "pageIndex",
      size: "pageSize",
    },
  );
  if (!listed.ok) return gap(r, `connectors: ${listed.detail}`);
  for (const entry of listed.items) {
    const c = entry.connector;
    if (entry.harnessManaged === true || !c || typeof c.identifier !== "string") continue;
    add(r, scope, "connector", c.identifier, typeof c.name === "string" ? c.name : c.identifier, c);
  }
}

async function readVariables(scope: HarnessScope, r: Reading) {
  const listed = await listPages<{ variable?: Json }>(scope.token, "GET", "/ng/api/variables", scopeQuery(scope), {
    page: "pageIndex",
    size: "pageSize",
  });
  if (!listed.ok) return gap(r, `variables: ${listed.detail}`);
  for (const entry of listed.items) {
    const v = entry.variable;
    if (!v || typeof v.identifier !== "string") continue;
    add(r, scope, "variable", v.identifier, typeof v.name === "string" ? v.name : v.identifier, v);
  }
}

async function readSecrets(scope: HarnessScope, r: Reading) {
  const listed = await listPages<{ secret?: Json }>(scope.token, "GET", "/ng/api/v2/secrets", scopeQuery(scope), {
    page: "pageIndex",
    size: "pageSize",
  });
  if (!listed.ok) return gap(r, `secrets: ${listed.detail}`);
  for (const entry of listed.items) {
    const s = entry.secret;
    if (!s || typeof s.identifier !== "string") continue;
    // By name and kind only: the value is never read, and a recipe made from
    // this asks for one rather than carrying it.
    const spec = (s.spec as Json | undefined) ?? {};
    add(r, scope, "secret", s.identifier, typeof s.name === "string" ? s.name : s.identifier, {
      identifier: s.identifier,
      name: s.name,
      type: s.type,
      description: s.description,
      tags: s.tags,
      spec: { secretManagerIdentifier: spec.secretManagerIdentifier, valueType: spec.valueType, value: SECRET_REDACTED },
    });
  }
}

async function readTemplates(scope: HarnessScope, r: Reading) {
  const listed = await listPages<{
    identifier?: string;
    name?: string;
    versionLabel?: string;
    templateEntityType?: string;
    childType?: string;
  }>(
    scope.token,
    "POST",
    "/template/api/templates/list-metadata",
    { ...scopeQuery(scope), templateListType: "All" },
    { page: "page", size: "size" },
    { filterType: "Template" },
  );
  if (!listed.ok) return gap(r, `templates: ${listed.detail}`);
  for (const meta of listed.items) {
    const { identifier, versionLabel } = meta;
    if (typeof identifier !== "string" || typeof versionLabel !== "string") continue;
    const fetched = await request(scope.token, "GET", `/template/api/templates/${encodeURIComponent(identifier)}`, {
      ...scopeQuery(scope),
      versionLabel,
    });
    const data = dataOf<Json>(fetched);
    if (!ok(fetched) || typeof data?.yaml !== "string") {
      gap(r, `template ${identifier}@${versionLabel}: ${ok(fetched) ? "Harness returned no YAML" : detailOf(fetched)}`);
      continue;
    }
    add(r, scope, "template", `${identifier}@${versionLabel}`, `${meta.name ?? identifier} (${versionLabel})`, {
      identifier,
      versionLabel,
      name: meta.name ?? identifier,
      templateEntityType: data.templateEntityType ?? meta.templateEntityType,
      childType: data.childType ?? meta.childType,
      tags: data.tags,
      yaml: data.yaml,
    });
  }
}

async function readEnvironments(scope: HarnessScope, r: Reading) {
  const listed = await listPages<{ environment?: Json }>(scope.token, "GET", "/ng/api/environmentsV2", scopeQuery(scope), {
    page: "page",
    size: "size",
  });
  if (!listed.ok) return gap(r, `environments: ${listed.detail}`);
  for (const entry of listed.items) {
    const e = entry.environment;
    if (!e || typeof e.identifier !== "string") continue;
    add(r, scope, "environment", e.identifier, typeof e.name === "string" ? e.name : e.identifier, e);

    const infra = await listPages<{ infrastructure?: Json }>(
      scope.token,
      "GET",
      "/ng/api/infrastructures",
      { ...scopeQuery(scope), environmentIdentifier: e.identifier },
      { page: "page", size: "size" },
    );
    if (!infra.ok) {
      gap(r, `infrastructure in ${e.identifier}: ${infra.detail}`);
      continue;
    }
    for (const i of infra.items) {
      const d = i.infrastructure;
      if (!d || typeof d.identifier !== "string") continue;
      add(r, scope, "infrastructure", d.identifier, typeof d.name === "string" ? d.name : d.identifier, d, e.identifier);
    }
  }
}

async function readServices(scope: HarnessScope, r: Reading) {
  const listed = await listPages<{ service?: Json }>(scope.token, "GET", "/ng/api/servicesV2", scopeQuery(scope), {
    page: "page",
    size: "size",
  });
  if (!listed.ok) return gap(r, `services: ${listed.detail}`);
  for (const entry of listed.items) {
    const s = entry.service;
    if (!s || typeof s.identifier !== "string" || s.deleted === true) continue;
    add(r, scope, "service", s.identifier, typeof s.name === "string" ? s.name : s.identifier, s);
  }
}

async function readPolicies(scope: HarnessScope, r: Reading) {
  const policies = await listPolicy<Json>(scope.token, "/pm/api/v1/policies", scopeQuery(scope));
  if (!policies.ok) gap(r, `policies: ${policies.detail}`);
  else
    for (const p of policies.items) {
      if (typeof p.identifier !== "string" || typeof p.rego !== "string") continue;
      add(r, scope, "policy", p.identifier, typeof p.name === "string" ? p.name : p.identifier, {
        identifier: p.identifier,
        name: p.name,
        rego: p.rego,
      });
    }

  const sets = await listPolicy<Json>(scope.token, "/pm/api/v1/policysets", scopeQuery(scope));
  if (!sets.ok) return gap(r, `policy sets: ${sets.detail}`);
  for (const meta of sets.items) {
    if (typeof meta.identifier !== "string") continue;
    const fetched = await request(scope.token, "GET", `/pm/api/v1/policysets/${encodeURIComponent(meta.identifier)}`, scopeQuery(scope));
    if (!ok(fetched)) {
      gap(r, `policy set ${meta.identifier}: ${detailOf(fetched)}`);
      continue;
    }
    let set: Json;
    try {
      set = JSON.parse(fetched.text) as Json;
    } catch {
      gap(r, `policy set ${meta.identifier}: unreadable JSON`);
      continue;
    }
    const policies = Array.isArray(set.policies)
      ? (set.policies as Json[])
          .map((p) => ({ identifier: p.identifier, severity: p.severity }))
          .sort((a, b) => String(a.identifier).localeCompare(String(b.identifier)))
      : [];
    add(r, scope, "policy_set", meta.identifier, typeof set.name === "string" ? set.name : meta.identifier, {
      identifier: meta.identifier,
      name: set.name,
      description: set.description,
      action: set.action,
      type: set.type,
      enabled: set.enabled,
      policies,
    });
  }
}

async function readFilters(scope: HarnessScope, r: Reading) {
  for (const [path, types] of Object.entries(FILTER_SERVICES)) {
    for (const type of types) {
      const listed = await listPages<Json>(
        scope.token,
        "GET",
        path,
        { ...scopeQuery(scope), type },
        { page: "pageIndex", size: "pageSize" },
      );
      if (!listed.ok) {
        gap(r, `${type} filters: ${listed.detail}`);
        continue;
      }
      for (const f of listed.items) {
        if (typeof f.identifier !== "string") continue;
        add(r, scope, "filter", `${type}/${f.identifier}`, typeof f.name === "string" ? f.name : f.identifier, {
          identifier: f.identifier,
          name: f.name,
          filterType: type,
          filterProperties: f.filterProperties,
        });
      }
    }
  }
}

async function readPipelines(scope: HarnessScope, r: Reading) {
  const listed = await listPages<{ identifier?: string; name?: string }>(
    scope.token,
    "POST",
    "/pipeline/api/pipelines/list",
    scopeQuery(scope),
    { page: "page", size: "size" },
    { filterType: "PipelineSetup" },
  );
  if (!listed.ok) return gap(r, `pipelines: ${listed.detail}`);
  for (const meta of listed.items) {
    if (typeof meta.identifier !== "string") continue;
    const fetched = await request(scope.token, "GET", `/pipeline/api/pipelines/${encodeURIComponent(meta.identifier)}`, scopeQuery(scope));
    const data = dataOf<Json>(fetched);
    if (!ok(fetched) || typeof data?.yamlPipeline !== "string") {
      gap(r, `pipeline ${meta.identifier}: ${ok(fetched) ? "Harness returned no YAML" : detailOf(fetched)}`);
      continue;
    }
    add(r, scope, "pipeline", meta.identifier, meta.name ?? meta.identifier, {
      identifier: meta.identifier,
      name: meta.name ?? meta.identifier,
      yaml: data.yamlPipeline,
    });
  }
}

/** What the build's own repository import says of itself (`importRepo` in harness.ts). */
const IMPORTED_BY_BUILD = /^Imported from github\.com\/[^ ]+ by Workshop Orchestrator\.$/;

async function readRepositories(scope: HarnessScope, r: Reading) {
  const listed = await listArray(scope, "/code/api/v1/repos", { page: "page", size: "limit", first: 1, max: 100 });
  if (!listed.ok) return gap(r, `code repositories: ${listed.detail}`);
  for (const repo of listed.items) {
    const identifier = typeof repo.identifier === "string" ? repo.identifier : undefined;
    if (!identifier) continue;
    // The files are the repository's own history and are not compared; what
    // a person sets up is that the repository is there, and where from.
    const body = pick(repo, ["identifier", "description", "default_branch", "is_public"]);
    add(r, scope, "code_repo", identifier, identifier, body);
    if (typeof repo.description === "string" && IMPORTED_BY_BUILD.test(repo.description))
      r.tagged.add(itemKey("code_repo", identifier, undefined, scope.project));
  }
}

/** What Artifact Registry reports about a registry rather than what someone set on it. */
const REGISTRY_VOLATILE = ["url", "registrySize", "artifactsCount", "downloadsCount", "lastModified", "modifiedAt", "parentRef", "uuid"];

async function readRegistries(scope: HarnessScope, r: Reading) {
  const space = spaceRef(scope);
  const listed = await listArray(
    scope,
    `/har/api/v1/spaces/${space}/+/registries`,
    { page: "page", size: "size", first: 0, max: 100 },
    (d) => {
      const regs = (d as { registries?: unknown } | null)?.registries;
      return Array.isArray(regs) ? regs : null;
    },
  );
  if (!listed.ok) return gap(r, `artifact registries: ${listed.detail}`);
  for (const entry of listed.items) {
    const identifier = typeof entry.identifier === "string" ? entry.identifier : undefined;
    if (!identifier) continue;
    // A listing also shows what a parent scope holds; only this scope's own are read here.
    const path = typeof entry.path === "string" ? entry.path : undefined;
    if (path && path.replace(/\/\+$/, "").split("/").slice(0, -1).join("/") !== space) continue;
    const fetched = await request(scope.token, "GET", `/har/api/v1/registry/${space}/${encodeURIComponent(identifier)}/+`, {});
    const data = jsonOf(fetched) as Json | null;
    if (!ok(fetched) || !data || typeof data !== "object") {
      gap(r, `registry ${identifier}: ${ok(fetched) ? "Harness returned nothing" : detailOf(fetched)}`);
      continue;
    }
    const body = stripVolatile(
      pick(data, [
        "identifier",
        "packageType",
        "description",
        "labels",
        "allowedPattern",
        "blockedPattern",
        "cleanupPolicy",
        "config",
        "isPublic",
      ]),
      REGISTRY_VOLATILE,
    ) as Json;
    add(r, scope, "registry", identifier, identifier, body);
  }
}

/** The fields an IaCM workspace is created with: everything else is its state. */
const WORKSPACE_FIELDS = [
  "identifier",
  "name",
  "description",
  "provisioner",
  "provisioner_version",
  "provisioner_configuration",
  "provider_connector",
  "provider_connectors",
  "terragrunt_provider",
  "terragrunt_version",
  "run_all",
  "repository",
  "repository_branch",
  "repository_commit",
  "repository_sha",
  "repository_connector",
  "repository_path",
  "repository_submodules",
  "sparse_checkout",
  "cost_estimation_enabled",
  "ccm_cost_enabled",
  "prune_sensitive_data",
  "terraform_variables",
  "environment_variables",
  "terraform_variable_files",
  "variable_sets",
  "default_pipelines",
  "budget",
  "tags",
] as const;

async function readIacm(scope: HarnessScope, r: Reading) {
  const base = `/iacm/api/orgs/${encodeURIComponent(scope.org!)}/projects/${encodeURIComponent(scope.project!)}`;
  const listed = await listArray(scope, `${base}/workspaces`, { page: "page", size: "limit", first: 1, max: 30 });
  if (!listed.ok) gap(r, `IaCM workspaces: ${listed.detail}`);
  else
    for (const entry of listed.items) {
      const identifier = typeof entry.identifier === "string" ? entry.identifier : undefined;
      if (!identifier) continue;
      const fetched = await request(scope.token, "GET", `${base}/workspaces/${encodeURIComponent(identifier)}`, scopeQuery(scope));
      const data = jsonOf(fetched) as Json | null;
      if (!ok(fetched) || !data || typeof data !== "object") {
        gap(r, `IaCM workspace ${identifier}: ${ok(fetched) ? "Harness returned nothing" : detailOf(fetched)}`);
        continue;
      }
      add(r, scope, "iacm_workspace", identifier, typeof data.name === "string" ? data.name : identifier, pick(data, WORKSPACE_FIELDS));
    }

  const sets = await request(scope.token, "GET", `${base}/variable-sets`, scopeQuery(scope));
  const list = jsonOf(sets);
  if (!ok(sets) || !Array.isArray(list))
    return gap(r, `IaCM variable sets: ${ok(sets) ? "Harness returned something other than a list" : detailOf(sets)}`);
  for (const entry of list as Json[]) {
    const identifier = typeof entry?.identifier === "string" ? entry.identifier : undefined;
    if (!identifier) continue;
    const fetched = await request(scope.token, "GET", `${base}/variable-set/${encodeURIComponent(identifier)}`, scopeQuery(scope));
    const data = jsonOf(fetched) as Json | null;
    if (!ok(fetched) || !data || typeof data !== "object") {
      gap(r, `IaCM variable set ${identifier}: ${ok(fetched) ? "Harness returned nothing" : detailOf(fetched)}`);
      continue;
    }
    const set = (data.variable_set as Json | undefined) ?? data;
    add(
      r,
      scope,
      "iacm_variable_set",
      identifier,
      typeof set.name === "string" ? set.name : identifier,
      stripVolatile(set, ["account", "org", "project", "created", "updated"]) as Json,
    );
  }
}

async function readDatabases(scope: HarnessScope, r: Reading) {
  const base = `/dbops/v1/orgs/${encodeURIComponent(scope.org!)}/projects/${encodeURIComponent(scope.project!)}/dbschema`;
  const listed = await listArray(scope, base, { page: "page", size: "limit", first: 0, max: 100 });
  if (!listed.ok) return gap(r, `database schemas: ${listed.detail}`);
  for (const schema of listed.items) {
    const identifier = typeof schema.identifier === "string" ? schema.identifier : undefined;
    if (!identifier) continue;
    add(
      r,
      scope,
      "db_schema",
      identifier,
      typeof schema.name === "string" ? schema.name : identifier,
      pick(schema, ["identifier", "name", "type", "migrationType", "changelog", "changeLogScript", "service", "usePercona", "tags"]),
    );

    const instances = await request(scope.token, "POST", `${base}/${encodeURIComponent(identifier)}/instancelist`, scopeQuery(scope), {});
    const list = jsonOf(instances);
    if (!ok(instances) || !Array.isArray(list)) {
      gap(
        r,
        `database instances of ${identifier}: ${ok(instances) ? "Harness returned something other than a list" : detailOf(instances)}`,
      );
      continue;
    }
    for (const inst of list as Json[]) {
      const id = typeof inst?.identifier === "string" ? inst.identifier : undefined;
      if (!id) continue;
      add(
        r,
        scope,
        "db_instance",
        id,
        typeof inst.name === "string" ? inst.name : id,
        pick(inst, ["identifier", "name", "connector", "branch", "context", "substituteProperties", "tags"]),
        identifier,
      );
    }
  }
}

/** Read at the org's level and in every project. */
const SHARED_READERS = [
  readConnectors,
  readVariables,
  readSecrets,
  readTemplates,
  readEnvironments,
  readServices,
  readPolicies,
  readFilters,
  readRepositories,
  readRegistries,
];

/** Pipelines, IaCM and Database DevOps live only in a project. */
const PROJECT_READERS = [readPipelines, readIacm, readDatabases];

/**
 * Everything at one org's level, or in one project when the scope names one.
 * Never throws for one kind that could not be listed: that is a gap, named on
 * the capture, and the rest is still read.
 */
export async function readHarnessScope(scope: HarnessScope): Promise<Reading> {
  const reading: Reading = { items: [], gaps: [], tagged: new Set() };
  for (const read of scope.project ? [...SHARED_READERS, ...PROJECT_READERS] : SHARED_READERS) {
    try {
      await read(scope, reading);
    } catch (err) {
      gap(reading, `${read.name.replace(/^read/, "").toLowerCase()}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return reading;
}

/** Every project in an org, by identifier. */
export async function listProjects(scope: HarnessScope): Promise<{ ok: true; projects: string[] } | { ok: false; detail: string }> {
  const listed = await listPages<{ project?: { identifier?: unknown } }>(
    scope.token,
    "GET",
    "/ng/api/projects",
    { accountIdentifier: scope.accountId, orgIdentifier: scope.org ?? "" },
    { page: "pageIndex", size: "pageSize" },
  );
  if (!listed.ok) return listed;
  return {
    ok: true,
    projects: listed.items.map((p) => p.project?.identifier).filter((id): id is string => typeof id === "string"),
  };
}

/**
 * The org's level and the projects named, or every project when `projects`
 * is null. A kind that could not be read in several projects, usually because
 * the module is not on in the account, is one gap naming how many rather than
 * one per project.
 */
export async function readOrgAndProjects(scope: HarnessScope, projects: string[] | null): Promise<Reading & { projects: string[] }> {
  const reading = await readHarnessScope({ ...scope, project: undefined });
  let wanted = projects;
  if (wanted === null) {
    const listed = await listProjects(scope);
    if (!listed.ok) {
      gap(reading, `projects: ${listed.detail}`);
      wanted = [];
    } else wanted = listed.projects;
  }

  const projectGaps = new Map<string, string[]>();
  for (const project of wanted) {
    const read = await readHarnessScope({ ...scope, project });
    reading.items.push(...read.items);
    for (const key of read.tagged) reading.tagged.add(key);
    for (const g of read.gaps) projectGaps.set(g.detail, [...(projectGaps.get(g.detail) ?? []), project]);
  }
  for (const [detail, where] of projectGaps)
    gap(
      reading,
      where.length === 1
        ? `project ${where[0]}: ${detail}`
        : `${where.length} projects (${where.slice(0, 3).join(", ")}${where.length > 3 ? ", …" : ""}): ${detail}`,
    );

  return { ...reading, projects: wanted };
}

/**
 * The workshop's own org and its projects (every one when `projects` is null),
 * in whichever Harness account the run was built in (see `withHarnessAccount`).
 */
export async function readWorkshopOrg(orgId: string, projects: string[] | null = null): Promise<Reading & { projects: string[] }> {
  const cfg = harnessCfg();
  return readOrgAndProjects({ token: cfg.apiKey, accountId: cfg.accountId, org: orgId }, projects);
}

/**
 * Everything a saved token can see in the places ticked: the account's own
 * level, and each org's level with every project in it. Nothing is compared;
 * what is read is all of it. Each item says where it came from, so the same
 * identifier in two orgs stays two items.
 */
export async function readAccountContent(
  token: string,
  accountId: string,
  where: { account: boolean; orgs: string[] },
): Promise<Reading & { projects: string[] }> {
  const reading: Reading & { projects: string[] } = { items: [], gaps: [], tagged: new Set(), projects: [] };
  const take = (read: Reading, label: string) => {
    reading.items.push(...read.items);
    for (const g of read.gaps) reading.gaps.push({ ...g, detail: `${label}: ${g.detail}` });
  };
  if (where.account) take(await readHarnessScope({ token, accountId, labelOrg: true }), "account");
  for (const org of where.orgs) {
    try {
      const read = await readOrgAndProjects({ token, accountId, org, labelOrg: true }, null);
      take(read, `org ${org}`);
      reading.projects.push(...read.projects.map((p) => `${org}/${p}`));
    } catch (err) {
      reading.gaps.push({ source: "harness", detail: `org ${org}: ${err instanceof Error ? err.message : String(err)}` });
    }
  }
  return reading;
}
