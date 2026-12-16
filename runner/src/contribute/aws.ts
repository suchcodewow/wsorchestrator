/**
 * Contribute's AWS side: reading what is in a workshop's member account, the
 * way to its EKS cluster, and building kept changes into a new workshop's
 * account.
 *
 * Everything goes through the Cloud Control API, which speaks CloudFormation's
 * resource schemas for every type it supports: one reader and one replayer
 * cover every service in `CLOUD_CONTROL_TYPES` without a client per service.
 * The runner reaches the member account the way the workshop's Terraform does,
 * by assuming `awsCfg().accountAccessRole` (OrganizationAccountAccessRole) from
 * the management account's own key.
 *
 * Teardown closes the member account, so nothing built here needs Terraform
 * state or a destroy of its own.
 */

import { createHash } from "node:crypto";

import { assumeRoleCredentials, awsErrorOf, awsSend, envCredentials, presignUrl, type AwsCredentials, type AwsReply } from "../aws.js";
import { awsCfg } from "../config.js";
import type { RunRow } from "../db.js";
import { SECRET_REDACTED, canonicalJson, hashBody, stripVolatile } from "./canonical.js";
import { fillPlaceholders, unfilled } from "./placeholders.js";
import type { ApplyContext, ApplyOutcome, ClusterConnection, CloudReader, Recipe, SnapshotGap, SnapshotItem } from "./types.js";

/** One Cloud Control type the reader lists. */
export type CloudControlType = {
  typeName: string;
  /** IAM: one account-wide list, wherever it is asked from. */
  global?: boolean;
  /**
   * A type Cloud Control only lists within a parent (an ECS cluster's
   * services, an EKS cluster's node groups). The parent type comes earlier in
   * the list; each of its identifiers becomes the `ResourceModel` here and the
   * child's `group`.
   */
  parent?: { typeName: string; model: (parentIdentifier: string) => Record<string, string> };
  /** Things AWS made for itself, which no one added and no one can build again. */
  skip?: (identifier: string, properties: Record<string, unknown>, accessRole: string) => boolean;
  /** What the resource sits inside, when its properties say. */
  group?: (properties: Record<string, unknown>) => string | undefined;
};

const vpcOf = (p: Record<string, unknown>) => (typeof p.VpcId === "string" ? p.VpcId : undefined);

/** The common resource types an instructor adds to a workshop. Parents before children. */
export const CLOUD_CONTROL_TYPES: readonly CloudControlType[] = [
  { typeName: "AWS::S3::Bucket" },
  { typeName: "AWS::EC2::VPC" },
  { typeName: "AWS::EC2::Subnet", group: vpcOf },
  { typeName: "AWS::EC2::SecurityGroup", group: vpcOf },
  { typeName: "AWS::EC2::Instance", group: vpcOf },
  {
    typeName: "AWS::IAM::Role",
    global: true,
    skip: (id, p, accessRole) => id === accessRole || id.startsWith("AWSServiceRoleFor") || p.Path === "/aws-service-role/",
  },
  {
    typeName: "AWS::IAM::ManagedPolicy",
    global: true,
    // Cloud Control lists every AWS-managed policy too (well over a thousand,
    // `arn:aws:iam::aws:policy/...`), each of which would otherwise be fetched
    // one by one. Only the account's own policies are something someone added.
    skip: (id) => id.includes(":iam::aws:policy/"),
  },
  { typeName: "AWS::IAM::User", global: true },
  { typeName: "AWS::Lambda::Function" },
  { typeName: "AWS::DynamoDB::Table" },
  { typeName: "AWS::ECR::Repository" },
  { typeName: "AWS::ECS::Cluster" },
  { typeName: "AWS::ECS::Service", parent: { typeName: "AWS::ECS::Cluster", model: (cluster) => ({ Cluster: cluster }) } },
  { typeName: "AWS::ECS::TaskDefinition" },
  { typeName: "AWS::EKS::Cluster" },
  { typeName: "AWS::EKS::Nodegroup", parent: { typeName: "AWS::EKS::Cluster", model: (cluster) => ({ ClusterName: cluster }) } },
  { typeName: "AWS::SQS::Queue" },
  { typeName: "AWS::SNS::Topic" },
  { typeName: "AWS::RDS::DBInstance" },
  { typeName: "AWS::SecretsManager::Secret" },
  { typeName: "AWS::Logs::LogGroup" },
  { typeName: "AWS::ElasticLoadBalancingV2::LoadBalancer" },
  { typeName: "AWS::ElasticLoadBalancingV2::TargetGroup", group: vpcOf },
  { typeName: "AWS::ApiGateway::RestApi" },
  { typeName: "AWS::ApiGatewayV2::Api" },
  { typeName: "AWS::StepFunctions::StateMachine" },
];

/** Fields Cloud Control reports that change on their own, on top of `stripVolatile`'s. */
export const AWS_VOLATILE_KEYS = [
  "CreationDate",
  "CreationTime",
  "CreationDateTime",
  "CreateDate",
  "CreatedDate",
  "CreatedTime",
  "CreatedAt",
  "LastModified",
  "LastModifiedDate",
  "LastModifiedTime",
  "LastUpdatedTime",
  "LastUpdatedDate",
  "LastUpdateTime",
  "LastUpdatedDateTime",
  "LastChangedDate",
  "LastAccessedDate",
  "UpdatedAt",
  "RevisionId",
  "PlatformVersion",
  // An instance's run state and the addresses that come and go with it.
  "State",
  "PublicIp",
  "PublicDnsName",
];

/** Retries, polling and their pauses, replaceable so the tests do not wait. */
export const awsContributeTiming = {
  sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  /** How long to wait between two looks at a create still in progress. */
  pollIntervalMs: 3000,
  /** The longest one create may take: an RDS instance or a node group takes ten minutes or more. */
  timeoutMs: 30 * 60_000,
  /** Throttling and 5xx answers are tried this many times in all. */
  attempts: 5,
  baseDelayMs: 500,
};

// ---------------------------------------------------------------------------
// The member account.

type Member = { accountId: string; region: string; credentials: AwsCredentials; accessRole: string };

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/** Credentials inside the run's own member account, by the role the build assumed. */
async function memberAccess(run: RunRow): Promise<{ ok: true; member: Member } | { ok: false; detail: string }> {
  const accountId = str(run.outputs?.aws_account_id);
  if (!accountId) return { ok: false, detail: "this workshop has no AWS account recorded" };
  const base = envCredentials();
  if (!base) return { ok: false, detail: "the runner has no AWS credentials (AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY)" };
  const cfg = awsCfg();
  const region = str(run.outputs?.aws_region) ?? cfg.region;
  const roleArn = `arn:aws:iam::${accountId}:role/${cfg.accountAccessRole}`;
  const assumed = await assumeRoleCredentials(base, roleArn, "workshop-contribute");
  if (!assumed.ok) return { ok: false, detail: `could not assume ${roleArn}: ${awsErrorOf(assumed.reply)}` };
  return { ok: true, member: { accountId, region, credentials: assumed.credentials, accessRole: cfg.accountAccessRole } };
}

const isRetryable = (reply: AwsReply) => reply.status === 429 || reply.status >= 500 || /Throttling/.test(reply.body);

/** One Cloud Control call (JSON 1.0), with throttling and 5xx tried again. */
async function cloudControl(m: Member, action: string, payload: unknown): Promise<AwsReply> {
  let reply: AwsReply = { status: 0, body: "" };
  for (let attempt = 0; attempt < awsContributeTiming.attempts; attempt++) {
    if (attempt > 0) await awsContributeTiming.sleep(awsContributeTiming.baseDelayMs * 2 ** (attempt - 1));
    reply = await awsSend({
      method: "POST",
      host: `cloudcontrolapi.${m.region}.amazonaws.com`,
      region: m.region,
      service: "cloudcontrolapi",
      credentials: m.credentials,
      headers: { "content-type": "application/x-amz-json-1.0", "x-amz-target": `CloudApiService.${action}` },
      body: JSON.stringify(payload),
    });
    if (!isRetryable(reply)) return reply;
  }
  return reply;
}

// ---------------------------------------------------------------------------
// Turning a resource into a snapshot item.

/**
 * The account id, and the region inside an ARN, as placeholders: two
 * workshops' copies of the same thing then read the same, and a body can be
 * built again into another account.
 */
export function generalizeString(text: string, accountId: string, region: string): string {
  const withAccount = text.split(accountId).join("{{aws_account_id}}");
  if (!region) return withAccount;
  return withAccount.replace(/(arn:aws[a-z-]*:[A-Za-z0-9-]*:)([a-z]{2}(?:-[a-z]+)+-\d)(?=:)/g, (whole, prefix: string, r: string) =>
    r === region ? `${prefix}{{aws_region}}` : whole,
  );
}

function generalize(value: unknown, accountId: string, region: string): unknown {
  if (typeof value === "string") return generalizeString(value, accountId, region);
  if (Array.isArray(value)) return value.map((v) => generalize(v, accountId, region));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        generalizeString(k, accountId, region),
        generalize(v, accountId, region),
      ]),
    );
  }
  return value;
}

const SECRET_NAME = /password|passwd|passphrase|secret|token|private.?key|credential|api.?key|access.?key|signing.?key/i;
/** Names that say what a secret is, not what it holds: its ARN, its length, whether it rotates. */
const NOT_A_SECRET =
  /(arn|arns|id|ids|name|names|type|types|length|policy|policies|enabled|config|configuration|rotation|rules?|ttl|validity|duration|version|location|count|requirements)$/i;
const PRIVATE_KEY_PEM = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;

export const isSecretName = (name: string) => SECRET_NAME.test(name) && !NOT_A_SECRET.test(name);

/**
 * `value` with secret-looking values replaced by `SECRET_REDACTED`: a field
 * whose name says secret, a `{ Name, Value }` pair (an ECS container's
 * environment) whose name does, and any PEM private key wherever it sits.
 */
export function redactSecrets(value: unknown): unknown {
  if (typeof value === "string") return PRIVATE_KEY_PEM.test(value) ? SECRET_REDACTED : value;
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const pairName = typeof obj.Name === "string" ? obj.Name : typeof obj.Key === "string" ? obj.Key : undefined;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      const scalar = typeof v === "string" || typeof v === "number";
      if (scalar && isSecretName(k)) out[k] = SECRET_REDACTED;
      else if (scalar && k === "Value" && pairName !== undefined && isSecretName(pairName)) out[k] = SECRET_REDACTED;
      else out[k] = redactSecrets(v);
    }
    return out;
  }
  return value;
}

/** Secrets Manager keeps the value itself out of reach; if Cloud Control ever returns it, it goes too. */
const DROPPED_KEYS = ["SecretString", "SecretBinary"];

const NAME_FIELDS = [
  "Name",
  "BucketName",
  "FunctionName",
  "TableName",
  "RepositoryName",
  "ClusterName",
  "ServiceName",
  "Family",
  "NodegroupName",
  "QueueName",
  "TopicName",
  "RoleName",
  "ManagedPolicyName",
  "UserName",
  "GroupName",
  "LogGroupName",
  "DBInstanceIdentifier",
  "StateMachineName",
  "LoadBalancerName",
  "TargetGroupName",
];

/** What a person would call it: its own name field, else its `Name` tag, else the end of its identifier. */
export function nameOf(properties: Record<string, unknown>, identifier: string): string {
  for (const field of NAME_FIELDS) {
    const v = properties[field];
    if (typeof v === "string" && v) return v;
  }
  const tags = properties.Tags;
  if (Array.isArray(tags)) {
    const tag = tags.find((t) => t && typeof t === "object" && (t as Record<string, unknown>).Key === "Name") as
      { Value?: unknown } | undefined;
    if (typeof tag?.Value === "string" && tag.Value) return tag.Value;
  } else if (tags && typeof tags === "object" && typeof (tags as Record<string, unknown>).Name === "string") {
    return (tags as Record<string, string>).Name;
  }
  return identifier.split(/[/:|]/).filter(Boolean).pop() ?? identifier;
}

/** One resource as a snapshot item, with its account and region made placeholders. */
export function snapshotItem(
  typeName: string,
  identifier: string,
  properties: Record<string, unknown>,
  where: { accountId: string; region: string; group?: string },
): SnapshotItem {
  const g = (s: string) => generalizeString(s, where.accountId, where.region);
  const body = generalize(redactSecrets(stripVolatile(properties, [...AWS_VOLATILE_KEYS, ...DROPPED_KEYS])), where.accountId, where.region);
  return {
    source: "aws",
    kind: typeName,
    key: g(`${typeName}/${identifier}`),
    name: g(nameOf(properties, identifier)),
    ...(where.group ? { group: g(where.group) } : {}),
    body,
    hash: hashBody(body),
  };
}

// ---------------------------------------------------------------------------
// Reading.

type Listed = { Identifier?: string; Properties?: string };

function parseProperties(text: string | undefined): Record<string, unknown> {
  if (!text) return {};
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function listType(
  m: Member,
  typeName: string,
  model: Record<string, string> | undefined,
): Promise<{ ok: true; resources: Listed[] } | { ok: false; detail: string }> {
  const resources: Listed[] = [];
  let token: string | undefined;
  for (let page = 0; page < 20; page++) {
    const reply = await cloudControl(m, "ListResources", {
      TypeName: typeName,
      MaxResults: 100,
      ...(model ? { ResourceModel: JSON.stringify(model) } : {}),
      ...(token ? { NextToken: token } : {}),
    });
    if (reply.status !== 200) return { ok: false, detail: awsErrorOf(reply) };
    const json = JSON.parse(reply.body) as { ResourceDescriptions?: Listed[]; NextToken?: string };
    resources.push(...(json.ResourceDescriptions ?? []));
    token = json.NextToken;
    if (!token) break;
  }
  return { ok: true, resources };
}

/**
 * Many types list only their primary identifier; those are read again one by
 * one. A list that already carries the configuration is used as it is.
 */
const needsGet = (properties: Record<string, unknown>) => Object.keys(properties).length < 3;

async function getResource(
  m: Member,
  typeName: string,
  identifier: string,
): Promise<{ ok: true; properties: Record<string, unknown> } | { ok: false; detail: string }> {
  const reply = await cloudControl(m, "GetResource", { TypeName: typeName, Identifier: identifier });
  if (reply.status !== 200) return { ok: false, detail: awsErrorOf(reply) };
  const json = JSON.parse(reply.body) as { ResourceDescription?: Listed };
  return { ok: true, properties: parseProperties(json.ResourceDescription?.Properties) };
}

/** Everything in `CLOUD_CONTROL_TYPES` in a workshop's member account. A type it cannot list is a gap. */
export const readAws: CloudReader = async (ctx) => {
  const items: SnapshotItem[] = [];
  const gaps: SnapshotGap[] = [];
  const gap = (detail: string) => gaps.push({ source: "aws", detail });

  if (ctx.run.mode !== "workshop") {
    gap("AWS is only read for workshops: a challenge has one account per competitor");
    return { items, gaps };
  }
  let access: Awaited<ReturnType<typeof memberAccess>>;
  try {
    access = await memberAccess(ctx.run);
  } catch (err) {
    access = { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
  if (!access.ok) {
    gap(access.detail);
    return { items, gaps };
  }
  const m = access.member;
  const where = { accountId: m.accountId, region: m.region };

  const identifiers = new Map<string, string[]>();
  for (const type of CLOUD_CONTROL_TYPES) {
    const ids: string[] = [];
    const scopes: { model?: Record<string, string>; group?: string }[] = type.parent
      ? (identifiers.get(type.parent.typeName) ?? []).map((id) => ({ model: type.parent!.model(id), group: id }))
      : [{}];
    for (const scope of scopes) {
      try {
        const listed = await listType(m, type.typeName, scope.model);
        if (!listed.ok) {
          gap(`${type.typeName}${scope.group ? ` in ${scope.group}` : ""}: ${listed.detail}`);
          continue;
        }
        for (const r of listed.resources) {
          const identifier = r.Identifier;
          if (!identifier) continue;
          ids.push(identifier);
          let properties = parseProperties(r.Properties);
          if (type.skip?.(identifier, properties, m.accessRole)) continue;
          if (needsGet(properties)) {
            const got = await getResource(m, type.typeName, identifier);
            if (got.ok) properties = got.properties;
            else gap(`${type.typeName} ${generalizeString(identifier, m.accountId, m.region)}: ${got.detail}`);
          }
          if (type.skip?.(identifier, properties, m.accessRole)) continue;
          const group = scope.group ?? type.group?.(properties);
          items.push(snapshotItem(type.typeName, identifier, properties, { ...where, group }));
        }
      } catch (err) {
        gap(`${type.typeName}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    identifiers.set(type.typeName, ids);
  }

  await ctx.log(
    `AWS: read ${items.length} resource(s) in ${m.region}${gaps.length ? `, ${gaps.length} type(s) or resource(s) unreadable` : ""}`,
  );
  return { items, gaps };
};

// ---------------------------------------------------------------------------
// The cluster.

/**
 * A bearer token for EKS, built as `aws eks get-token` builds it: a presigned
 * STS GetCallerIdentity URL that also signs `x-k8s-aws-id` (the cluster's
 * name), base64url without padding, prefixed `k8s-aws-v1.`. EKS accepts it for
 * fifteen minutes from `now`.
 */
export function eksToken(credentials: AwsCredentials, clusterName: string, now?: Date): string {
  const url = presignUrl({
    method: "GET",
    host: "sts.amazonaws.com",
    region: "us-east-1",
    service: "sts",
    query: { Action: "GetCallerIdentity", Version: "2011-06-15" },
    headers: { "x-k8s-aws-id": clusterName },
    credentials,
    expiresSeconds: 60,
    now,
  });
  return `k8s-aws-v1.${Buffer.from(url, "utf8").toString("base64url")}`;
}

/**
 * The workshop's EKS cluster, as the assumed access role. That role created
 * the cluster (the workshop's Terraform builds through it), and the cluster is
 * made with `bootstrap_cluster_creator_admin_permissions = true`, so it is
 * cluster-admin. Null when the workshop has no cluster.
 */
export async function awsCluster(run: RunRow): Promise<ClusterConnection | null> {
  const clusterName = str(run.outputs?.eks_cluster_name);
  if (!clusterName || !str(run.outputs?.aws_account_id)) return null;
  const access = await memberAccess(run);
  if (!access.ok) throw new Error(`AWS: ${access.detail}`);
  const m = access.member;
  const reply = await awsSend({
    method: "GET",
    host: `eks.${m.region}.amazonaws.com`,
    path: `/clusters/${clusterName}`,
    region: m.region,
    service: "eks",
    credentials: m.credentials,
  });
  if (reply.status === 404) return null;
  if (reply.status !== 200) throw new Error(`EKS DescribeCluster ${clusterName}: ${awsErrorOf(reply)}`);
  const cluster = (JSON.parse(reply.body) as { cluster?: { endpoint?: string; certificateAuthority?: { data?: string } } }).cluster;
  if (!cluster?.endpoint || !cluster.certificateAuthority?.data)
    throw new Error(`EKS DescribeCluster ${clusterName}: no endpoint or certificate yet`);
  return {
    cloud: "aws",
    server: cluster.endpoint,
    certificateAuthorityData: cluster.certificateAuthority.data,
    token: eksToken(m.credentials, clusterName),
  };
}

// ---------------------------------------------------------------------------
// Building a recipe.

const ACCOUNT_ID = /(?<![0-9])[0-9]{12}(?![0-9])/g;

/** Every account id in `value` (in its strings, keys and twelve-digit numbers) other than `accountId`. */
export function foreignAccountIds(value: unknown, accountId: string): string[] {
  const found = new Set<string>();
  const scan = (text: string) => {
    for (const match of text.matchAll(ACCOUNT_ID)) if (match[0] !== accountId) found.add(match[0]);
  };
  const walk = (v: unknown) => {
    if (typeof v === "string") scan(v);
    else if (typeof v === "number" && Number.isInteger(v)) scan(String(v));
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") for (const [k, inner] of Object.entries(v as Record<string, unknown>)) (scan(k), walk(inner));
  };
  walk(value);
  return [...found];
}

const TYPE_NAME = /^AWS::[A-Za-z0-9]+::[A-Za-z0-9]+$/;

type ProgressEvent = { OperationStatus?: string; RequestToken?: string; Identifier?: string; ErrorCode?: string; StatusMessage?: string };

type Created = { state: "created" | "exists"; identifier?: string } | { state: "failed"; detail: string };

async function createOne(m: Member, runId: string, typeName: string, desiredState: Record<string, unknown>): Promise<Created> {
  // The same resource asked for again in the same run is the same request to Cloud Control.
  const clientToken = createHash("sha256")
    .update(`${runId}\n${typeName}\n${canonicalJson(desiredState)}`)
    .digest("hex");
  const reply = await cloudControl(m, "CreateResource", {
    TypeName: typeName,
    DesiredState: JSON.stringify(desiredState),
    ClientToken: clientToken,
  });
  if (reply.status !== 200) {
    const error = awsErrorOf(reply);
    return /AlreadyExists/.test(error) ? { state: "exists" } : { state: "failed", detail: error };
  }
  let event = (JSON.parse(reply.body) as { ProgressEvent?: ProgressEvent }).ProgressEvent ?? {};
  const deadline = Date.now() + awsContributeTiming.timeoutMs;
  for (;;) {
    switch (event.OperationStatus) {
      case "SUCCESS":
        return { state: "created", identifier: event.Identifier };
      case "FAILED":
        if (event.ErrorCode === "AlreadyExists") return { state: "exists", identifier: event.Identifier };
        return { state: "failed", detail: `${event.ErrorCode ?? "Failed"}: ${event.StatusMessage ?? ""}`.trim() };
      case "CANCEL_COMPLETE":
        return { state: "failed", detail: `cancelled: ${event.StatusMessage ?? ""}`.trim() };
    }
    if (!event.RequestToken)
      return { state: "failed", detail: `Cloud Control gave no request to follow (${event.OperationStatus ?? "no status"})` };
    if (Date.now() > deadline)
      return { state: "failed", detail: `still ${event.OperationStatus} after ${awsContributeTiming.timeoutMs / 60_000} minutes` };
    await awsContributeTiming.sleep(awsContributeTiming.pollIntervalMs);
    const status = await cloudControl(m, "GetResourceRequestStatus", { RequestToken: event.RequestToken });
    if (status.status !== 200) return { state: "failed", detail: awsErrorOf(status) };
    event = (JSON.parse(status.body) as { ProgressEvent?: ProgressEvent }).ProgressEvent ?? {};
  }
}

/**
 * Create each of a recipe's resources, in order, in the workshop's own member
 * account. Anything naming another account is refused before anything is
 * created; a resource that is already there counts as done.
 */
export async function applyAws(ctx: ApplyContext, recipe: Extract<Recipe, { type: "cloud_control" }>): Promise<ApplyOutcome> {
  const accountId = str(ctx.run.outputs?.aws_account_id);
  if (!accountId) return { ok: false, detail: "this workshop has no AWS account" };
  if (ctx.placeholders.aws_account_id && ctx.placeholders.aws_account_id !== accountId) {
    return {
      ok: false,
      detail: `refusing to build into AWS account ${ctx.placeholders.aws_account_id}: this workshop's account is ${accountId}`,
    };
  }
  const region = str(ctx.run.outputs?.aws_region) ?? ctx.placeholders.aws_region;
  const placeholders = { ...ctx.placeholders, aws_account_id: accountId, ...(region ? { aws_region: region } : {}) };
  const resources = recipe.resources.map((r) => ({ typeName: r.typeName, desiredState: fillPlaceholders(r.desiredState, placeholders) }));

  const badType = resources.find((r) => !TYPE_NAME.test(r.typeName));
  if (badType) return { ok: false, detail: `refusing ${JSON.stringify(badType.typeName)}: not an AWS resource type` };
  const foreign = foreignAccountIds(resources, accountId);
  if (foreign.length)
    return {
      ok: false,
      detail: `refusing a recipe that names another AWS account (${foreign.join(", ")}); this workshop's is ${accountId}`,
    };
  const missing = unfilled(resources);
  if (missing.length) return { ok: false, detail: `this workshop has no value for ${missing.map((n) => `{{${n}}}`).join(", ")}` };

  try {
    const access = await memberAccess(ctx.run);
    if (!access.ok) return { ok: false, detail: access.detail };
    let created = 0;
    let existing = 0;
    for (const r of resources) {
      const result = await createOne(access.member, ctx.run.id, r.typeName, r.desiredState);
      if (result.state === "failed") return { ok: false, detail: `${r.typeName}: ${result.detail}` };
      if (result.state === "created") created++;
      else existing++;
      await ctx.log(
        `AWS: ${r.typeName}${result.identifier ? ` ${result.identifier}` : ""} ${result.state === "created" ? "created" : "already there"}`,
      );
    }
    return { ok: true, detail: `${created} created, ${existing} already there` };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  }
}
