/**
 * Contribute's Azure reader, cluster connection and replayer, against a
 * stubbed Resource Manager. Nothing here calls Azure.
 *
 * What matters most: two reads of an untouched resource hash the same, no
 * secret reaches a snapshot, and a recipe is never deployed anywhere but the
 * new workshop's own resource group.
 */

import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { makeResourceGroupName } from "../src/config.js";
import type { RunRow } from "../src/db.js";
import {
  applyAzure,
  apiVersionsOf,
  azureCluster,
  azureItemKey,
  parseKubeconfig,
  readAzure,
  redactSecrets,
  templateScopeRefusal,
} from "../src/contribute/azure.js";
import { SECRET_REDACTED } from "../src/contribute/canonical.js";
import type { Placeholders } from "../src/contribute/types.js";

process.env.AZURE_SUBSCRIPTION_ID = "00000000-0000-0000-0000-000000000001";
process.env.AZURE_TENANT_ID = "00000000-0000-0000-0000-000000000002";
process.env.ARM_CLIENT_ID = "orchestrator-client";
process.env.ARM_CLIENT_SECRET = "orchestrator-secret";
process.env.GOOGLE_WORKSPACE_DOMAIN ??= "example.com";

const SUB = process.env.AZURE_SUBSCRIPTION_ID;
const RUN_ID = "3c6e6a7c-9b9d-4276-b4a5-b4b1866dbb4f";
const RG = makeResourceGroupName("azure-basics", RUN_ID);
const CLUSTER = "k8s-azure-basics-3c6e6a";
const ARM = "https://management.azure.com";
const GROUP_PATH = `/subscriptions/${SUB}/resourceGroups/${RG}`;

const fixture = (name: string) => readFileSync(new URL(`./fixtures/contribute/${name}`, import.meta.url), "utf8");

function makeRun(over: Partial<RunRow> = {}): RunRow {
  return {
    id: RUN_ID,
    slug: "azure-basics",
    name: "Azure Basics",
    mode: "workshop",
    clouds: ["azure"],
    outputs: { azure_resource_group: RG, aks_cluster_name: CLUSTER },
    ...over,
  } as RunRow;
}

type Call = { method: string; url: string; body?: unknown };
type Route = (call: Call) => Response | undefined;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const armError = (status: number, code: string, message: string) => json({ error: { code, message } }, status);

/** Stand in for Entra and Resource Manager. The token endpoint always answers; the rest goes to `route`. */
function stubAzure(route: Route): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/oauth2/v2.0/token")) {
      const scope = new URLSearchParams(String(init?.body)).get("scope");
      return json({ access_token: `token-for-${scope}`, expires_in: 3600 });
    }
    const call: Call = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    return route(call) ?? armError(404, "NotFound", `no stub for ${call.method} ${url}`);
  }) as typeof fetch;
  return calls;
}

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const noLog = async () => {};

describe("azureItemKey", () => {
  test("drops the subscription and group, and lowercases", () => {
    const id = `/subscriptions/${SUB}/resourceGroups/${RG}/providers/Microsoft.Storage/storageAccounts/StContent`;
    assert.equal(azureItemKey(id, SUB, RG), "/providers/microsoft.storage/storageaccounts/stcontent");
  });

  test("matches whatever case Azure writes the prefix in", () => {
    const id = `/SUBSCRIPTIONS/${SUB}/resourcegroups/${RG.toUpperCase()}/providers/Microsoft.Web/sites/app`;
    assert.equal(azureItemKey(id, SUB, RG), "/providers/microsoft.web/sites/app");
  });

  test("two workshops' copies of the same resource have the same key", () => {
    const other = makeResourceGroupName("azure-basics", "9f00aa00-0000-4000-8000-000000000000");
    const path = "/providers/Microsoft.KeyVault/vaults/kv";
    assert.equal(
      azureItemKey(`/subscriptions/${SUB}/resourceGroups/${RG}${path}`, SUB, RG),
      azureItemKey(`/subscriptions/${SUB}/resourceGroups/${other}${path}`, SUB, other),
    );
  });
});

describe("redactSecrets", () => {
  test("removes values under secret-named keys, beside secret-named settings, and secret-shaped strings", () => {
    const out = redactSecrets({
      properties: {
        osProfile: { adminUsername: "azureuser", adminPassword: "Hunter2!" },
        siteConfig: {
          appSettings: [
            { name: "DB_PASSWORD", value: "s3cret" },
            { name: "STORAGE", value: "DefaultEndpointsProtocol=https;AccountName=st;AccountKey=abc123==;EndpointSuffix=core.windows.net" },
            { name: "REGION", value: "eastus" },
          ],
        },
        blobUrl: "https://st.blob.core.windows.net/c/b?sv=2022-11-02&se=2026-12-31&sig=abcdEFGH%3D",
        InstrumentationKey: "1b2c3d4e-0000-0000-0000-000000000000",
        servicePrincipalProfile: { clientId: "msi", secret: "sp-secret" },
      },
    }) as { properties: Record<string, any> };

    const p = out.properties;
    assert.equal(p.osProfile.adminUsername, "azureuser");
    assert.equal(p.osProfile.adminPassword, SECRET_REDACTED);
    assert.equal(p.siteConfig.appSettings[0].value, SECRET_REDACTED);
    assert.equal(p.siteConfig.appSettings[1].value, SECRET_REDACTED);
    assert.equal(p.siteConfig.appSettings[2].value, "eastus");
    assert.equal(p.blobUrl, SECRET_REDACTED);
    assert.equal(p.InstrumentationKey, SECRET_REDACTED);
    assert.equal(p.servicePrincipalProfile.clientId, "msi");
    assert.equal(p.servicePrincipalProfile.secret, SECRET_REDACTED);
  });

  test("keeps flags, references and settings that only mention a secret", () => {
    const body = {
      encryption: { keySource: "Microsoft.Storage" },
      addonProfiles: { azureKeyvaultSecretsProvider: { config: { enableSecretRotation: "false" } } },
      keyVaultSecretId: "https://kv.vault.azure.net/secrets/x",
      enablePasswordAuth: true,
      publicKeys: [{ keyData: "ssh-rsa AAAA" }],
    };
    assert.deepEqual(redactSecrets(body), body);
  });
});

describe("apiVersionsOf", () => {
  test("picks the newest stable version, and a preview only when there is nothing else", () => {
    const m = apiVersionsOf({
      resourceTypes: [
        { resourceType: "storageAccounts", apiVersions: ["2025-01-01-preview", "2024-01-01", "2023-05-01"] },
        { resourceType: "storageAccounts/blobServices", apiVersions: ["2025-01-01-preview"] },
      ],
    });
    assert.equal(m.get("storageaccounts"), "2024-01-01");
    assert.equal(m.get("storageaccounts/blobservices"), "2025-01-01-preview");
  });
});

describe("readAzure", () => {
  const storageId = `${GROUP_PATH}/providers/Microsoft.Storage/storageAccounts/stcontent`;
  const vaultId = `${GROUP_PATH}/providers/Microsoft.KeyVault/vaults/kv-content`;
  const brokenId = `${GROUP_PATH}/providers/Microsoft.Web/sites/broken`;

  /** Resource Manager with three resources, one of them unreadable, and the noise App Insights leaves. */
  function stubGroup(storage: Record<string, unknown>): Call[] {
    return stubAzure(({ method, url }) => {
      if (method !== "GET") return undefined;
      const path = url.slice(ARM.length);
      if (path.startsWith(`${GROUP_PATH}/resources?`)) {
        return json({
          value: [
            { id: storageId, name: "stcontent", type: "Microsoft.Storage/storageAccounts" },
            { id: vaultId, name: "kv-content", type: "Microsoft.KeyVault/vaults" },
            { id: brokenId, name: "broken", type: "Microsoft.Web/sites" },
            {
              id: `${GROUP_PATH}/providers/microsoft.alertsmanagement/smartDetectorAlertRules/Failure Anomalies - ai`,
              name: "Failure Anomalies - ai",
              type: "microsoft.alertsmanagement/smartDetectorAlertRules",
            },
          ],
        });
      }
      if (path.startsWith(`/subscriptions/${SUB}/providers/Microsoft.Storage?`)) {
        return json({ resourceTypes: [{ resourceType: "storageAccounts", apiVersions: ["2025-06-01-preview", "2024-01-01"] }] });
      }
      if (path.startsWith(`/subscriptions/${SUB}/providers/Microsoft.KeyVault?`)) {
        return json({ resourceTypes: [{ resourceType: "vaults", apiVersions: ["2023-07-01"] }] });
      }
      if (path.startsWith(`/subscriptions/${SUB}/providers/Microsoft.Web?`)) {
        return json({ resourceTypes: [{ resourceType: "sites", apiVersions: ["2023-12-01"] }] });
      }
      if (path === `${storageId}?api-version=2024-01-01`) return json(storage);
      if (path === `${vaultId}?api-version=2023-07-01`) {
        return json({
          id: vaultId,
          name: "kv-content",
          type: "Microsoft.KeyVault/vaults",
          properties: { tenantId: "t", sku: { name: "standard" } },
        });
      }
      if (path.startsWith(brokenId)) return armError(403, "AuthorizationFailed", "no access");
      return undefined;
    });
  }

  const storage = (etag: string, at: string, state: string) => ({
    id: storageId,
    name: "stcontent",
    type: "Microsoft.Storage/storageAccounts",
    location: "eastus",
    etag,
    systemData: { createdAt: "2026-12-01T00:00:00Z", lastModifiedAt: at },
    tags: { managed_by: "workshop-orchestrator" },
    properties: {
      provisioningState: state,
      creationTime: "2026-12-01T00:00:00Z",
      keyCreationTime: { key1: at, key2: at },
      primaryEndpoints: { blob: "https://stcontent.blob.core.windows.net/" },
      statusOfPrimary: "available",
      networkAcls: {
        defaultAction: "Allow",
        virtualNetworkRules: [{ id: `${GROUP_PATH}/providers/Microsoft.Network/virtualNetworks/v/subnets/s` }],
      },
    },
  });

  test("reads each resource into an item, skips noise, and makes an unreadable one a gap", async () => {
    const calls = stubGroup(storage('"0x1"', "2026-12-01T00:00:00Z", "Succeeded"));
    const { items, gaps } = await readAzure({ run: makeRun(), log: noLog });

    assert.deepEqual(
      items.map((i) => [i.kind, i.key, i.name, i.group]),
      [
        ["Microsoft.KeyVault/vaults", "/providers/microsoft.keyvault/vaults/kv-content", "kv-content", RG],
        ["Microsoft.Storage/storageAccounts", "/providers/microsoft.storage/storageaccounts/stcontent", "stcontent", RG],
      ],
    );
    assert.equal(gaps.length, 1);
    assert.match(gaps[0].detail, /broken/);
    assert.ok(!calls.some((c) => c.url.includes("Failure Anomalies")), "noise is not read");
    assert.ok(
      calls.some((c) => c.url.endsWith(`${storageId}?api-version=2024-01-01`)),
      "the stable api-version is used",
    );

    const body = items[1].body as Record<string, any>;
    assert.equal(body.etag, undefined);
    assert.equal(body.systemData, undefined);
    assert.equal(body.properties.provisioningState, undefined);
    assert.equal(body.properties.keyCreationTime, undefined);
    assert.equal(body.properties.networkAcls.virtualNetworkRules[0].id.includes(RG), false, "the group's name is a placeholder");
    assert.match(body.id, /^\/subscriptions\/\{\{subscription_id\}\}\/resourceGroups\/\{\{resource_group\}\}\//);
  });

  test("two reads of an untouched resource hash the same, a changed one does not", async () => {
    stubGroup(storage('"0x1"', "2026-12-01T00:00:00Z", "Succeeded"));
    const first = (await readAzure({ run: makeRun(), log: noLog })).items[1];
    stubGroup(storage('"0x9"', "2026-12-02T09:30:00Z", "Updating"));
    const second = (await readAzure({ run: makeRun(), log: noLog })).items[1];
    assert.equal(first.hash, second.hash);

    const changed = storage('"0x9"', "2026-12-02T09:30:00Z", "Succeeded");
    changed.properties.networkAcls.defaultAction = "Deny";
    stubGroup(changed);
    const third = (await readAzure({ run: makeRun(), log: noLog })).items[1];
    assert.notEqual(first.hash, third.hash);
  });

  test("a group that cannot be listed is one gap", async () => {
    stubAzure(() => armError(404, "ResourceGroupNotFound", "gone"));
    const { items, gaps } = await readAzure({ run: makeRun(), log: noLog });
    assert.equal(items.length, 0);
    assert.match(gaps[0].detail, /ResourceGroupNotFound/);
  });

  test("a run without Azure reads nothing, and a challenge is a gap", async () => {
    const calls = stubAzure(() => undefined);
    assert.deepEqual(await readAzure({ run: makeRun({ clouds: ["gcp"] }), log: noLog }), { items: [], gaps: [] });
    assert.equal((await readAzure({ run: makeRun({ mode: "challenge" }), log: noLog })).gaps.length, 1);
    assert.equal(calls.length, 0);
  });
});

describe("parseKubeconfig", () => {
  test("reads AKS's admin kubeconfig: server, CA and client certificate", () => {
    assert.deepEqual(parseKubeconfig(fixture("aks-admin-kubeconfig.yaml")), {
      server: "https://k8s-azure-basics-3c6e6a-dns-abcd1234.hcp.eastus.azmk8s.io:443",
      certificateAuthorityData: "Q0EtREFUQQ==",
      token: "0123456789abcdef",
      clientCertificateData: "Q0xJRU5ULUNFUlQ=",
      clientKeyData: "Q0xJRU5ULUtFWQ==",
      exec: false,
    });
  });

  test("follows current-context through indented lists, quotes and an exec user", () => {
    const parsed = parseKubeconfig(fixture("aks-user-exec-kubeconfig.yaml"));
    assert.equal(parsed.server, "https://k8s-entra.hcp.eastus.azmk8s.io:443");
    assert.equal(parsed.certificateAuthorityData, "RU5UUkEtQ0E=");
    assert.equal(parsed.exec, true);
    assert.equal(parsed.token, undefined);
    assert.equal(parsed.clientCertificateData, undefined);
  });

  test("throws for a kubeconfig with no cluster", () => {
    assert.throws(() => parseKubeconfig("apiVersion: v1\nkind: Config\n"), /no server/);
  });
});

describe("azureCluster", () => {
  const base = `${ARM}${GROUP_PATH}/providers/Microsoft.ContainerService/managedClusters/${CLUSTER}`;
  const kubeconfigs = (name: string) =>
    json({ kubeconfigs: [{ name: "clusterAdmin", value: Buffer.from(fixture(name)).toString("base64") }] });

  test("is null for a run with no cluster", async () => {
    const calls = stubAzure(() => undefined);
    assert.equal(await azureCluster(makeRun({ outputs: { azure_resource_group: RG } })), null);
    assert.equal(await azureCluster(makeRun({ clouds: ["gcp"] })), null);
    assert.equal(calls.length, 0);
  });

  test("uses the admin credential's client certificate", async () => {
    const calls = stubAzure(({ method, url }) =>
      method === "POST" && url.startsWith(`${base}/listClusterAdminCredential?`) ? kubeconfigs("aks-admin-kubeconfig.yaml") : undefined,
    );
    assert.deepEqual(await azureCluster(makeRun()), {
      cloud: "azure",
      server: "https://k8s-azure-basics-3c6e6a-dns-abcd1234.hcp.eastus.azmk8s.io:443",
      certificateAuthorityData: "Q0EtREFUQQ==",
      clientCertificateData: "Q0xJRU5ULUNFUlQ=",
      clientKeyData: "Q0xJRU5ULUtFWQ==",
    });
    assert.equal(calls.length, 1);
  });

  test("with local accounts off, falls back to the user credential and the runner's own token", async () => {
    stubAzure(({ method, url }) => {
      if (method !== "POST") return undefined;
      if (url.startsWith(`${base}/listClusterAdminCredential?`)) {
        return armError(
          400,
          "BadRequest",
          "Getting static credential is not allowed because this cluster is set to disable local accounts.",
        );
      }
      if (url.startsWith(`${base}/listClusterUserCredential?`)) return kubeconfigs("aks-user-exec-kubeconfig.yaml");
      return undefined;
    });
    const connection = await azureCluster(makeRun());
    assert.equal(connection?.server, "https://k8s-entra.hcp.eastus.azmk8s.io:443");
    assert.equal(connection?.token, "token-for-6dae42f8-4368-4678-94ff-3960e28e3630/.default");
  });
});

describe("templateScopeRefusal", () => {
  const target = { subscriptionId: SUB, resourceGroup: RG };
  const schema = "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#";
  const withResources = (resources: unknown[], extra: Record<string, unknown> = {}) => ({
    $schema: schema,
    contentVersion: "1.0.0.0",
    resources,
    ...extra,
  });

  test("allows a template that stays in the group", () => {
    const template = withResources([
      {
        type: "Microsoft.Storage/storageAccounts",
        apiVersion: "2024-01-01",
        name: "st{{suffix}}",
        location: "[resourceGroup().location]",
        sku: { name: "Standard_LRS" },
        kind: "StorageV2",
      },
      {
        type: "Microsoft.Authorization/roleAssignments",
        apiVersion: "2022-04-01",
        name: "[guid(resourceGroup().id, 'reader')]",
        properties: {
          roleDefinitionId: "[subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'acdd72a7-3385-48ef-bd42-f606fba81ae7')]",
          principalId: "[reference(resourceId('Microsoft.ManagedIdentity/userAssignedIdentities', 'id')).principalId]",
          scope: `/subscriptions/${SUB}/resourceGroups/${RG}`,
        },
      },
      {
        type: "Microsoft.Resources/deployments",
        apiVersion: "2024-03-01",
        name: "nested",
        resourceGroup: "[resourceGroup().name]",
        properties: { mode: "Incremental", template: withResources([]) },
      },
    ]);
    assert.equal(templateScopeRefusal(template, target), null);
  });

  test("refuses a nested deployment into another group or subscription", () => {
    const nested = (field: string, value: string) =>
      withResources([{ type: "Microsoft.Resources/deployments", apiVersion: "2024-03-01", name: "n", [field]: value, properties: {} }]);
    assert.match(templateScopeRefusal(nested("resourceGroup", "harness-shared-dns"), target) ?? "", /resourceGroup "harness-shared-dns"/);
    assert.match(templateScopeRefusal(nested("subscriptionId", "11111111-0000-0000-0000-000000000000"), target) ?? "", /subscriptionId/);
  });

  test("refuses a literal id in another group or subscription", () => {
    const vnetIn = (path: string) =>
      withResources([
        { type: "Microsoft.Network/networkInterfaces", apiVersion: "2024-01-01", name: "nic", properties: { subnet: { id: path } } },
      ]);
    assert.match(
      templateScopeRefusal(
        vnetIn(`/subscriptions/${SUB}/resourceGroups/ws-other-9f00aa/providers/Microsoft.Network/virtualNetworks/v`),
        target,
      ) ?? "",
      /resource group ws-other-9f00aa/,
    );
    assert.match(
      templateScopeRefusal(vnetIn(`/subscriptions/22222222-0000-0000-0000-000000000000/resourceGroups/${RG}/providers/x/y/z`), target) ??
        "",
      /subscription 22222222/,
    );
  });

  test("refuses ARM functions given another scope", () => {
    const withName = (name: string) => withResources([{ type: "Microsoft.Storage/storageAccounts", apiVersion: "2024-01-01", name }]);
    assert.match(templateScopeRefusal(withName("[resourceGroup('other').location]"), target) ?? "", /resourceGroup\(\) with a scope/);
    assert.match(
      templateScopeRefusal(withName("[resourceId('other-rg', 'Microsoft.Network/virtualNetworks', 'v')]"), target) ?? "",
      /resourceId/,
    );
  });

  test("refuses a subscription-scoped template and creating a resource group", () => {
    assert.match(
      templateScopeRefusal(
        { $schema: "https://schema.management.azure.com/schemas/2018-05-01/subscriptionDeploymentTemplate.json#", resources: [] },
        target,
      ) ?? "",
      /schema/,
    );
    assert.match(
      templateScopeRefusal(withResources([{ type: "Microsoft.Resources/resourceGroups", apiVersion: "2021-04-01", name: "x" }]), target) ??
        "",
      /creates a resource group/,
    );
  });
});

describe("applyAzure", () => {
  const placeholders: Placeholders = {
    org_id: "azure_basics",
    workshop_slug: "azure-basics",
    suffix: "3c6e6a",
    subscription_id: SUB,
    resource_group: RG,
    azure_location: "eastus",
  };
  const ctx = { run: makeRun(), placeholders, log: noLog };
  const recipe = {
    type: "arm_template" as const,
    template: {
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      parameters: { location: { type: "string" } },
      resources: [
        {
          type: "Microsoft.Storage/storageAccounts",
          apiVersion: "2024-01-01",
          name: "st{{suffix}}",
          location: "[parameters('location')]",
          sku: { name: "Standard_LRS" },
          kind: "StorageV2",
          tags: { group: "{{resource_group}}" },
        },
      ],
    },
    parameters: { location: "{{azure_location}}" },
  };
  const fast = { pollMs: 0, timeoutMs: 60_000 };
  const deploymentsPrefix = `${ARM}${GROUP_PATH}/providers/Microsoft.Resources/deployments/contribute-`;
  const deployment = (state: string, error?: unknown) => json({ properties: { provisioningState: state, ...(error ? { error } : {}) } });

  test("fills the placeholders, deploys incrementally into the run's group, and waits for success", async () => {
    let gets = 0;
    const calls = stubAzure(({ method, url }) => {
      if (!url.startsWith(deploymentsPrefix)) return undefined;
      if (method === "PUT") return deployment("Accepted", undefined);
      if (method === "GET") return deployment(++gets < 2 ? "Running" : "Succeeded");
      return undefined;
    });
    const outcome = await applyAzure(ctx, recipe, fast);
    assert.equal(outcome.ok, true, outcome.detail);

    const put = calls.find((c) => c.method === "PUT")!;
    const body = put.body as { properties: { mode: string; template: any; parameters: any } };
    assert.equal(body.properties.mode, "Incremental");
    assert.equal(body.properties.template.resources[0].name, "st3c6e6a");
    assert.equal(body.properties.template.resources[0].tags.group, RG);
    assert.deepEqual(body.properties.parameters, { location: { value: "eastus" } });
    assert.equal(gets, 2);

    // The same recipe into the same workshop is the same deployment.
    const again = stubAzure(({ method, url }) =>
      url.startsWith(deploymentsPrefix) && method === "PUT" ? deployment("Succeeded") : undefined,
    );
    assert.equal((await applyAzure(ctx, recipe, fast)).ok, true);
    assert.equal(again[0].url, put.url);
  });

  test("a deployment of the same name still running is waited on, not an error", async () => {
    stubAzure(({ method, url }) => {
      if (!url.startsWith(deploymentsPrefix)) return undefined;
      if (method === "PUT") return armError(409, "DeploymentActive", "The deployment is currently active.");
      return deployment("Succeeded");
    });
    assert.equal((await applyAzure(ctx, recipe, fast)).ok, true);
  });

  test("a deployment that failed only because its resources already exist counts as done", async () => {
    stubAzure(({ method, url }) => {
      if (!url.startsWith(deploymentsPrefix)) return undefined;
      return method === "PUT"
        ? deployment("Running")
        : deployment("Failed", {
            code: "DeploymentFailed",
            message: "At least one resource deployment operation failed.",
            details: [{ code: "RoleAssignmentExists", message: "The role assignment already exists." }],
          });
    });
    const outcome = await applyAzure(ctx, recipe, fast);
    assert.equal(outcome.ok, true);
    assert.match(outcome.detail ?? "", /RoleAssignmentExists/);
  });

  test("a failed deployment returns what Azure said", async () => {
    stubAzure(({ method, url }) => {
      if (!url.startsWith(deploymentsPrefix)) return undefined;
      return method === "PUT"
        ? deployment("Running")
        : deployment("Failed", {
            code: "DeploymentFailed",
            message: "At least one resource deployment operation failed.",
            details: [{ code: "StorageAccountAlreadyTaken", message: "The storage account named st3c6e6a is already taken." }],
          });
    });
    const outcome = await applyAzure(ctx, recipe, fast);
    assert.equal(outcome.ok, false);
    assert.match(outcome.detail, /StorageAccountAlreadyTaken: The storage account named st3c6e6a is already taken/);
  });

  test("a template Azure rejects outright returns its error", async () => {
    stubAzure(({ method, url }) =>
      url.startsWith(deploymentsPrefix) && method === "PUT"
        ? armError(400, "InvalidTemplate", "Deployment template validation failed.")
        : undefined,
    );
    const outcome = await applyAzure(ctx, recipe, fast);
    assert.equal(outcome.ok, false);
    assert.match(outcome.detail, /InvalidTemplate: Deployment template validation failed/);
  });

  test("never deploys a template that reaches outside the run's group", async () => {
    const calls = stubAzure(() => undefined);
    const outside = {
      ...recipe,
      template: {
        ...recipe.template,
        resources: [
          {
            type: "Microsoft.Resources/deployments",
            apiVersion: "2024-03-01",
            name: "n",
            resourceGroup: "harness-shared-dns",
            properties: {},
          },
        ],
      },
    };
    const outcome = await applyAzure(ctx, outside, fast);
    assert.equal(outcome.ok, false);
    assert.match(outcome.detail, /Refused to deploy outside/);
    assert.equal(calls.length, 0);
  });

  test("refuses placeholders naming another group, and placeholders the workshop has no value for", async () => {
    const calls = stubAzure(() => undefined);
    const wrong = await applyAzure({ ...ctx, placeholders: { ...placeholders, resource_group: "ws-other-9f00aa" } }, recipe, fast);
    assert.equal(wrong.ok, false);
    const missing = await applyAzure({ ...ctx, placeholders: { ...placeholders, azure_location: undefined } }, recipe, fast);
    assert.equal(missing.ok, false);
    assert.match(missing.detail, /\{\{azure_location\}\}/);
    assert.equal(calls.length, 0);
  });

  test("gives up after the time allowed", async () => {
    stubAzure(({ url }) => (url.startsWith(deploymentsPrefix) ? deployment("Running") : undefined));
    const outcome = await applyAzure(ctx, recipe, { pollMs: 1, timeoutMs: 5 });
    assert.equal(outcome.ok, false);
    assert.match(outcome.detail, /had not finished/);
  });
});
