import { harnessCfg } from "../config.js";
import { FILTER_SERVICES, dataOf, detailOf, listPages, listPolicy, ok, request, type Json, type Query } from "../org-content.js";
import { hashBody, stripVolatile, SECRET_REDACTED } from "./canonical.js";
import type { SnapshotGap, SnapshotItem } from "./types.js";

/**
 * Reading one Harness organization's own content, for Contribute.
 *
 * This is the read half of what `org-content.ts` copies in: the same kinds,
 * listed through the same endpoints and its own `request`/`listPages`, so what
 * a workshop is compared on is exactly what a workshop is built from. Only the
 * org's level is read. Each attendee's project is theirs to practise in and is
 * never captured; that is said in the Capture dialog.
 *
 * Two things make a body comparable between two readings:
 *
 *   * **The org's own identifier becomes `{{org_id}}`.** A template copied
 *     from a source org names that org; the same template in a workshop names
 *     the workshop's. Written as a placeholder, the two read alike, and the
 *     body is already a recipe that `placeholders.ts` can fill for a new org.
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
  org: string;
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

const scopeQuery = (scope: HarnessScope): Query => ({ accountIdentifier: scope.accountId, orgIdentifier: scope.org });

/** Every occurrence of the org's identifier, as a whole word, becomes `{{org_id}}`. */
export function placeholderOrg<T>(value: T, org: string): T {
  const pattern = new RegExp(`(?<![\\w-])${org.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`, "g");
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return v.replace(pattern, "{{org_id}}");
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
  if (madeByOrchestrator(raw)) reading.tagged.add(`${kind}:${group ? `${group}/` : ""}${identifier}`);
  let body = withoutProvenance(stripVolatile(raw, HARNESS_VOLATILE) as Json);
  if (typeof body.yaml === "string") body = { ...body, yaml: comparableYaml(body.yaml) };
  body = placeholderOrg(body, scope.org);
  delete body.orgIdentifier;
  const key = `${kind}:${group ? `${group}/` : ""}${identifier}`;
  reading.items.push({ source: "harness", kind, key, name, ...(group ? { group } : {}), body, hash: hashBody(body) });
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

/**
 * Everything at one org's level. Never throws for one kind that could not be
 * listed: that is a gap, named on the capture, and the rest is still read.
 */
export async function readHarnessScope(scope: HarnessScope): Promise<Reading> {
  const reading: Reading = { items: [], gaps: [], tagged: new Set() };
  for (const read of [
    readConnectors,
    readVariables,
    readSecrets,
    readTemplates,
    readEnvironments,
    readServices,
    readPolicies,
    readFilters,
  ]) {
    try {
      await read(scope, reading);
    } catch (err) {
      gap(reading, `${read.name.replace(/^read/, "").toLowerCase()}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return reading;
}

/** The workshop's own org, in whichever Harness account the run was built in (see `withHarnessAccount`). */
export async function readWorkshopOrg(orgId: string): Promise<Reading> {
  const cfg = harnessCfg();
  return readHarnessScope({ token: cfg.apiKey, accountId: cfg.accountId, org: orgId });
}
