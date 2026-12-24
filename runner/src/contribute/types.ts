/**
 * The shapes Contribute passes between its readers, the comparison and the
 * replayers.
 *
 * A **snapshot** is everything a workshop holds at one moment: its Harness
 * org's own content and what is in its clouds. One is taken when the workshop
 * finishes building (its starting point) and another on every capture, and the
 * difference between the two is what a person reviews.
 *
 * A **recipe** is what My Content keeps of a change once someone has chosen to
 * keep it: enough to build it again in a new workshop, written so that running
 * it twice does no harm, and addressed through placeholders rather than the
 * names of the workshop it came from.
 */

import type { Cloud, RunRow } from "../db.js";

/** Where a captured item lives. Kubernetes objects carry the cloud whose cluster holds them. */
export type CaptureSource = "harness" | Cloud;

/** One thing in a workshop, as it was when the snapshot was taken. */
export type SnapshotItem = {
  source: CaptureSource;
  /**
   * What it is, in the source's own vocabulary: a Harness entity kind
   * (`template`, `connector`), an ARM type (`Microsoft.Storage/storageAccounts`),
   * a Cloud Control type (`AWS::S3::Bucket`), a Cloud Asset type
   * (`storage.googleapis.com/Bucket`), or `k8s:<Kind>` for a Kubernetes object.
   */
  kind: string;
  /**
   * Its identity within the source, stable between two snapshots of the same
   * workshop: what makes "the same thing, changed" distinguishable from "a
   * new thing". For a Kubernetes object, `<namespace>/<kind>/<name>`.
   */
  key: string;
  /** What a person would call it. */
  name: string;
  /** A Kubernetes namespace, an Azure resource group, a Harness environment: whatever it sits inside, if anything. */
  group?: string;
  /** The Harness project it is in, for project-level content; absent at the org's own level. */
  project?: string;
  /** The org it is in, on an account capture only, which reads several; absent at the account's own level. */
  org?: string;
  /**
   * Its full configuration, with secret values removed and the fields that
   * change on their own (etags, timestamps, status, resource versions)
   * stripped, so two snapshots of an untouched item hash the same.
   */
  body: unknown;
  /** `hashBody(body)`: equal when nothing about the item changed. */
  hash: string;
};

/** A reader that could not finish says so rather than failing the whole capture. */
export type SnapshotGap = { source: CaptureSource; detail: string };

export type Snapshot = {
  takenAt: string;
  items: SnapshotItem[];
  gaps: SnapshotGap[];
};

/** What every reader is handed. */
export type ReadContext = {
  run: RunRow;
  /** A line for the run's log, visible on the workshop's page. */
  log: (message: string) => Promise<void>;
};

/** Reads one cloud's part of a workshop. Never throws for a single unreadable resource: it is a gap. */
export type CloudReader = (ctx: ReadContext) => Promise<{ items: SnapshotItem[]; gaps: SnapshotGap[] }>;

/** How to reach a workshop's Kubernetes cluster from the runner. */
export type ClusterConnection = {
  cloud: Cloud;
  /** `https://host[:port]`. */
  server: string;
  /** PEM, base64-encoded as kubeconfig carries it. */
  certificateAuthorityData: string;
  /** A bearer token, or a client certificate and key; one of the two. */
  token?: string;
  clientCertificateData?: string;
  clientKeyData?: string;
};

/**
 * The names a recipe is written against, filled in for the workshop it is
 * being built into. Recipes say `{{project_id}}`, never the id of the workshop
 * they were captured from.
 */
export type Placeholders = {
  /** The Harness org identifier. */
  org_id: string;
  /** The workshop's slug, for names that should read as this workshop's. */
  workshop_slug: string;
  /** The run's short suffix, which every cloud name already carries. */
  suffix: string;
  /** GCP. */
  project_id?: string;
  project_number?: string;
  gcp_region?: string;
  /** Azure. */
  subscription_id?: string;
  resource_group?: string;
  azure_location?: string;
  /** AWS. */
  aws_account_id?: string;
  aws_region?: string;
  /** The cluster's name, on whichever cloud has one. */
  cluster_name?: string;
  /** The Harness project a project-level recipe is being built into. */
  harness_project_id?: string;
};

/** One way of building a kept change again. Which kinds exist is per source. */
export type Recipe =
  /**
   * A Harness entity, written the way the site's own content is copied in (`org-content.ts`).
   * `project` puts it in that project rather than at the org's level; `attendees` says the
   * project was an attendee's, so it is built into every attendee's project instead.
   */
  | { type: "harness"; kind: string; identifier: string; body: unknown; project?: string; attendees?: boolean }
  /** Azure: an ARM template deployed into the workshop's resource group, which ARM makes idempotent. */
  | { type: "arm_template"; template: Record<string, unknown>; parameters?: Record<string, unknown> }
  /** AWS: Cloud Control resources created in the workshop's account; one that exists already counts as done. */
  | { type: "cloud_control"; resources: { typeName: string; desiredState: Record<string, unknown> }[] }
  /** GCP: REST calls against Google's APIs; each names the statuses that mean "already there". */
  | { type: "gcp_rest"; steps: { method: "POST" | "PUT" | "PATCH"; url: string; body?: unknown; alreadyDone?: number[] }[] }
  /** Kubernetes: manifests applied server-side to the workshop's cluster. */
  | { type: "k8s_manifests"; cloud: Cloud; manifests: Record<string, unknown>[] };

/** What became of one recipe in a new workshop. */
export type ApplyOutcome = { ok: true; detail?: string } | { ok: false; detail: string };

export type ApplyContext = {
  run: RunRow;
  placeholders: Placeholders;
  log: (message: string) => Promise<void>;
};
