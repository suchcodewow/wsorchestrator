/**
 * Reading a cluster into snapshot items and applying manifests back, against
 * a fake API server.
 *
 * What matters here is what the reader leaves out. A snapshot that keeps a
 * resourceVersion shows every object as changed on every capture; one that
 * keeps an owned ReplicaSet offers a person something that is rebuilt anyway;
 * one that keeps a secret's value stores it in the database. None of those
 * fail loudly, so they are pinned here.
 */

import { test, describe, afterEach } from "node:test";
import assert from "node:assert/strict";

import { SECRET_REDACTED, hashBody } from "../src/contribute/canonical.js";
import { applyManifests, readCluster, requestJson, setKubeTransportForTests } from "../src/contribute/kubernetes.js";
import type { ClusterConnection } from "../src/contribute/types.js";
import { clusterRoutes, fakeTransport } from "./fixtures/contribute/kubernetes-cluster.js";

const conn: ClusterConnection = {
  cloud: "gcp",
  server: "https://10.1.2.3",
  certificateAuthorityData: Buffer.from("-----BEGIN CERTIFICATE-----\n").toString("base64"),
  token: "test-token",
};

afterEach(() => setKubeTransportForTests());

async function read(variant = 1, ignoreNamespaces?: string[]) {
  const fake = fakeTransport(clusterRoutes(variant));
  setKubeTransportForTests(fake.transport);
  const result = await readCluster(conn, { ignoreNamespaces });
  return { ...result, requests: fake.requests, byKey: new Map(result.items.map((i) => [i.key, i])) };
}

describe("readCluster", () => {
  test("never lists inside a system namespace, or one the caller ignores", async () => {
    const { requests, byKey } = await read(1, ["scratch"]);
    const paths = requests.map((r) => r.path);
    for (const ns of ["kube-system", "gke-managed-cim", "scratch"]) {
      assert.equal(
        paths.some((p) => p.includes(`/namespaces/${ns}/`)),
        false,
        ns,
      );
      assert.equal(byKey.has(`_cluster/Namespace/${ns}`), false, ns);
    }
    assert.ok(paths.some((p) => p.startsWith("/apis/apps/v1/namespaces/shop/deployments?limit=")));
    // `default` is read inside but not kept as a namespace of its own.
    assert.ok(paths.some((p) => p.startsWith("/api/v1/namespaces/default/")));
    assert.equal(byKey.has("_cluster/Namespace/default"), false);
    assert.ok(byKey.has("_cluster/Namespace/shop"));
    assert.equal(requests[0].headers.Authorization, "Bearer test-token");
  });

  test("skips what something else owns, and the cluster's own defaults", async () => {
    const { byKey } = await read();
    assert.equal(byKey.has("shop/ReplicaSet/web-5d9c"), false);
    assert.ok(byKey.has("shop/ReplicaSet/loose"));
    assert.equal(byKey.has("shop/Job/nightly-2901"), false);
    assert.ok(byKey.has("shop/Job/migrate"));
    assert.ok(byKey.has("shop/CronJob/nightly"));
    assert.equal(byKey.has("shop/ConfigMap/kube-root-ca.crt"), false);
    assert.equal(byKey.has("shop/ServiceAccount/default"), false);
    assert.equal(byKey.has("default/Service/kubernetes"), false);
    assert.equal(byKey.has("shop/Secret/default-token-abc"), false);
    assert.equal(byKey.has("shop/Secret/sh.helm.release.v1.web.v1"), false);
    assert.deepEqual(
      [...byKey.keys()].filter((k) => k.startsWith("_cluster/Cluster")),
      ["_cluster/ClusterRole/shop-reader"],
    );
  });

  test("keeps a secret's type and key names, never a value", async () => {
    const { byKey } = await read();
    const secret = byKey.get("shop/Secret/db-creds")!;
    assert.deepEqual(secret.body, {
      apiVersion: "v1",
      kind: "Secret",
      metadata: { name: "db-creds", namespace: "shop" },
      type: "Opaque",
      data: { username: SECRET_REDACTED, password: SECRET_REDACTED },
    });
    // Nowhere in the whole snapshot, last-applied annotations included.
    const all = JSON.stringify((await read()).items);
    assert.equal(all.includes("c2VjcmV0"), false);
    assert.equal(all.includes("YWRtaW4="), false);
  });

  test("two reads that differ only in what the cluster writes hash the same", async () => {
    const a = await read(1);
    const b = await read(2);
    assert.equal(a.items.length, b.items.length);
    for (const item of a.items) {
      assert.equal(b.byKey.get(item.key)?.hash, item.hash, item.key);
      assert.equal(item.hash, hashBody(item.body));
    }
  });

  test("a captured Deployment is a manifest that could be applied again", async () => {
    const { byKey } = await read();
    const item = byKey.get("shop/Deployment/web")!;
    assert.equal(item.source, "gcp");
    assert.equal(item.kind, "k8s:Deployment");
    assert.equal(item.name, "web");
    assert.equal(item.group, "shop");
    assert.deepEqual(item.body, {
      apiVersion: "apps/v1",
      kind: "Deployment",
      metadata: { name: "web", namespace: "shop", labels: { app: "web" }, annotations: { "team.example.com/owner": "workshop" } },
      spec: {
        replicas: 2,
        selector: { matchLabels: { app: "web" } },
        template: {
          metadata: { labels: { app: "web" } },
          spec: {
            containers: [
              {
                name: "web",
                image: "nginx:1.27",
                ports: [{ containerPort: 80, protocol: "TCP" }],
                terminationMessagePath: "/dev/termination-log",
              },
            ],
          },
        },
      },
    });
  });

  test("drops assigned addresses, ports, volumes and finalizers, but keeps a headless service's None", async () => {
    const { byKey } = await read();
    assert.deepEqual((byKey.get("shop/Service/web")!.body as { spec: unknown }).spec, {
      type: "NodePort",
      selector: { app: "web" },
      ports: [{ port: 80, targetPort: 80, protocol: "TCP" }],
    });
    const headless = byKey.get("shop/Service/web-headless")!.body as { spec: { clusterIP?: string; clusterIPs?: string[] } };
    assert.equal(headless.spec.clusterIP, "None");
    assert.deepEqual(headless.spec.clusterIPs, ["None"]);
    assert.deepEqual(byKey.get("shop/PersistentVolumeClaim/data")!.body, {
      apiVersion: "v1",
      kind: "PersistentVolumeClaim",
      metadata: { name: "data", namespace: "shop" },
      spec: { accessModes: ["ReadWriteOnce"], resources: { requests: { storage: "1Gi" } }, storageClassName: "standard" },
    });
    assert.deepEqual(byKey.get("_cluster/Namespace/shop")!.body, {
      apiVersion: "v1",
      kind: "Namespace",
      metadata: { name: "shop", labels: { tier: "demo" } },
    });
    const job = byKey.get("shop/Job/migrate")!.body as { metadata: unknown; spec: Record<string, unknown> };
    assert.equal(job.spec.selector, undefined);
    assert.deepEqual(job.spec.template, {
      metadata: { labels: { app: "migrate" } },
      spec: { restartPolicy: "Never", containers: [{ name: "m", image: "busybox" }] },
    });
    assert.deepEqual(byKey.get("shop/ServiceAccount/app")!.body, {
      apiVersion: "v1",
      kind: "ServiceAccount",
      metadata: { name: "app", namespace: "shop" },
      imagePullSecrets: [{ name: "registry" }],
    });
  });

  test("keeps ConfigMap data as written, even a key that is volatile elsewhere", async () => {
    const { byKey } = await read();
    assert.deepEqual((byKey.get("shop/ConfigMap/app-config")!.body as { data: unknown }).data, {
      status: "enabled",
      "app.properties": "color=blue",
    });
  });

  test("a kind the cluster does not serve is one gap, asked for once", async () => {
    const { gaps, requests } = await read();
    assert.deepEqual(gaps, [
      { source: "gcp", detail: "Kubernetes: HorizontalPodAutoscaler (autoscaling/v2) is not served by this cluster" },
    ]);
    assert.equal(requests.filter((r) => r.path.includes("horizontalpodautoscalers")).length, 1);
  });

  test("a Deployment an autoscaler drives keeps no replica count", async () => {
    const hpa = {
      metadata: { name: "web", namespace: "shop", resourceVersion: "5" },
      spec: { scaleTargetRef: { apiVersion: "apps/v1", kind: "Deployment", name: "web" }, minReplicas: 1, maxReplicas: 5 },
    };
    const fake = fakeTransport({
      ...clusterRoutes(1),
      "/apis/autoscaling/v2/namespaces/default/horizontalpodautoscalers": { items: [] },
      "/apis/autoscaling/v2/namespaces/shop/horizontalpodautoscalers": { items: [hpa] },
    });
    setKubeTransportForTests(fake.transport);
    const { items, gaps } = await readCluster(conn);
    assert.deepEqual(gaps, []);
    const web = items.find((i) => i.key === "shop/Deployment/web")!.body as { spec: Record<string, unknown> };
    assert.equal("replicas" in web.spec, false);
    assert.ok(items.some((i) => i.key === "shop/HorizontalPodAutoscaler/web"));
  });

  test("a namespace list that fails is a gap, not a throw", async () => {
    const fake = fakeTransport({}, () => ({
      status: 403,
      body: JSON.stringify({ kind: "Status", message: "forbidden", reason: "Forbidden" }),
    }));
    setKubeTransportForTests(fake.transport);
    const { items, gaps } = await readCluster(conn);
    assert.deepEqual(items, []);
    assert.equal(gaps.length, 1);
    assert.match(gaps[0].detail, /could not list Namespace: GET \/api\/v1\/namespaces\?limit=500: 403 forbidden/);
  });
});

describe("applyManifests", () => {
  const ok = { status: 200, body: "{}" };

  function recordApplies(extra: (path: string) => { status: number; body: string } | undefined = () => undefined) {
    const fake = fakeTransport({}, (req) => extra(req.path) ?? (req.method === "PATCH" ? ok : undefined));
    setKubeTransportForTests(fake.transport);
    return fake.requests;
  }

  test("applies server-side, namespaces first and services last", async () => {
    const requests = recordApplies();
    const outcome = await applyManifests(conn, [
      { apiVersion: "v1", kind: "Service", metadata: { name: "web", namespace: "shop" }, spec: { ports: [{ port: 80 }] } },
      { apiVersion: "apps/v1", kind: "Deployment", metadata: { name: "web", namespace: "shop", resourceVersion: "9" }, spec: {} },
      { apiVersion: "v1", kind: "ConfigMap", metadata: { name: "cfg", namespace: "shop" }, data: { a: "b" } },
      { apiVersion: "v1", kind: "Namespace", metadata: { name: "shop" } },
    ]);
    assert.deepEqual(outcome, { ok: true, detail: "applied 4 Kubernetes objects" });
    assert.deepEqual(
      requests.map((r) => `${r.method} ${r.path}`),
      [
        "PATCH /api/v1/namespaces/shop?fieldManager=workshop-orchestrator&force=true",
        "PATCH /api/v1/namespaces/shop/configmaps/cfg?fieldManager=workshop-orchestrator&force=true",
        "PATCH /apis/apps/v1/namespaces/shop/deployments/web?fieldManager=workshop-orchestrator&force=true",
        "PATCH /api/v1/namespaces/shop/services/web?fieldManager=workshop-orchestrator&force=true",
      ],
    );
    for (const r of requests) assert.equal(r.headers["Content-Type"], "application/apply-patch+yaml");
    assert.deepEqual(JSON.parse(requests[2].body!), {
      apiVersion: "apps/v1",
      kind: "Deployment",
      metadata: { name: "web", namespace: "shop" },
      spec: {},
    });
  });

  test("refuses a system namespace and still applies the rest", async () => {
    const requests = recordApplies();
    const outcome = await applyManifests(conn, [
      { apiVersion: "v1", kind: "ConfigMap", metadata: { name: "evil", namespace: "kube-system" }, data: {} },
      { apiVersion: "v1", kind: "Namespace", metadata: { name: "gke-managed-x" } },
      { apiVersion: "v1", kind: "ConfigMap", metadata: { name: "cfg" }, data: {} },
    ]);
    assert.equal(outcome.ok, false);
    assert.equal(
      outcome.detail,
      "applied 1 of 3 Kubernetes objects; first failure on Namespace gke-managed-x: gke-managed-x is a system namespace; Contribute does not write to it",
    );
    assert.deepEqual(
      requests.map((r) => r.path.split("?")[0]),
      ["/api/v1/namespaces/default/configmaps/cfg"],
    );
  });

  test("finds a kind it does not know through discovery, once per group version", async () => {
    const requests = recordApplies((path) =>
      path === "/apis/cert-manager.io/v1"
        ? {
            status: 200,
            body: JSON.stringify({
              kind: "APIResourceList",
              groupVersion: "cert-manager.io/v1",
              resources: [
                { name: "issuers/status", kind: "Issuer", namespaced: true },
                { name: "issuers", kind: "Issuer", namespaced: true },
                { name: "clusterissuers", kind: "ClusterIssuer", namespaced: false },
              ],
            }),
          }
        : undefined,
    );
    const outcome = await applyManifests(conn, [
      { apiVersion: "cert-manager.io/v1", kind: "Issuer", metadata: { name: "self", namespace: "shop" }, spec: { selfSigned: {} } },
      { apiVersion: "cert-manager.io/v1", kind: "ClusterIssuer", metadata: { name: "root", namespace: "ignored" }, spec: {} },
    ]);
    assert.deepEqual(outcome, { ok: true, detail: "applied 2 Kubernetes objects" });
    assert.deepEqual(
      requests.map((r) => `${r.method} ${r.path.split("?")[0]}`),
      [
        "GET /apis/cert-manager.io/v1",
        "PATCH /apis/cert-manager.io/v1/namespaces/shop/issuers/self",
        "PATCH /apis/cert-manager.io/v1/clusterissuers/root",
      ],
    );
    assert.equal(JSON.parse(requests[2].body!).metadata.namespace, undefined);
  });

  test("a group the cluster does not serve fails that manifest with a reason", async () => {
    recordApplies((path) =>
      path === "/apis/example.com/v1" ? { status: 404, body: JSON.stringify({ message: "not found" }) } : undefined,
    );
    const outcome = await applyManifests(conn, [
      { apiVersion: "example.com/v1", kind: "Widget", metadata: { name: "w", namespace: "shop" } },
    ]);
    assert.deepEqual(outcome, {
      ok: false,
      detail: "applied 0 of 1 Kubernetes objects; first failure on Widget shop/w: example.com/v1 is not served by this cluster",
    });
  });

  test("will not write a secret whose values were redacted at capture", async () => {
    const requests = recordApplies();
    const outcome = await applyManifests(conn, [
      {
        apiVersion: "v1",
        kind: "Secret",
        metadata: { name: "db", namespace: "shop" },
        type: "Opaque",
        data: { password: SECRET_REDACTED },
      },
    ]);
    assert.equal(outcome.ok, false);
    assert.match(outcome.detail!, /redacted/);
    assert.equal(requests.length, 0);
  });

  test("an API server error names the object it was on", async () => {
    recordApplies(() => ({
      status: 422,
      body: JSON.stringify({ kind: "Status", message: 'Deployment.apps "web" is invalid', reason: "Invalid" }),
    }));
    const outcome = await applyManifests(conn, [
      { apiVersion: "apps/v1", kind: "Deployment", metadata: { name: "web", namespace: "shop" } },
    ]);
    assert.equal(outcome.ok, false);
    assert.match(outcome.detail!, /first failure on Deployment shop\/web: PATCH .* 422 Deployment.apps "web" is invalid/);
  });
});

describe("requestJson", () => {
  test("sends JSON with the content type asked for", async () => {
    const fake = fakeTransport({}, () => ({ status: 201, body: '{"ok":true}' }));
    setKubeTransportForTests(fake.transport);
    assert.deepEqual(await requestJson(conn, "POST", "/api/v1/x", { a: 1 }, "application/merge-patch+json"), { ok: true });
    assert.equal(fake.requests[0].headers["Content-Type"], "application/merge-patch+json");
    assert.equal(fake.requests[0].body, '{"a":1}');
  });
});
