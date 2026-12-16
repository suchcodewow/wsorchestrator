/**
 * The rules that decide which Azure resource groups the reaper may delete.
 *
 * An Azure teardown deletes the run's resource groups with one call each, and
 * QA and production share the one subscription, so `groupDeleteRefusal` is all
 * that stands between a wrong name and another environment's workshop. The
 * second half checks that a group, user or app already gone counts as deleted,
 * which is what lets a teardown that died part way be run again.
 */

import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";

import { makeChallengeResourceGroup, makeResourceGroupName } from "../src/config.js";
import {
  applicationDeleteRefusal,
  deleteResourceGroup,
  getResourceGroup,
  groupDeleteRefusal,
  isDeleting,
  isRunGroupName,
  type AzureGroup,
} from "../src/azure-groups.js";
import { deleteApplication, deleteEntraUser } from "../src/graph.js";
import { azureStateObjects } from "../src/gcp-projects.js";

process.env.AZURE_SUBSCRIPTION_ID = "00000000-0000-0000-0000-000000000001";
process.env.AZURE_TENANT_ID = "00000000-0000-0000-0000-000000000002";
process.env.ARM_CLIENT_ID = "orchestrator-client";
process.env.ARM_CLIENT_SECRET = "orchestrator-secret";
process.env.GOOGLE_WORKSPACE_DOMAIN ??= "example.com";

const SUB = process.env.AZURE_SUBSCRIPTION_ID;
const RUN = "3c6e6a7c-9b9d-4276-b4a5-b4b1866dbb4f";
/** Another run in the same subscription, as a QA run beside a production one would be. */
const OTHER_RUN = "3c6e6a7c-1111-4276-b4a5-b4b1866dbb4f";

const tags = { managed_by: "workshop-orchestrator", run_id: "3c6e6a7c9b9d" };

const workshopGroup: AzureGroup = {
  name: makeResourceGroupName("azure-basics", RUN),
  provisioningState: "Succeeded",
  managedBy: "",
  tags,
};

const challengeName = makeChallengeResourceGroup("azure-challenge", RUN, "ana@example.com");
const challengeGroup: AzureGroup = { ...workshopGroup, name: challengeName };

const workshopGuard = { runId: RUN, mode: "workshop" as const, known: [workshopGroup.name] };
const challengeGuard = { runId: RUN, mode: "challenge" as const, known: [challengeName] };

describe("isRunGroupName", () => {
  test("matches the names config.ts gives this run's groups", () => {
    assert.equal(workshopGroup.name, "ws-azure-basics-3c6e6a");
    assert.equal(isRunGroupName(workshopGroup.name, RUN, "workshop"), true);
    assert.equal(isRunGroupName(challengeName, RUN, "challenge"), true);
  });

  test("still matches after the slug changed, since the run's id is what counts", () => {
    assert.equal(isRunGroupName("ws-renamed-workshop-3c6e6a", RUN, "workshop"), true);
  });

  test("refuses another run's short id, and the other mode's prefix", () => {
    assert.equal(isRunGroupName("ws-azure-basics-9f00aa", RUN, "workshop"), false);
    assert.equal(isRunGroupName(challengeName, RUN, "workshop"), false);
    assert.equal(isRunGroupName(workshopGroup.name, RUN, "challenge"), false);
  });

  test("refuses AKS's node resource group", () => {
    assert.equal(isRunGroupName(`MC_${workshopGroup.name}_k8s-azure-basics-3c6e6a_eastus`, RUN, "workshop"), false);
  });
});

describe("groupDeleteRefusal", () => {
  test("allows the run's own workshop group", () => {
    assert.equal(groupDeleteRefusal(workshopGroup, workshopGuard), null);
  });

  test("allows a challenge competitor's group, including one found only by tag", () => {
    assert.equal(groupDeleteRefusal(challengeGroup, challengeGuard), null);
    const lostFromRoster = { ...challengeGroup, name: makeChallengeResourceGroup("azure-challenge", RUN, "ben@example.com") };
    assert.equal(groupDeleteRefusal(lostFromRoster, challengeGuard), null);
  });

  test("allows a group already being deleted", () => {
    assert.equal(groupDeleteRefusal({ ...workshopGroup, provisioningState: "Deleting" }, workshopGuard), null);
  });

  test("refuses another run's group, even one with the same name", () => {
    // Same short id in the name (the first six hex characters), different run.
    const theirs = { ...workshopGroup, tags: { ...tags, run_id: "3c6e6a7c1111" } };
    assert.match(groupDeleteRefusal(theirs, { ...workshopGuard, runId: RUN }) ?? "", /run_id=3c6e6a7c1111, not this run's 3c6e6a7c9b9d/);
    assert.match(groupDeleteRefusal(workshopGroup, { ...workshopGuard, runId: OTHER_RUN }) ?? "", /not this run's/);
  });

  test("refuses a group with no run_id tag", () => {
    const untagged = { ...workshopGroup, tags: { managed_by: "workshop-orchestrator" } };
    assert.match(groupDeleteRefusal(untagged, workshopGuard) ?? "", /run_id=\(none\)/);
  });

  test("refuses a group not tagged as the runner's", () => {
    const foreign = { ...workshopGroup, tags: { run_id: "3c6e6a7c9b9d" } };
    assert.match(groupDeleteRefusal(foreign, workshopGuard) ?? "", /managed_by/);
  });

  test("refuses a correctly tagged group whose name is not the run's", () => {
    const named = { ...workshopGroup, name: "harness-shared-dns" };
    assert.match(groupDeleteRefusal(named, workshopGuard) ?? "", /not named like/);
  });

  test("refuses a group another resource manages", () => {
    const nodeGroup = {
      ...workshopGroup,
      managedBy: `/subscriptions/${SUB}/resourcegroups/${workshopGroup.name}/providers/Microsoft.ContainerService/managedClusters/k8s`,
    };
    assert.match(groupDeleteRefusal(nodeGroup, workshopGuard) ?? "", /managed by/);
  });
});

describe("isDeleting", () => {
  test("is true only once a delete is under way", () => {
    assert.equal(isDeleting(workshopGroup), false);
    assert.equal(isDeleting({ ...workshopGroup, provisioningState: "Deleting" }), true);
  });
});

describe("applicationDeleteRefusal", () => {
  const app = {
    displayName: "ws-azure-basics-3c6e6a",
    description: "Workshop Orchestrator: credentials for the event's Harness Azure connector.",
  };

  test("allows the run's own registration", () => {
    assert.equal(applicationDeleteRefusal(app, "ws-azure-basics-3c6e6a"), null);
  });

  test("refuses one with another name or a description the module never gives", () => {
    assert.match(applicationDeleteRefusal(app, "ws-azure-basics-9f00aa") ?? "", /not this run's/);
    assert.match(applicationDeleteRefusal({ ...app, description: "Team deploy bot" }, app.displayName) ?? "", /description/);
  });
});

describe("azureStateObjects", () => {
  const base = "runs/3c6e6a7c-9b9d-4276-b4a5-b4b1866dbb4f";
  const names = [
    `${base}/default.tfstate`,
    `${base}/cluster/default.tfstate`,
    `${base}/azure/default.tfstate`,
    `${base}/azure/cluster/default.tfstate`,
    `${base}/aws/default.tfstate`,
    `${base}/delegate/azure/default.tfstate`,
    `${base}/delegate-runner/azure/default.tfstate`,
    `${base}/delegate/gcp/default.tfstate`,
    `${base}/scenarios/azure-connectivity-egress/default.tfstate`,
    `${base}/scenarios/gcp-connectivity-egress/default.tfstate`,
    `runs/another-run/azure/default.tfstate`,
  ];

  test("selects the base root, cluster, delegates and Azure scenarios, and nothing else", () => {
    assert.deepEqual(azureStateObjects(base, names), [
      `${base}/azure/default.tfstate`,
      `${base}/azure/cluster/default.tfstate`,
      `${base}/delegate/azure/default.tfstate`,
      `${base}/delegate-runner/azure/default.tfstate`,
      `${base}/scenarios/azure-connectivity-egress/default.tfstate`,
    ]);
  });
});

/**
 * Stand in for Entra and Resource Manager: the token endpoint answers, a
 * filtered list finds nothing, and every other call gets `status`. Returns the calls made, method and URL.
 */
function stubAzure(status: number): string[] {
  const calls: string[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("/oauth2/v2.0/token")) {
      return new Response(JSON.stringify({ access_token: "token", expires_in: 3600 }), { status: 200 });
    }
    calls.push(`${init?.method ?? "GET"} ${url}`);
    // A filtered list answers 200 whether or not anything matches.
    if (url.includes("$filter=")) return new Response(JSON.stringify({ value: [] }), { status: 200 });
    if (status === 202 || status === 204) return new Response(null, { status });
    return new Response(JSON.stringify({ error: { code: "NotFound", message: "not found" } }), { status });
  }) as typeof fetch;
  return calls;
}

describe("already gone counts as deleted", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  test("a resource group that does not exist is null, not an error", async () => {
    stubAzure(404);
    assert.equal(await getResourceGroup(SUB, workshopGroup.name), null);
  });

  test("deleting a group that is already gone answers gone", async () => {
    const calls = stubAzure(404);
    assert.equal(await deleteResourceGroup(SUB, workshopGroup.name), "gone");
    assert.deepEqual(calls, [
      `DELETE https://management.azure.com/subscriptions/${SUB}/resourcegroups/${workshopGroup.name}?api-version=2021-04-01`,
    ]);
  });

  test("a delete Azure runs in the background is accepted, and not waited on", async () => {
    const calls = stubAzure(202);
    assert.equal(await deleteResourceGroup(SUB, workshopGroup.name), "accepted");
    assert.equal(calls.length, 1);
  });

  test("an Entra user already deleted is reported, not thrown", async () => {
    stubAzure(404);
    assert.equal(await deleteEntraUser("ana@example.com"), false);
  });

  test("an app registration already deleted is done", async () => {
    const calls = stubAzure(404);
    await deleteApplication({ id: "app-object", appId: "app-client", displayName: "ws-azure-basics-3c6e6a", description: "" });
    assert.deepEqual(
      calls.map((c) => c.split("?")[0]),
      ["GET https://graph.microsoft.com/v1.0/servicePrincipals", "DELETE https://graph.microsoft.com/v1.0/applications/app-object"],
    );
  });
});
