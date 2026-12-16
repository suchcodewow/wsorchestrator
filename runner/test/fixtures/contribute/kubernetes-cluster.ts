/**
 * A small cluster as its API server would answer list requests, for
 * `contribute-kubernetes.test.ts`.
 *
 * The objects carry what real ones do: the fields the server and controllers
 * write (resourceVersion, uid, managedFields, status, assigned IPs and ports,
 * controller annotations) alongside what a person chose. `variant` changes
 * every one of the former and none of the latter, so two reads of the same
 * cluster at different moments can be compared.
 *
 * `shop` is the workshop's own namespace. `kube-system` and `gke-managed-cim`
 * are the cluster's, and the reader must never ask for anything inside them.
 * The HorizontalPodAutoscaler list answers 404, as a cluster without
 * autoscaling/v2 does.
 */

import type { KubeRequest, KubeResponse, KubeTransport } from "../../../src/contribute/kubernetes.js";

type Route = unknown | { status: number; body: unknown };

const list = (items: unknown[]) => ({ kind: "List", apiVersion: "v1", metadata: { resourceVersion: "1" }, items });

const notServed = {
  status: 404,
  body: { kind: "Status", status: "Failure", message: "the server could not find the requested resource", reason: "NotFound", code: 404 },
};

export function clusterRoutes(variant: number): Record<string, Route> {
  const rv = String(1000 + variant);
  const uid = `0000-${variant}`;
  const managed = [{ manager: "kubectl", operation: "Update", time: `2026-12-0${variant}T00:00:00Z` }];
  const owner = (kind: string, name: string) => [{ apiVersion: "apps/v1", kind, name, uid: `owner-${variant}`, controller: true }];
  const meta = (name: string, namespace: string, extra: Record<string, unknown> = {}) => ({
    name,
    namespace,
    uid,
    resourceVersion: rv,
    creationTimestamp: "2026-12-01T00:00:00Z",
    managedFields: managed,
    ...extra,
  });

  const deployment = {
    metadata: meta("web", "shop", {
      generation: variant,
      labels: { app: "web" },
      annotations: {
        "deployment.kubernetes.io/revision": String(variant),
        "kubectl.kubernetes.io/last-applied-configuration": `{"variant":${variant}}`,
        "team.example.com/owner": "workshop",
      },
    }),
    spec: {
      replicas: 2,
      selector: { matchLabels: { app: "web" } },
      template: {
        metadata: {
          creationTimestamp: null,
          labels: { app: "web" },
          annotations: { "kubectl.kubernetes.io/restartedAt": `2026-12-0${variant}T10:00:00Z` },
        },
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
    status: { replicas: 2, readyReplicas: variant, observedGeneration: variant },
  };

  return {
    "/api/v1/namespaces": list([
      {
        metadata: { name: "default", uid, resourceVersion: rv, labels: { "kubernetes.io/metadata.name": "default" } },
        spec: { finalizers: ["kubernetes"] },
      },
      { metadata: { name: "kube-system", uid, resourceVersion: rv } },
      { metadata: { name: "gke-managed-cim", uid, resourceVersion: rv } },
      {
        metadata: { name: "shop", uid, resourceVersion: rv, labels: { "kubernetes.io/metadata.name": "shop", tier: "demo" } },
        spec: { finalizers: ["kubernetes"] },
        status: { phase: "Active" },
      },
      { metadata: { name: "scratch", uid, resourceVersion: rv } },
    ]),

    "/apis/apps/v1/namespaces/shop/deployments": list([deployment]),
    "/apis/apps/v1/namespaces/shop/replicasets": list([
      { metadata: meta("web-5d9c", "shop", { ownerReferences: owner("Deployment", "web") }), spec: { replicas: 2 } },
      { metadata: meta("loose", "shop"), spec: { replicas: 1, selector: { matchLabels: { app: "loose" } } } },
    ]),
    "/api/v1/namespaces/shop/services": list([
      {
        metadata: meta("web", "shop", { annotations: { "cloud.google.com/neg": '{"ingress":true}' } }),
        spec: {
          type: "NodePort",
          clusterIP: `10.0.0.${variant}`,
          clusterIPs: [`10.0.0.${variant}`],
          selector: { app: "web" },
          ports: [{ port: 80, targetPort: 80, protocol: "TCP", nodePort: 30000 + variant }],
        },
        status: { loadBalancer: {} },
      },
      {
        metadata: meta("web-headless", "shop"),
        spec: { clusterIP: "None", clusterIPs: ["None"], selector: { app: "web" }, ports: [{ port: 80 }] },
      },
    ]),
    "/api/v1/namespaces/default/services": list([
      { metadata: meta("kubernetes", "default"), spec: { clusterIP: "10.0.0.1", ports: [{ port: 443 }] } },
    ]),
    "/api/v1/namespaces/shop/configmaps": list([
      { metadata: meta("kube-root-ca.crt", "shop"), data: { "ca.crt": "-----BEGIN CERTIFICATE-----" } },
      // A data key that `stripVolatile` would drop anywhere else.
      { metadata: meta("app-config", "shop"), data: { status: "enabled", "app.properties": "color=blue" } },
    ]),
    "/api/v1/namespaces/shop/secrets": list([
      { metadata: meta("db-creds", "shop"), type: "Opaque", data: { username: "YWRtaW4=", password: `c2VjcmV0${variant}` } },
      { metadata: meta("default-token-abc", "shop"), type: "kubernetes.io/service-account-token", data: { token: "dG9rZW4=" } },
      { metadata: meta("sh.helm.release.v1.web.v1", "shop"), type: "helm.sh/release.v1", data: { release: "H4sI" } },
    ]),
    "/api/v1/namespaces/shop/serviceaccounts": list([
      { metadata: meta("default", "shop"), secrets: [{ name: "default-token-abc" }] },
      { metadata: meta("app", "shop"), secrets: [{ name: `app-token-${variant}` }], imagePullSecrets: [{ name: "registry" }] },
    ]),
    "/api/v1/namespaces/shop/persistentvolumeclaims": list([
      {
        metadata: meta("data", "shop", {
          finalizers: ["kubernetes.io/pvc-protection"],
          annotations: { "pv.kubernetes.io/bind-completed": "yes", "volume.kubernetes.io/storage-provisioner": "pd.csi.storage.gke.io" },
        }),
        spec: {
          accessModes: ["ReadWriteOnce"],
          resources: { requests: { storage: "1Gi" } },
          volumeName: `pvc-${uid}`,
          storageClassName: "standard",
        },
        status: { phase: "Bound" },
      },
    ]),
    "/apis/batch/v1/namespaces/shop/jobs": list([
      {
        metadata: meta("nightly-2901", "shop", { ownerReferences: [{ apiVersion: "batch/v1", kind: "CronJob", name: "nightly" }] }),
        spec: {},
      },
      {
        metadata: meta("migrate", "shop", { labels: { "batch.kubernetes.io/controller-uid": uid, app: "migrate" } }),
        spec: {
          selector: { matchLabels: { "batch.kubernetes.io/controller-uid": uid } },
          template: {
            metadata: { labels: { "batch.kubernetes.io/controller-uid": uid, "job-name": "migrate", app: "migrate" } },
            spec: { restartPolicy: "Never", containers: [{ name: "m", image: "busybox" }] },
          },
        },
      },
    ]),
    "/apis/batch/v1/namespaces/shop/cronjobs": list([
      {
        metadata: meta("nightly", "shop"),
        spec: { schedule: "0 2 * * *", jobTemplate: { spec: { template: { spec: { containers: [{ name: "n", image: "busybox" }] } } } } },
        status: { lastScheduleTime: `2026-12-0${variant}T02:00:00Z` },
      },
    ]),
    "/apis/autoscaling/v2/namespaces/default/horizontalpodautoscalers": notServed,
    "/apis/autoscaling/v2/namespaces/shop/horizontalpodautoscalers": notServed,
    "/apis/rbac.authorization.k8s.io/v1/clusterroles": list([
      { metadata: { name: "system:controller:foo", uid, resourceVersion: rv }, rules: [] },
      { metadata: { name: "admin", uid, labels: { "kubernetes.io/bootstrapping": "rbac-defaults" } }, rules: [] },
      { metadata: { name: "eks:node-manager", uid }, rules: [] },
      { metadata: { name: "shop-reader", uid, resourceVersion: rv }, rules: [{ apiGroups: [""], resources: ["pods"], verbs: ["get"] }] },
    ]),
    "/apis/rbac.authorization.k8s.io/v1/clusterrolebindings": list([
      { metadata: { name: "addon-binding", labels: { "addonmanager.kubernetes.io/mode": "Reconcile" } }, roleRef: {}, subjects: [] },
    ]),
  };
}

/** A transport that answers from `routes` (by path, query ignored), logging every request. Unknown paths list nothing. */
export function fakeTransport(routes: Record<string, Route>, fallback: (req: KubeRequest) => KubeResponse | undefined = () => undefined) {
  const requests: KubeRequest[] = [];
  const transport: KubeTransport = async (_conn, req) => {
    requests.push(req);
    const custom = fallback(req);
    if (custom) return custom;
    const path = req.path.split("?")[0];
    const route = routes[path];
    if (route === undefined) return { status: 200, body: JSON.stringify(list([])) };
    if (route && typeof route === "object" && "status" in route && "body" in route && typeof route.status === "number")
      return { status: route.status, body: JSON.stringify(route.body) };
    return { status: 200, body: JSON.stringify(route) };
  };
  return { transport, requests };
}
