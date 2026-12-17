import { azureCfg, makeClusterName, region as gcpRegion } from "../config.js";
import { harnessCfg } from "../config.js";
import { accountsFor, type Cloud, type RunRow } from "../db.js";
import { createProject, importRepo, isDuplicate, orgIdentifier, projectIdentifier } from "../harness.js";
import { detailOf, ok, request, rescopeYaml, type Json, type Reply } from "../org-content.js";
import { applyAws, awsCluster } from "./aws.js";
import { applyAzure, azureCluster, runResourceGroup } from "./azure.js";
import { SECRET_REDACTED } from "./canonical.js";
import { askJson } from "./claude.js";
import type { ChangeItem } from "./diff.js";
import { applyGcp, gcpCluster } from "./gcp.js";
import { applyManifests } from "./kubernetes.js";
import { fillPlaceholders, unfilled } from "./placeholders.js";
import type { ApplyContext, ApplyOutcome, CaptureSource, ClusterConnection, Placeholders, Recipe } from "./types.js";

/**
 * My Content: turning a kept change into something that builds it again, and
 * building it into a new workshop.
 *
 * A change's saved copy is already most of a recipe. Harness content and
 * Kubernetes objects replay as they are, through Harness's API and a
 * server-side apply; what Claude writes is the cloud part, an ARM template, a
 * set of Cloud Control resources or a run of Google API calls, because those
 * need someone to decide which settings make the thing and which are just
 * what the cloud reported about it.
 *
 * Everything is addressed through placeholders (`{{org_id}}`,
 * `{{resource_group}}`), filled in for the workshop it is built into.
 */

const NEEDS_VALUE = "123";

/* ------------------------------------------------------------------ *
 * Preparing
 * ------------------------------------------------------------------ */

const isK8s = (item: ChangeItem) => item.kind.startsWith("k8s:");

/** Kubernetes Secrets whose values were never saved can only be built with a stand-in. */
function k8sManifest(item: ChangeItem): Record<string, unknown> {
  const body = item.body as Record<string, unknown>;
  if (body.kind !== "Secret") return body;
  const fill = (data: unknown, encode: boolean) =>
    data && typeof data === "object"
      ? Object.fromEntries(
          Object.entries(data as Record<string, unknown>).map(([k, v]) => [
            k,
            v === SECRET_REDACTED ? (encode ? Buffer.from(NEEDS_VALUE).toString("base64") : NEEDS_VALUE) : v,
          ]),
        )
      : data;
  return { ...body, data: fill(body.data, true), ...(body.stringData ? { stringData: fill(body.stringData, false) } : {}) };
}

const CLOUD_RECIPE: Record<Cloud, { type: Recipe["type"]; ask: string; schema: Record<string, unknown> }> = {
  azure: {
    type: "arm_template",
    ask: `Write one ARM deployment template (resource-group scope, $schema https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#) that creates these resources in the workshop's resource group. Use only settings a person chose; leave out read-only and reported properties (ids, provisioningState, endpoints the platform assigns). Name resources as they are named, keeping placeholders such as {{suffix}} or {{resource_group}} where they appear. Put the location as "[resourceGroup().location]". Never name another subscription or resource group. A secret value shown as <redacted> becomes a securestring parameter with no default.`,
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["template_json", "notes"],
      properties: { template_json: { type: "string" }, notes: { type: "string" } },
    },
  },
  aws: {
    type: "cloud_control",
    ask: `Write the AWS Cloud Control resources (typeName such as AWS::S3::Bucket, and desiredState as a JSON object string) that create these resources in the workshop's own account and region, in the order they must be created. Use only properties Cloud Control accepts on create, and only settings a person chose; leave out read-only properties (Arn, Id, generated endpoints). Keep placeholders such as {{aws_account_id}}, {{aws_region}} and {{suffix}} where they appear, and never name another account. A secret value shown as <redacted> becomes the string "123", which the person replaces later.`,
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["resources", "notes"],
      properties: {
        resources: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["typeName", "desired_state_json"],
            properties: { typeName: { type: "string" }, desired_state_json: { type: "string" } },
          },
        },
        notes: { type: "string" },
      },
    },
  },
  gcp: {
    type: "gcp_rest",
    ask: `Write the Google Cloud REST calls (https URLs on *.googleapis.com, method POST, PUT or PATCH, and a JSON body string) that create these resources in the workshop's project, in the order they must run. Use the project as {{project_id}} and the region as {{gcp_region}} in every URL and body. Use only settings a person chose; leave out output-only fields (selfLink, id, creationTimestamp, status). For each call, list the HTTP statuses that mean it was already done (usually 409). A secret value shown as <redacted> becomes the string "123", which the person replaces later.`,
    schema: {
      type: "object",
      additionalProperties: false,
      required: ["steps", "notes"],
      properties: {
        steps: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["method", "url", "body_json", "already_done"],
            properties: {
              method: { type: "string", enum: ["POST", "PUT", "PATCH"] },
              url: { type: "string" },
              body_json: { type: "string" },
              already_done: { type: "array", items: { type: "integer" } },
            },
          },
        },
        notes: { type: "string" },
      },
    },
  },
};

const SYSTEM = `You turn a saved copy of cloud resources from a training workshop into a recipe that builds the same resources again in a new workshop. The copy was read from the cloud's API, so it holds settings a person chose mixed with values the cloud reports about itself; keep the first and drop the second. The recipe runs unattended, may run twice, and must touch nothing outside the workshop's own resource group, account or project. Placeholders in double braces stand for the new workshop's own names and must be kept exactly as written.`;

function parseJson(text: string, what: string): Record<string, unknown> {
  try {
    const value = JSON.parse(text) as unknown;
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {}
  throw new Error(`Claude's ${what} was not a JSON object`);
}

/** A Harness item's identifier within its scope: its key without the kind and the project. */
export function harnessIdentifier(item: Pick<ChangeItem, "key" | "kind" | "project">): string {
  const rest = item.key.slice(item.kind.length + 1);
  return item.project && rest.startsWith(`${item.project}:`) ? rest.slice(item.project.length + 1) : rest;
}

/**
 * The recipe for one kept change: a list, since a card can hold a chain of items.
 *
 * `attendeeProjects` is the captured workshop's attendees' project identifiers.
 * Something kept from one of those is built into every attendee's project of
 * the new workshop, since their projects are named after them rather than
 * after anything the recipe could carry; the same thing kept from several of
 * them is one recipe.
 */
export async function prepareRecipe(
  source: CaptureSource,
  title: string,
  items: ChangeItem[],
  opts: { attendeeProjects?: ReadonlySet<string> } = {},
): Promise<Recipe[]> {
  const kept = items.filter((i) => i.type !== "removed");
  if (kept.length === 0) throw new Error("a removal cannot be built again; recommend it instead");

  if (source === "harness") {
    const seen = new Set<string>();
    const out: Recipe[] = [];
    for (const i of kept) {
      const attendees = !!i.project && !!opts.attendeeProjects?.has(i.project);
      const recipe: Recipe = {
        type: "harness",
        kind: i.kind,
        identifier: harnessIdentifier(i),
        body: i.body,
        ...(i.project ? { project: i.project } : {}),
        ...(attendees ? { attendees: true } : {}),
      };
      const same = JSON.stringify([recipe.kind, recipe.identifier, recipe.body, attendees ? "*" : (i.project ?? "")]);
      if (seen.has(same)) continue;
      seen.add(same);
      out.push(recipe);
    }
    return out;
  }

  const recipes: Recipe[] = [];
  const cloudItems = kept.filter((i) => !isK8s(i));
  const k8sItems = kept.filter(isK8s);

  if (cloudItems.length > 0) {
    const spec = CLOUD_RECIPE[source];
    const user = `${spec.ask}\n\nThe change: ${title}\n\nThe saved copy:\n${JSON.stringify(
      cloudItems.map((i) => ({ type: i.kind, name: i.name, inside: i.group, configuration: i.body })),
      null,
      1,
    )}`;
    if (spec.type === "arm_template") {
      const reply = await askJson<{ template_json: string }>({ system: SYSTEM, user, schema: spec.schema, effort: "high" });
      recipes.push({ type: "arm_template", template: parseJson(reply.template_json, "template") });
    } else if (spec.type === "cloud_control") {
      const reply = await askJson<{ resources: { typeName: string; desired_state_json: string }[] }>({
        system: SYSTEM,
        user,
        schema: spec.schema,
        effort: "high",
      });
      recipes.push({
        type: "cloud_control",
        resources: reply.resources.map((r) => ({
          typeName: r.typeName,
          desiredState: parseJson(r.desired_state_json, `${r.typeName} state`),
        })),
      });
    } else {
      const reply = await askJson<{
        steps: { method: "POST" | "PUT" | "PATCH"; url: string; body_json: string; already_done: number[] }[];
      }>({
        system: SYSTEM,
        user,
        schema: spec.schema,
        effort: "high",
      });
      recipes.push({
        type: "gcp_rest",
        steps: reply.steps.map((s) => ({
          method: s.method,
          url: s.url,
          ...(s.body_json.trim() ? { body: JSON.parse(s.body_json) as unknown } : {}),
          alreadyDone: s.already_done.length ? s.already_done : [409],
        })),
      });
    }
  }

  if (k8sItems.length > 0) recipes.push({ type: "k8s_manifests", cloud: source, manifests: k8sItems.map(k8sManifest) });
  return recipes;
}

/* ------------------------------------------------------------------ *
 * Building into a new workshop
 * ------------------------------------------------------------------ */

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

export function placeholdersFor(run: RunRow): Placeholders {
  const o = run.outputs ?? {};
  const suffix = run.id.replace(/-/g, "").slice(0, 6);
  const p: Placeholders = { org_id: orgIdentifier(run.name, run.id), workshop_slug: run.slug, suffix };
  if (run.clouds.includes("gcp")) {
    p.project_id = str(o.gcp_project_id) ?? run.gcp_project_id ?? undefined;
    p.project_number = str(o.gcp_project_number);
    p.gcp_region = str(o.gcp_region) ?? gcpRegion;
  }
  if (run.clouds.includes("azure")) {
    p.subscription_id = azureCfg().subscriptionId;
    p.resource_group = runResourceGroup(run);
    p.azure_location = str(o.azure_location) ?? azureCfg().location;
  }
  if (run.clouds.includes("aws")) {
    p.aws_account_id = str(o.aws_account_id);
    p.aws_region = str(o.aws_region);
  }
  p.cluster_name = str(o.gke_cluster_name) ?? str(o.aks_cluster_name) ?? str(o.eks_cluster_name) ?? makeClusterName(run.slug, run.id);
  return p;
}

/** Create it, or when it is there already (an official item a kept change edited), replace it. */
async function createOrReplace(create: () => Promise<Reply>, replace: () => Promise<Reply>): Promise<ApplyOutcome> {
  const created = await create();
  if (ok(created)) return { ok: true };
  if (!isDuplicate(created.status, created.text) && !/identifier must be unique/i.test(created.text))
    return { ok: false, detail: detailOf(created) };
  const replaced = await replace();
  return ok(replaced) ? { ok: true, detail: "replaced the one already there" } : { ok: false, detail: detailOf(replaced) };
}

const GITHUB_REPO = /github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?(?=[\s/]|\.?$)/;

/**
 * One Harness recipe into `org`, or into `project` in it when given. The
 * project already exists (see `applyRecipe`).
 */
export async function applyHarness(org: string, recipe: Extract<Recipe, { type: "harness" }>, project?: string): Promise<ApplyOutcome> {
  const cfg = harnessCfg();
  const token = cfg.apiKey;
  const account = { accountIdentifier: cfg.accountId };
  const where = { orgIdentifier: org, ...(project ? { projectIdentifier: project } : {}) };
  const scoped = { ...account, ...where };
  const yamlScope = { orgIdentifier: org, projectIdentifier: project ?? null };
  const body = recipe.body as Json;
  const id = recipe.identifier;
  const name = typeof body.name === "string" ? body.name : id;
  const space = [cfg.accountId, org, project].filter(Boolean).join("/");
  const inProject = (what: string): ApplyOutcome | null =>
    project ? null : { ok: false, detail: `a ${what} can only be built in a project` };
  const projectBase = `/orgs/${encodeURIComponent(org)}/projects/${encodeURIComponent(project ?? "")}`;

  switch (recipe.kind) {
    case "connector": {
      const connector = { ...body, ...where };
      return createOrReplace(
        () => request(token, "POST", "/ng/api/connectors", scoped, { connector }),
        () => request(token, "PUT", "/ng/api/connectors", scoped, { connector }),
      );
    }
    case "variable": {
      const variable = { ...body, ...where };
      return createOrReplace(
        () => request(token, "POST", "/ng/api/variables", account, { variable }),
        () => request(token, "PUT", "/ng/api/variables", account, { variable }),
      );
    }
    case "secret": {
      // A secret's value was never saved. It is made with a stand-in, the way
      // the copy stands in for one it cannot fill, and someone puts the real
      // value in; one that exists already is left alone.
      const secret = {
        ...body,
        ...where,
        description: "Created from My Content. The value was not saved: put the right one in before anything uses it.",
        spec: { ...((body.spec as Json) ?? {}), value: NEEDS_VALUE },
      };
      const created = await request(token, "POST", "/ng/api/v2/secrets", scoped, { secret });
      if (ok(created)) return { ok: true, detail: "needs a value" };
      return isDuplicate(created.status, created.text) ? { ok: true, detail: "already there" } : { ok: false, detail: detailOf(created) };
    }
    case "template": {
      const [identifier, versionLabel] = [String(body.identifier ?? id.split("@")[0]), String(body.versionLabel ?? id.split("@")[1])];
      const yaml = rescopeYaml(String(body.yaml), "template", {
        name,
        identifier,
        versionLabel,
        ...yamlScope,
      });
      return createOrReplace(
        () => request(token, "POST", "/template/api/templates", { ...scoped, storeType: "INLINE" }, yaml),
        () =>
          request(
            token,
            "PUT",
            `/template/api/templates/update/${encodeURIComponent(identifier)}/${encodeURIComponent(versionLabel)}`,
            { ...scoped, storeType: "INLINE" },
            yaml,
          ),
      );
    }
    case "environment":
    case "service": {
      const root = recipe.kind === "environment" ? "environment" : "service";
      const path = recipe.kind === "environment" ? "/ng/api/environmentsV2" : "/ng/api/servicesV2";
      const yaml = typeof body.yaml === "string" ? rescopeYaml(body.yaml, root, { name, identifier: id, ...yamlScope }) : undefined;
      const payload = {
        identifier: id,
        name,
        ...where,
        description: body.description,
        tags: body.tags,
        ...(recipe.kind === "environment" ? { type: body.type ?? "PreProduction" } : {}),
        ...(yaml ? { yaml } : {}),
      };
      return createOrReplace(
        () => request(token, "POST", path, account, payload),
        () => request(token, "PUT", path, account, payload),
      );
    }
    case "infrastructure": {
      const [environment, identifier] = id.includes("/")
        ? [id.split("/")[0]!, id.split("/").slice(1).join("/")]
        : [String(body.environmentRef), id];
      const yaml = rescopeYaml(String(body.yaml), "infrastructureDefinition", {
        name,
        identifier,
        ...yamlScope,
        environmentRef: environment,
      });
      const payload = {
        identifier,
        name,
        ...where,
        environmentRef: environment,
        type: body.type,
        deploymentType: body.deploymentType,
        tags: body.tags,
        yaml,
      };
      return createOrReplace(
        () => request(token, "POST", "/ng/api/infrastructures", account, payload),
        () => request(token, "PUT", "/ng/api/infrastructures", account, payload),
      );
    }
    case "policy": {
      const payload = { identifier: id, name, rego: body.rego };
      return createOrReplace(
        () => request(token, "POST", "/pm/api/v1/policies", scoped, payload),
        () => request(token, "PATCH", `/pm/api/v1/policies/${encodeURIComponent(id)}`, scoped, payload),
      );
    }
    case "policy_set": {
      const { policies, ...rest } = body;
      const made = await createOrReplace(
        () => request(token, "POST", "/pm/api/v1/policysets", scoped, { ...rest, identifier: id }),
        () => request(token, "PATCH", `/pm/api/v1/policysets/${encodeURIComponent(id)}`, scoped, rest),
      );
      if (!made.ok) return made;
      // A create never attaches the policies (see `copyPolicySets`), so they go on after.
      const attached = await request(token, "PATCH", `/pm/api/v1/policysets/${encodeURIComponent(id)}`, scoped, { policies });
      return ok(attached) ? made : { ok: false, detail: `made, but its policies did not attach: ${detailOf(attached)}` };
    }
    case "filter": {
      const type = String(body.filterType);
      const path =
        type === "Template" ? "/template/api/filters" : type.startsWith("Pipeline") ? "/pipeline/api/filters" : "/ng/api/filters";
      const payload = {
        name,
        identifier: String(body.identifier ?? id.split("/").pop()),
        ...where,
        filterVisibility: "EveryOne",
        filterProperties: { ...((body.filterProperties as Json) ?? {}), filterType: type },
      };
      return createOrReplace(
        () => request(token, "POST", path, account, payload),
        () => request(token, "PUT", path, account, payload),
      );
    }
    case "pipeline": {
      const refused = inProject("pipeline");
      if (refused) return refused;
      // Raw YAML under a JSON content type, as the template endpoint takes it.
      const yaml = rescopeYaml(String(body.yaml), "pipeline", { name, identifier: id, ...yamlScope });
      return createOrReplace(
        () => request(token, "POST", "/pipeline/api/pipelines/v2", { ...scoped, storeType: "INLINE" }, yaml),
        () => request(token, "PUT", `/pipeline/api/pipelines/v2/${encodeURIComponent(id)}`, { ...scoped, storeType: "INLINE" }, yaml),
      );
    }
    case "code_repo": {
      // A repository's files are not saved. One imported from GitHub is imported
      // again; any other is made empty, for someone to push to.
      const from = typeof body.description === "string" ? body.description.match(GITHUB_REPO)?.[1] : undefined;
      if (from) {
        const already = await importRepo(org, project, id, from);
        return { ok: true, detail: already ? "already there" : `imported from github.com/${from}` };
      }
      const created = await request(token, "POST", "/code/api/v1/repos", scoped, {
        identifier: id,
        description: body.description ?? "",
        default_branch: body.default_branch ?? "main",
        is_public: body.is_public ?? false,
        readme: true,
      });
      if (ok(created)) return { ok: true, detail: "made empty: its files were not saved" };
      return isDuplicate(created.status, created.text) ? { ok: true, detail: "already there" } : { ok: false, detail: detailOf(created) };
    }
    case "registry": {
      const payload = { ...body, identifier: id, parentRef: space };
      return createOrReplace(
        () => request(token, "POST", "/har/api/v1/registry", { ...account, space_ref: `${space}/+` }, payload),
        () => request(token, "PUT", `/har/api/v1/registry/${space}/${encodeURIComponent(id)}/+`, account, payload),
      );
    }
    case "iacm_workspace": {
      const refused = inProject("IaCM workspace");
      if (refused) return refused;
      const base = `/iacm/api${projectBase}/workspaces`;
      const payload = { provider_connector: "", terraform_variables: {}, ...body, identifier: id, name };
      return createOrReplace(
        () => request(token, "POST", base, scoped, payload),
        () => request(token, "PUT", `${base}/${encodeURIComponent(id)}`, scoped, payload),
      );
    }
    case "iacm_variable_set": {
      const refused = inProject("IaCM variable set");
      if (refused) return refused;
      const base = `/iacm/api${projectBase}/variable-set`;
      const payload = { ...body, identifier: id, name };
      return createOrReplace(
        () => request(token, "POST", base, scoped, payload),
        () => request(token, "PUT", `${base}/${encodeURIComponent(id)}`, scoped, payload),
      );
    }
    case "db_schema": {
      const refused = inProject("database schema");
      if (refused) return refused;
      const base = `/dbops/v1${projectBase}/dbschema`;
      const payload = { ...body, identifier: id, name };
      return createOrReplace(
        () => request(token, "POST", base, scoped, payload),
        () => request(token, "PUT", `${base}/${encodeURIComponent(id)}`, scoped, payload),
      );
    }
    case "db_instance": {
      const refused = inProject("database instance");
      if (refused) return refused;
      const [schema, identifier] = [id.split("/")[0]!, id.split("/").slice(1).join("/")];
      const base = `/dbops/v1${projectBase}/dbschema/${encodeURIComponent(schema)}/instance`;
      const payload = { ...body, identifier, name };
      return createOrReplace(
        () => request(token, "POST", base, scoped, payload),
        () => request(token, "PUT", `${base}/${encodeURIComponent(identifier)}`, scoped, payload),
      );
    }
    default:
      return { ok: false, detail: `no way to build a Harness ${recipe.kind}` };
  }
}

const CLUSTERS: Record<Cloud, (run: RunRow) => Promise<ClusterConnection | null>> = {
  azure: azureCluster,
  gcp: gcpCluster,
  aws: awsCluster,
};

/** The Harness kinds in the order the copy uses, so a reference finds what it names. */
const HARNESS_ORDER = [
  "secret",
  "connector",
  "variable",
  "code_repo",
  "registry",
  "template",
  "environment",
  "infrastructure",
  "service",
  "iacm_variable_set",
  "iacm_workspace",
  "db_schema",
  "db_instance",
  "pipeline",
  "policy",
  "policy_set",
  "filter",
];

/**
 * Harness before the clouds and Kubernetes last, Harness kinds in the order they reference each other, and
 * within that anything that names another recipe's identifier (a stage template's `templateRef` to a step
 * template) after it, so the thing it points at already exists.
 */
export function orderRecipes(recipes: Recipe[]): Recipe[] {
  const rank = (r: Recipe) => (r.type === "harness" ? HARNESS_ORDER.indexOf(r.kind) : r.type === "k8s_manifests" ? 100 : 50);
  const pending = recipes
    .map((r, i) => ({ r, i }))
    .sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i)
    .map(({ r }) => r);
  const text = new Map(pending.map((r) => [r, r.type === "harness" ? JSON.stringify(r.body) : ""]));
  const needs = (r: Recipe, other: Recipe) =>
    r !== other &&
    r.type === "harness" &&
    other.type === "harness" &&
    new RegExp(
      `(^|[^A-Za-z0-9_])${other.identifier
        .split("@")[0]!
        .split("/")
        .pop()!
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^A-Za-z0-9_]|$)`,
    ).test(text.get(r)!);

  const ordered: Recipe[] = [];
  while (pending.length) {
    const next = pending.findIndex((r) => !pending.some((other) => needs(r, other)));
    ordered.push(...pending.splice(next === -1 ? 0 : next, 1));
  }
  return ordered;
}

/** One recipe into the workshop `ctx` names. The cloud appliers fill placeholders and refuse anything outside the workshop themselves. */
export async function applyRecipe(ctx: ApplyContext, recipe: Recipe): Promise<ApplyOutcome> {
  switch (recipe.type) {
    case "harness":
      return applyHarnessRecipe(ctx, recipe);
    case "arm_template":
      return applyAzure(ctx, recipe);
    case "cloud_control":
      return applyAws(ctx, recipe);
    case "gcp_rest":
      return applyGcp(ctx, recipe);
    case "k8s_manifests": {
      const conn = await CLUSTERS[recipe.cloud](ctx.run);
      if (!conn) return { ok: false, detail: `this workshop has no ${recipe.cloud} cluster` };
      const manifests = fillPlaceholders(recipe.manifests, ctx.placeholders);
      const left = unfilled(manifests);
      if (left.length) return { ok: false, detail: `nothing to fill ${left.join(", ")} with` };
      return applyManifests(conn, manifests);
    }
  }
}

/**
 * Where a Harness recipe goes: the org's level, the project it came from
 * (made first if the new workshop has none by that name), or every attendee's
 * project when it came from one of theirs.
 */
async function applyHarnessRecipe(ctx: ApplyContext, recipe: Extract<Recipe, { type: "harness" }>): Promise<ApplyOutcome> {
  const org = ctx.placeholders.org_id;
  let targets: (string | undefined)[] = [undefined];
  if (recipe.attendees) {
    targets = (await accountsFor(ctx.run.id)).map(({ email }) => projectIdentifier(email));
    if (targets.length === 0) return { ok: false, detail: "it belongs in attendees' projects, and this workshop has no attendees yet" };
  } else if (recipe.project) {
    targets = [recipe.project];
    try {
      await createProject(org, recipe.project, recipe.project, "Created from My Content.");
    } catch (err) {
      return { ok: false, detail: `its project ${recipe.project} could not be made: ${err instanceof Error ? err.message : String(err)}` };
    }
  }

  const failed: string[] = [];
  let detail: string | undefined;
  for (const project of targets) {
    const filled = fillPlaceholders(recipe, { ...ctx.placeholders, ...(project ? { harness_project_id: project } : {}) });
    const left = unfilled(filled);
    const outcome: ApplyOutcome = left.length
      ? { ok: false, detail: `nothing to fill ${left.join(", ")} with` }
      : await applyHarness(org, filled, project);
    if (!outcome.ok) failed.push(targets.length > 1 ? `${project}: ${outcome.detail}` : outcome.detail);
    else detail ??= outcome.detail;
  }
  if (failed.length === 0)
    return { ok: true, ...(targets.length > 1 ? { detail: `in ${targets.length} attendee projects` } : detail ? { detail } : {}) };
  if (targets.length === 1) return { ok: false, detail: failed[0]! };
  return { ok: false, detail: `${failed.length} of ${targets.length} attendee projects failed: ${failed.slice(0, 3).join("; ")}` };
}

/** Which cloud a recipe needs, or null for Harness. */
export const cloudOf = (r: Recipe): Cloud | null =>
  r.type === "harness"
    ? null
    : r.type === "arm_template"
      ? "azure"
      : r.type === "cloud_control"
        ? "aws"
        : r.type === "gcp_rest"
          ? "gcp"
          : r.cloud;
