/**
 * Contribute's GCP reader and replayer, against a stand-in for Google.
 *
 * The fixtures are Cloud Asset ListAssets pages in the shape the API returns
 * them, for a workshop project `ws-demo-3c6e-f909b8` numbered 123456789012.
 * No call leaves the process: `fetch` is replaced, and so is the token
 * google-auth-library would fetch.
 */

import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GoogleAuth } from "google-auth-library";

import type { RunRow } from "../src/db.js";
import { SECRET_REDACTED } from "../src/contribute/canonical.js";
import { applyGcp, gcpCluster, readGcp } from "../src/contribute/gcp.js";
import type { ApplyContext, Recipe, SnapshotItem } from "../src/contribute/types.js";

const PROJECT = "ws-demo-3c6e-f909b8";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/contribute/${name}`, import.meta.url), "utf8"));

const run = (over: Partial<RunRow> = {}): RunRow =>
  ({
    id: "3c6e6a7c-9b9d-4276-b4a5-b4b1866dbb4f",
    mode: "workshop",
    slug: "demo",
    clouds: ["gcp"],
    gcp_project_id: PROJECT,
    outputs: { gke_cluster_name: "k8s-demo-f909b8", gke_cluster_location: "us-west1-a" },
    ...over,
  }) as RunRow;

type Call = { method: string; url: string; headers: Record<string, string>; body?: unknown };

/** Answer each call with the first route whose test matches; record every call. */
function stubGoogle(routes: { match: (c: Call) => boolean; reply: (c: Call) => { status: number; body?: unknown } }[]): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const call: Call = {
      method: init?.method ?? "GET",
      url: String(input),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const route = routes.find((r) => r.match(call));
    if (!route) return new Response(JSON.stringify({ error: { code: 404, message: `no stub for ${call.url}` } }), { status: 404 });
    const { status, body } = route.reply(call);
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  }) as typeof fetch;
  return calls;
}

const realFetch = globalThis.fetch;
const realToken = GoogleAuth.prototype.getAccessToken;
beforeEach(() => {
  GoogleAuth.prototype.getAccessToken = (async () => "test-token") as never;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  GoogleAuth.prototype.getAccessToken = realToken;
});

const logs: string[] = [];
const log = async (m: string) => {
  logs.push(m);
};

/** Two pages, served by page token. */
function stubAssets(page1 = fixture("gcp-assets-page1.json"), page2 = fixture("gcp-assets-page2.json")): Call[] {
  return stubGoogle([
    {
      match: (c) => c.url.startsWith(`https://cloudasset.googleapis.com/v1/projects/${PROJECT}/assets?`),
      reply: (c) => ({ status: 200, body: new URL(c.url).searchParams.get("pageToken") === "page-2" ? page2 : page1 }),
    },
  ]);
}

const byKind = (items: SnapshotItem[], kind: string) => items.filter((i) => i.kind === kind);

describe("readGcp", () => {
  test("reads every page, billing the listing to the workshop's project", async () => {
    const calls = stubAssets();
    const { items, gaps } = await readGcp({ run: run(), log });
    assert.deepEqual(gaps, []);
    assert.equal(calls.length, 2);
    const [first, second] = calls.map((c) => new URL(c.url));
    assert.equal(first.searchParams.get("contentType"), "RESOURCE");
    assert.equal(first.searchParams.get("pageToken"), null);
    assert.equal(second.searchParams.get("pageToken"), "page-2");
    assert.equal(calls[0].headers["x-goog-user-project"], PROJECT);
    assert.equal(calls[0].headers.authorization, "Bearer test-token");
    assert.deepEqual(items.map((i) => i.kind).sort(), [
      "compute.googleapis.com/Instance",
      "iam.googleapis.com/ServiceAccount",
      "pubsub.googleapis.com/Topic",
      "run.googleapis.com/Service",
      "storage.googleapis.com/Bucket",
    ]);
  });

  test("keys leave out the project, so they read the same in every workshop", async () => {
    stubAssets();
    const { items } = await readGcp({ run: run(), log });
    const keys = items.map((i) => i.key).sort();
    assert.deepEqual(keys, [
      "compute.googleapis.com/zones/us-west1-a/instances/lab-vm",
      "iam.googleapis.com/serviceAccounts/104222333444555666888",
      "pubsub.googleapis.com/topics/orders",
      "run.googleapis.com/locations/us-west1/services/checkout",
      "storage.googleapis.com/{{project_id}}-labs",
    ]);
    for (const item of items) assert.ok(!JSON.stringify(item.body).includes(PROJECT), `${item.key} still names the project`);
    const vm = byKind(items, "compute.googleapis.com/Instance")[0];
    assert.equal(vm.name, "lab-vm");
    assert.equal(vm.group, "us-west1-a");
    const body = vm.body as { serviceAccounts: { email: string }[]; machineType: string };
    assert.equal(body.serviceAccounts[0].email, "{{project_number}}-compute@developer.gserviceaccount.com");
    assert.match(body.machineType, /projects\/\{\{project_id\}\}\/zones/);
    assert.equal(byKind(items, "iam.googleapis.com/ServiceAccount")[0].name, "Uploader");
  });

  test("leaves out API enablements, keys, project metadata, Kubernetes objects and GKE's own nodes and volumes", async () => {
    logs.length = 0;
    stubAssets();
    const { items } = await readGcp({ run: run(), log });
    assert.ok(!items.some((i) => i.kind === "serviceusage.googleapis.com/Service"));
    assert.ok(!items.some((i) => i.kind === "iam.googleapis.com/ServiceAccountKey"));
    assert.ok(!items.some((i) => i.kind === "compute.googleapis.com/Project"));
    assert.ok(!items.some((i) => i.kind.includes("k8s.io")));
    assert.ok(!items.some((i) => i.name.startsWith("gke-") || i.name.startsWith("pvc-")));
    assert.match(logs.at(-1) ?? "", /read 5 resource\(s\)/);
    assert.match(logs.at(-1) ?? "", /2 GKE-managed/);
  });

  test("never keeps a secret value", async () => {
    stubAssets();
    const { items } = await readGcp({ run: run(), log });
    const all = JSON.stringify(items);
    for (const secret of ["hunter2", "sk_test_abc", "BEGIN PRIVATE KEY"]) assert.ok(!all.includes(secret), `${secret} was kept`);

    const vm = byKind(items, "compute.googleapis.com/Instance")[0].body as { metadata: { items: { key: string; value: string }[] } };
    assert.deepEqual(vm.metadata.items, [
      { key: "startup-script", value: "#!/bin/bash\necho hello" },
      { key: "db-password", value: SECRET_REDACTED },
    ]);
    const svc = byKind(items, "run.googleapis.com/Service")[0].body as {
      spec: { template: { spec: { containers: { env: { name: string; value?: string; valueFrom?: unknown }[] }[] } } };
    };
    const env = svc.spec.template.spec.containers[0].env;
    assert.equal(env.find((e) => e.name === "LOG_LEVEL")?.value, "debug");
    assert.equal(env.find((e) => e.name === "STRIPE_API_KEY")?.value, SECRET_REDACTED);
    // A reference to where a secret is kept is configuration, and stays.
    assert.deepEqual(env.find((e) => e.name === "DB_PASS")?.valueFrom, {
      secretKeyRef: { name: "projects/{{project_id}}/secrets/db", key: "latest" },
    });
    const sa = byKind(items, "iam.googleapis.com/ServiceAccount")[0].body as { privateKeyData: string };
    assert.equal(sa.privateKeyData, SECRET_REDACTED);
  });

  test("strips what changes on its own, so an untouched resource hashes the same", async () => {
    stubAssets();
    const before = await readGcp({ run: run(), log });

    const page1 = fixture("gcp-assets-page1.json");
    const bucket = page1.assets[0].resource.data;
    Object.assign(bucket, { etag: "CAQ=", metageneration: "4", updated: "2026-12-16T11:00:00.000Z" });
    const vm = page1.assets[1].resource.data;
    Object.assign(vm, { id: "9999", fingerprint: "new=", labelFingerprint: "new=", lastStartTimestamp: "later", status: "TERMINATED" });
    vm.metadata.fingerprint = "other=";
    const page2 = fixture("gcp-assets-page2.json");
    page2.assets[2].resource.data.metadata.resourceVersion = "AAX9";
    stubAssets(page1, page2);
    const after = await readGcp({ run: run(), log });

    const hashes = (items: SnapshotItem[]) => Object.fromEntries(items.map((i) => [i.key, i.hash]));
    assert.deepEqual(hashes(after.items), hashes(before.items));

    const body = byKind(before.items, "compute.googleapis.com/Instance")[0].body as Record<string, unknown>;
    for (const k of [
      "id",
      "fingerprint",
      "labelFingerprint",
      "lastStartTimestamp",
      "creationTimestamp",
      "cpuPlatform",
      "selfLink",
      "status",
    ]) {
      assert.ok(!(k in body), `${k} was kept`);
    }
  });

  test("a real change hashes differently", async () => {
    stubAssets();
    const before = await readGcp({ run: run(), log });
    const page2 = fixture("gcp-assets-page2.json");
    page2.assets[0].resource.data.messageRetentionDuration = "1200s";
    stubAssets(undefined, page2);
    const after = await readGcp({ run: run(), log });
    const topic = (items: SnapshotItem[]) => items.find((i) => i.key === "pubsub.googleapis.com/topics/orders")!.hash;
    assert.notEqual(topic(after.items), topic(before.items));
  });

  test("an unreadable page is a gap, and what was read before it is kept", async () => {
    let n = 0;
    stubGoogle([
      {
        match: (c) => c.url.includes("cloudasset.googleapis.com"),
        reply: () =>
          n++ === 0
            ? { status: 200, body: fixture("gcp-assets-page1.json") }
            : { status: 403, body: { error: { code: 403, status: "PERMISSION_DENIED", message: "Cloud Asset API has not been used" } } },
      },
    ]);
    const { items, gaps } = await readGcp({ run: run(), log });
    assert.equal(items.length, 2);
    assert.equal(gaps.length, 1);
    assert.match(gaps[0].detail, /HTTP 403 PERMISSION_DENIED: Cloud Asset API has not been used/);
  });

  test("an asset with no configuration is a gap, not a throw", async () => {
    stubAssets({ assets: [{ name: "//pubsub.googleapis.com/projects/x/topics/t", assetType: "pubsub.googleapis.com/Topic" }] }, {});
    const { items, gaps } = await readGcp({ run: run(), log });
    assert.equal(items.length, 0);
    assert.equal(gaps.length, 1);
  });

  test("a run with no GCP project reads nothing; one that should have had one says so", async () => {
    const calls = stubAssets();
    assert.deepEqual(await readGcp({ run: run({ gcp_project_id: null, outputs: {}, clouds: ["azure"] }), log }), { items: [], gaps: [] });
    const missing = await readGcp({ run: run({ gcp_project_id: null, outputs: {} }), log });
    assert.equal(missing.gaps.length, 1);
    assert.equal(calls.length, 0);
  });
});

describe("gcpCluster", () => {
  test("reaches the cluster through its endpoint, CA and the runner's token", async () => {
    const calls = stubGoogle([
      {
        match: (c) => c.url === `https://container.googleapis.com/v1/projects/${PROJECT}/locations/us-west1-a/clusters/k8s-demo-f909b8`,
        reply: () => ({ status: 200, body: { endpoint: "34.82.1.2", masterAuth: { clusterCaCertificate: "LS0tLS1CRUdJTg==" } } }),
      },
    ]);
    assert.deepEqual(await gcpCluster(run()), {
      cloud: "gcp",
      server: "https://34.82.1.2",
      certificateAuthorityData: "LS0tLS1CRUdJTg==",
      token: "test-token",
    });
    assert.equal(calls.length, 1);
  });

  test("is null without a cluster, or when the cluster is gone", async () => {
    const calls = stubGoogle([]);
    assert.equal(await gcpCluster(run({ outputs: {} })), null);
    assert.equal(calls.length, 0);
    assert.equal(await gcpCluster(run()), null);
  });
});

describe("applyGcp", () => {
  const ctx = (): ApplyContext => ({
    run: run({ gcp_project_id: "ws-next-77aa-112233" }),
    placeholders: { org_id: "org", workshop_slug: "next", suffix: "112233", project_id: "ws-next-77aa-112233", gcp_region: "us-west1" },
    log,
  });
  const recipe = (steps: Extract<Recipe, { type: "gcp_rest" }>["steps"]): Extract<Recipe, { type: "gcp_rest" }> => ({
    type: "gcp_rest",
    steps,
  });

  test("fills placeholders in URLs and bodies and runs the steps in order", async () => {
    const calls = stubGoogle([{ match: () => true, reply: () => ({ status: 200, body: {} }) }]);
    const outcome = await applyGcp(
      ctx(),
      recipe([
        {
          method: "PUT",
          url: "https://pubsub.googleapis.com/v1/projects/{{project_id}}/topics/orders",
          body: { labels: { w: "{{workshop_slug}}" } },
        },
        {
          method: "POST",
          url: "https://storage.googleapis.com/storage/v1/b?project={{project_id}}",
          body: { name: "{{project_id}}-labs" },
        },
      ]),
    );
    assert.equal(outcome.ok, true);
    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.url}`),
      [
        "PUT https://pubsub.googleapis.com/v1/projects/ws-next-77aa-112233/topics/orders",
        "POST https://storage.googleapis.com/storage/v1/b?project=ws-next-77aa-112233",
      ],
    );
    assert.deepEqual(calls[0].body, { labels: { w: "next" } });
    assert.deepEqual(calls[1].body, { name: "ws-next-77aa-112233-labs" });
  });

  test("refuses a step that targets another project, and calls nothing", async () => {
    for (const url of [
      "https://pubsub.googleapis.com/v1/projects/ws-demo-3c6e-f909b8/topics/orders",
      "https://pubsub.googleapis.com/v1/projects/{{project_id}}/topics/x?parent=projects/someone-else",
      "https://storage.googleapis.com/storage/v1/b?project=someone-else",
      "https://pubsub.googleapis.com/v1/projects%2Fsomeone-else%2Ftopics%2Forders",
      "https://storage.googleapis.com/storage/v1/b/some-bucket/o",
      "https://evil.example.com/v1/projects/{{project_id}}/topics/x",
      "http://pubsub.googleapis.com/v1/projects/{{project_id}}/topics/x",
    ]) {
      const calls = stubGoogle([{ match: () => true, reply: () => ({ status: 200, body: {} }) }]);
      const outcome = await applyGcp(
        ctx(),
        recipe([
          { method: "PUT", url: "https://pubsub.googleapis.com/v1/projects/{{project_id}}/topics/fine" },
          { method: "POST", url },
        ]),
      );
      assert.equal(outcome.ok, false, url);
      assert.match(outcome.detail ?? "", /step 2 of 2 refused/, url);
      assert.equal(calls.length, 1, `${url} was called`);
    }
  });

  test("refuses everything when the workshop has no project", async () => {
    const calls = stubGoogle([]);
    const c = ctx();
    delete c.placeholders.project_id;
    const outcome = await applyGcp(c, recipe([{ method: "POST", url: "https://pubsub.googleapis.com/v1/projects/{{project_id}}/topics" }]));
    assert.equal(outcome.ok, false);
    assert.equal(calls.length, 0);
  });

  test("a placeholder the workshop lacks fails before any call", async () => {
    const calls = stubGoogle([]);
    const outcome = await applyGcp(
      ctx(),
      recipe([
        { method: "PUT", url: "https://pubsub.googleapis.com/v1/projects/{{project_id}}/topics/t", body: { kms: "{{cluster_name}}" } },
      ]),
    );
    assert.equal(outcome.ok, false);
    assert.match(outcome.detail ?? "", /\{\{cluster_name\}\}/);
    assert.equal(calls.length, 0);
  });

  test("409 counts as already done by default; other statuses only when the step says so", async () => {
    stubGoogle([
      { match: (c) => c.url.endsWith("/topics/a"), reply: () => ({ status: 409, body: { error: { code: 409, message: "exists" } } }) },
      { match: (c) => c.url.endsWith("/topics/b"), reply: () => ({ status: 400, body: { error: { code: 400, message: "dup" } } }) },
    ]);
    const base = "https://pubsub.googleapis.com/v1/projects/{{project_id}}/topics";
    assert.equal((await applyGcp(ctx(), recipe([{ method: "PUT", url: `${base}/a` }]))).ok, true);
    assert.equal((await applyGcp(ctx(), recipe([{ method: "PUT", url: `${base}/b`, alreadyDone: [400] }]))).ok, true);
    assert.equal((await applyGcp(ctx(), recipe([{ method: "PUT", url: `${base}/a`, alreadyDone: [] }]))).ok, false);
  });

  test("returns Google's error and stops at the failing step", async () => {
    const calls = stubGoogle([
      {
        match: () => true,
        reply: () => ({ status: 403, body: { error: { code: 403, status: "PERMISSION_DENIED", message: "Pub/Sub API is disabled" } } }),
      },
    ]);
    const base = "https://pubsub.googleapis.com/v1/projects/{{project_id}}/topics";
    const outcome = await applyGcp(
      ctx(),
      recipe([
        { method: "PUT", url: `${base}/a` },
        { method: "PUT", url: `${base}/b` },
      ]),
    );
    assert.deepEqual(outcome, { ok: false, detail: "step 1 of 2: HTTP 403 PERMISSION_DENIED: Pub/Sub API is disabled" });
    assert.equal(calls.length, 1);
  });

  test("waits for a long-running operation to finish", async () => {
    let polls = 0;
    const calls = stubGoogle([
      {
        match: (c) => c.method === "POST",
        reply: () => ({ status: 200, body: { name: "projects/ws-next-77aa-112233/locations/us-west1/operations/op-1", done: false } }),
      },
      {
        match: (c) => c.url === "https://run.googleapis.com/v2/projects/ws-next-77aa-112233/locations/us-west1/operations/op-1",
        reply: () => ({ status: 200, body: { name: "op-1", done: ++polls >= 2, response: {} } }),
      },
    ]);
    const outcome = await applyGcp(
      ctx(),
      recipe([
        {
          method: "POST",
          url: "https://run.googleapis.com/v2/projects/{{project_id}}/locations/{{gcp_region}}/services?serviceId=checkout",
        },
      ]),
    );
    assert.equal(outcome.ok, true);
    assert.equal(polls, 2);
    assert.equal(calls.length, 3);
  });

  test("a Compute operation that ends in an error is a failure, with Google's message", async () => {
    const selfLink = "https://compute.googleapis.com/compute/v1/projects/ws-next-77aa-112233/global/operations/op-2";
    stubGoogle([
      {
        match: (c) => c.method === "POST",
        reply: () => ({ status: 200, body: { kind: "compute#operation", status: "RUNNING", selfLink } }),
      },
      {
        match: (c) => c.url === selfLink,
        reply: () => ({
          status: 200,
          body: {
            kind: "compute#operation",
            status: "DONE",
            selfLink,
            error: { errors: [{ code: "QUOTA_EXCEEDED", message: "Quota 'FIREWALLS' exceeded" }] },
          },
        }),
      },
    ]);
    const outcome = await applyGcp(
      ctx(),
      recipe([{ method: "POST", url: "https://compute.googleapis.com/compute/v1/projects/{{project_id}}/global/firewalls" }]),
    );
    assert.deepEqual(outcome, { ok: false, detail: "step 1 of 1: Quota 'FIREWALLS' exceeded" });
  });

  test("an operation that ends in ALREADY_EXISTS is already done", async () => {
    stubGoogle([
      {
        match: () => true,
        reply: () => ({ status: 200, body: { name: "operations/op-3", done: true, error: { code: 6, message: "already exists" } } }),
      },
    ]);
    const outcome = await applyGcp(
      ctx(),
      recipe([{ method: "POST", url: "https://sqladmin.googleapis.com/v1/projects/{{project_id}}/instances" }]),
    );
    assert.equal(outcome.ok, true);
  });
});
