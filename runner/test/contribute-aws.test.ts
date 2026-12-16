/**
 * Contribute's AWS reader, cluster token and replayer, against a stubbed
 * `fetch`. Nothing here reaches AWS: every answer is a fixture shaped as Cloud
 * Control, STS and EKS give it.
 */

import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";

import { presignUrl } from "../src/aws.js";
import {
  CLOUD_CONTROL_TYPES,
  applyAws,
  awsCluster,
  awsContributeTiming,
  eksToken,
  foreignAccountIds,
  generalizeString,
  readAws,
  redactSecrets,
  snapshotItem,
} from "../src/contribute/aws.js";
import { SECRET_REDACTED, hashBody } from "../src/contribute/canonical.js";
import type { ApplyContext, Placeholders } from "../src/contribute/types.js";
import type { RunRow } from "../src/db.js";
import { ACCOUNT, ASSUME_ROLE_XML, GETS, LISTS, REFUSALS, REGION } from "./fixtures/contribute/aws-cloud-control.js";

type Call = { url: string; target?: string; body: Record<string, unknown> };

const ENV_KEYS = ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "GOOGLE_WORKSPACE_DOMAIN", "AWS_ACCOUNT_ACCESS_ROLE"];
const savedEnv: Record<string, string | undefined> = {};
const realFetch = globalThis.fetch;
const realTiming = { ...awsContributeTiming };
let calls: Call[] = [];

/** Route each signed request to a handler by its Cloud Control target, or by host. */
function stubFetch(
  cloudControl: (target: string, body: Record<string, unknown>) => { status: number; body: unknown },
  eks?: () => { status: number; body: unknown },
) {
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const target = headers["x-amz-target"]?.replace("CloudApiService.", "");
    const body = typeof init?.body === "string" && init.body.startsWith("{") ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    calls.push({ url, target, body });
    if (url.startsWith("https://sts.amazonaws.com")) return new Response(ASSUME_ROLE_XML, { status: 200 });
    if (url.startsWith("https://eks.") && eks) {
      const r = eks();
      return new Response(JSON.stringify(r.body), { status: r.status });
    }
    if (url.startsWith(`https://cloudcontrolapi.${REGION}.amazonaws.com`) && target) {
      const r = cloudControl(target, body);
      return new Response(JSON.stringify(r.body), { status: r.status });
    }
    throw new Error(`unexpected request ${url}`);
  }) as typeof fetch;
}

const fixtureCloudControl = (target: string, body: Record<string, unknown>) => {
  const type = body.TypeName as string;
  if (target === "ListResources") {
    if (REFUSALS[type]) return REFUSALS[type];
    return { status: 200, body: LISTS[type] ?? { TypeName: type, ResourceDescriptions: [] } };
  }
  if (target === "GetResource") {
    const found = GETS[`${type}|${body.Identifier as string}`];
    return found ? { status: 200, body: found } : { status: 400, body: { __type: "ResourceNotFoundException", Message: "gone" } };
  }
  return { status: 400, body: { __type: "InvalidRequestException", Message: target } };
};

function run(over: Partial<RunRow> = {}): RunRow {
  return {
    id: "00000000-0000-0000-0000-000000000001",
    mode: "workshop",
    slug: "lab",
    outputs: { aws_account_id: ACCOUNT, aws_region: REGION, eks_cluster_name: "lab-ab12" },
    ...over,
  } as RunRow;
}

const PLACEHOLDERS: Placeholders = {
  org_id: "lab_ab12",
  workshop_slug: "lab",
  suffix: "ab12",
  aws_account_id: ACCOUNT,
  aws_region: REGION,
};

function applyCtx(lines: string[] = [], over: Partial<RunRow> = {}): ApplyContext {
  return { run: run(over), placeholders: PLACEHOLDERS, log: async (m) => void lines.push(m) };
}

beforeEach(() => {
  for (const k of ENV_KEYS) savedEnv[k] = process.env[k];
  process.env.AWS_ACCESS_KEY_ID = "AKIDEXAMPLE";
  process.env.AWS_SECRET_ACCESS_KEY = "managementSecretExample";
  delete process.env.AWS_SESSION_TOKEN;
  delete process.env.AWS_ACCOUNT_ACCESS_ROLE;
  process.env.GOOGLE_WORKSPACE_DOMAIN = "example.com";
  Object.assign(awsContributeTiming, { sleep: async () => {}, pollIntervalMs: 0 });
  calls = [];
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  Object.assign(awsContributeTiming, realTiming);
  globalThis.fetch = realFetch;
});

describe("snapshotItem", () => {
  test("keys by type and identifier, with the account id and the ARN's region as placeholders", () => {
    const arn = `arn:aws:sqs:${REGION}:${ACCOUNT}:orders`;
    const item = snapshotItem(
      "AWS::SQS::Queue",
      `https://sqs.${REGION}.amazonaws.com/${ACCOUNT}/orders`,
      { QueueName: "orders", Arn: arn },
      {
        accountId: ACCOUNT,
        region: REGION,
      },
    );
    assert.equal(item.source, "aws");
    assert.equal(item.kind, "AWS::SQS::Queue");
    assert.equal(item.key, `AWS::SQS::Queue/https://sqs.${REGION}.amazonaws.com/{{aws_account_id}}/orders`);
    assert.equal(item.name, "orders");
    assert.deepEqual(item.body, { QueueName: "orders", Arn: "arn:aws:sqs:{{aws_region}}:{{aws_account_id}}:orders" });
    assert.equal(item.hash, hashBody(item.body));
  });

  test("the same resource read from two accounts keys and hashes the same", () => {
    const props = (account: string) => ({ RoleName: "r", Arn: `arn:aws:iam::${account}:role/r` });
    const a = snapshotItem("AWS::IAM::Role", "r", props(ACCOUNT), { accountId: ACCOUNT, region: REGION });
    const b = snapshotItem("AWS::IAM::Role", "r", props("444455556666"), { accountId: "444455556666", region: REGION });
    assert.equal(a.key, b.key);
    assert.equal(a.hash, b.hash);
  });

  test("a region other than the workshop's stays as it is", () => {
    assert.equal(generalizeString(`arn:aws:sns:eu-west-1:${ACCOUNT}:t`, ACCOUNT, REGION), "arn:aws:sns:eu-west-1:{{aws_account_id}}:t");
  });

  test("strips the fields that change on their own", () => {
    const item = snapshotItem(
      "AWS::Lambda::Function",
      "f",
      { FunctionName: "f", LastModified: "2026-12-01", RevisionId: "x", State: { Name: "running" }, Tags: [], etag: "e" },
      { accountId: ACCOUNT, region: REGION },
    );
    assert.deepEqual(item.body, { FunctionName: "f", Tags: [] });
  });

  test("names it by its Name tag when it has no name field", () => {
    const item = snapshotItem(
      "AWS::EC2::VPC",
      "vpc-0abc",
      { CidrBlock: "10.0.0.0/16", Tags: [{ Key: "Name", Value: "lab" }] },
      { accountId: ACCOUNT, region: REGION },
    );
    assert.equal(item.name, "lab");
    assert.equal(snapshotItem("AWS::EC2::VPC", "vpc-0abc", {}, { accountId: ACCOUNT, region: REGION }).name, "vpc-0abc");
  });
});

describe("redactSecrets", () => {
  test("replaces secret-named fields, secret name/value pairs and private keys; keeps references", () => {
    const out = redactSecrets({
      MasterUserPassword: "p",
      ManageMasterUserPassword: true,
      MasterUserSecret: { SecretArn: "arn:aws:secretsmanager:x", KmsKeyId: "k" },
      Environment: { Variables: { DB_PASSWORD: "hunter2", API_KEY: "k", LOG_LEVEL: "debug" } },
      Pairs: [
        { Name: "AUTH_TOKEN", Value: "t" },
        { Name: "PORT", Value: "80" },
      ],
      Pem: "-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----",
      GenerateSecretString: { PasswordLength: 32 },
    });
    assert.deepEqual(out, {
      MasterUserPassword: SECRET_REDACTED,
      ManageMasterUserPassword: true,
      MasterUserSecret: { SecretArn: "arn:aws:secretsmanager:x", KmsKeyId: "k" },
      Environment: { Variables: { DB_PASSWORD: SECRET_REDACTED, API_KEY: SECRET_REDACTED, LOG_LEVEL: "debug" } },
      Pairs: [
        { Name: "AUTH_TOKEN", Value: SECRET_REDACTED },
        { Name: "PORT", Value: "80" },
      ],
      Pem: SECRET_REDACTED,
      GenerateSecretString: { PasswordLength: 32 },
    });
  });
});

describe("readAws", () => {
  test("reads the member account through Cloud Control, as the assumed access role", async () => {
    stubFetch(fixtureCloudControl);
    const lines: string[] = [];
    const { items, gaps } = await readAws({ run: run(), log: async (m) => void lines.push(m) });

    const assume = calls.find((c) => c.url.startsWith("https://sts.amazonaws.com"));
    assert.ok(assume, "assumes a role before reading");
    const listCall = calls.find((c) => c.target === "ListResources");
    assert.ok(listCall?.url.startsWith(`https://cloudcontrolapi.${REGION}.amazonaws.com`));

    const byKey = new Map(items.map((i) => [i.key, i]));
    const bucket = byKey.get("AWS::S3::Bucket/lab-artifacts-ab12");
    assert.ok(bucket, "lists, then gets a type whose list holds only the identifier");
    assert.equal(bucket.name, "lab-artifacts-ab12");
    assert.deepEqual((bucket.body as { VersioningConfiguration: unknown }).VersioningConfiguration, { Status: "Enabled" });

    const fn = byKey.get("AWS::Lambda::Function/orders-api");
    assert.ok(fn);
    const fnBody = fn.body as Record<string, unknown>;
    assert.equal(fnBody.Arn, "arn:aws:lambda:{{aws_region}}:{{aws_account_id}}:function:orders-api");
    assert.deepEqual(fnBody.Environment, { Variables: { DB_PASSWORD: SECRET_REDACTED, LOG_LEVEL: "debug" } });
    assert.equal(fnBody.LastModified, undefined);
    assert.equal(fnBody.RevisionId, undefined);
    assert.equal(
      calls.some((c) => c.target === "GetResource" && c.body.TypeName === "AWS::Lambda::Function"),
      false,
      "a list that already holds the configuration is not read again",
    );

    const task = [...byKey.values()].find((i) => i.kind === "AWS::ECS::TaskDefinition");
    assert.equal(task?.key, "AWS::ECS::TaskDefinition/arn:aws:ecs:{{aws_region}}:{{aws_account_id}}:task-definition/web:3");
    assert.ok(!JSON.stringify(task?.body).includes("tok-123"));
    assert.ok(!JSON.stringify(items).includes(ACCOUNT), "no item carries the account id");

    const roles = items.filter((i) => i.kind === "AWS::IAM::Role").map((i) => i.name);
    assert.deepEqual(roles, ["lab-deployer"], "service-linked roles and the access role are AWS's own");

    assert.equal(gaps.length, 2);
    assert.match(gaps[0].detail, /^AWS::DynamoDB::Table: AccessDeniedException/);
    assert.match(gaps[1].detail, /^AWS::ApiGatewayV2::Api: UnsupportedActionException/);
    assert.ok(gaps.every((g) => g.source === "aws"));
    assert.match(lines.at(-1) ?? "", /read 4 resource\(s\)/);
  });

  test("tries a throttled list again", async () => {
    let throttled = false;
    stubFetch((target, body) => {
      if (target === "ListResources" && body.TypeName === "AWS::S3::Bucket" && !throttled) {
        throttled = true;
        return { status: 400, body: { __type: "ThrottlingException", Message: "Rate exceeded" } };
      }
      return fixtureCloudControl(target, body);
    });
    const { items, gaps } = await readAws({ run: run(), log: async () => {} });
    assert.ok(throttled);
    assert.ok(items.some((i) => i.kind === "AWS::S3::Bucket"));
    assert.ok(!gaps.some((g) => g.detail.includes("S3")));
  });

  test("a challenge, or a workshop without an account, is a gap and no calls", async () => {
    stubFetch(fixtureCloudControl);
    const challenge = await readAws({ run: run({ mode: "challenge" }), log: async () => {} });
    assert.equal(challenge.items.length, 0);
    assert.equal(challenge.gaps.length, 1);
    const none = await readAws({ run: run({ outputs: {} }), log: async () => {} });
    assert.match(none.gaps[0].detail, /no AWS account/);
    assert.equal(calls.length, 0);
  });
});

describe("eksToken", () => {
  test("presignUrl matches the presigned GET example in the S3 SigV4 documentation", () => {
    const url = presignUrl({
      method: "GET",
      host: "examplebucket.s3.amazonaws.com",
      path: "/test.txt",
      region: "us-east-1",
      service: "s3",
      credentials: { accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" },
      expiresSeconds: 86400,
      payloadHash: "UNSIGNED-PAYLOAD",
      now: new Date("2013-05-24T00:00:00Z"),
    });
    assert.match(url, /X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404$/);
  });

  test("is a presigned STS GetCallerIdentity URL signing x-k8s-aws-id, base64url and prefixed", () => {
    const token = eksToken(
      { accessKeyId: "ASIAX", secretAccessKey: "s", sessionToken: "session/token+" },
      "lab-ab12",
      new Date("2026-12-16T12:00:00Z"),
    );
    assert.ok(token.startsWith("k8s-aws-v1."));
    const encoded = token.slice("k8s-aws-v1.".length);
    assert.match(encoded, /^[A-Za-z0-9_-]+$/, "base64url without padding");
    const url = new URL(Buffer.from(encoded, "base64url").toString("utf8"));
    assert.equal(url.host, "sts.amazonaws.com");
    assert.equal(url.searchParams.get("Action"), "GetCallerIdentity");
    assert.equal(url.searchParams.get("Version"), "2011-06-15");
    assert.equal(url.searchParams.get("X-Amz-Algorithm"), "AWS4-HMAC-SHA256");
    assert.equal(url.searchParams.get("X-Amz-Credential"), "ASIAX/20261216/us-east-1/sts/aws4_request");
    assert.equal(url.searchParams.get("X-Amz-Date"), "20261216T120000Z");
    assert.equal(url.searchParams.get("X-Amz-Expires"), "60");
    assert.equal(url.searchParams.get("X-Amz-SignedHeaders"), "host;x-k8s-aws-id");
    assert.equal(url.searchParams.get("X-Amz-Security-Token"), "session/token+");
    assert.match(url.searchParams.get("X-Amz-Signature") ?? "", /^[0-9a-f]{64}$/);
  });

  test("awsCluster describes the cluster as the member role", async () => {
    stubFetch(fixtureCloudControl, () => ({
      status: 200,
      body: {
        cluster: { name: "lab-ab12", endpoint: "https://ABC.gr7.us-west-2.eks.amazonaws.com", certificateAuthority: { data: "LS0tQ0E=" } },
      },
    }));
    const conn = await awsCluster(run());
    assert.equal(conn?.cloud, "aws");
    assert.equal(conn?.server, "https://ABC.gr7.us-west-2.eks.amazonaws.com");
    assert.equal(conn?.certificateAuthorityData, "LS0tQ0E=");
    assert.ok(conn?.token?.startsWith("k8s-aws-v1."));
    assert.equal(calls.at(-1)?.url, `https://eks.${REGION}.amazonaws.com/clusters/lab-ab12`);
    const token = new URL(Buffer.from(conn!.token!.slice(11), "base64url").toString("utf8"));
    assert.equal(
      token.searchParams.get("X-Amz-Security-Token"),
      "memberSessionTokenExample",
      "signed with the member account's credentials",
    );
  });

  test("awsCluster is null with no cluster", async () => {
    stubFetch(fixtureCloudControl, () => ({ status: 404, body: { message: "No cluster found" } }));
    assert.equal(await awsCluster(run({ outputs: { aws_account_id: ACCOUNT } })), null);
    assert.equal(calls.length, 0);
    assert.equal(await awsCluster(run()), null);
  });
});

describe("applyAws", () => {
  const recipe = (desiredState: Record<string, unknown>, typeName = "AWS::SQS::Queue") => ({
    type: "cloud_control" as const,
    resources: [{ typeName, desiredState }],
  });

  test("finds another account's id wherever it is", () => {
    assert.deepEqual(foreignAccountIds({ a: `arn:aws:iam::${ACCOUNT}:role/x`, b: ["arn:aws:iam::999988887777:role/y"] }, ACCOUNT), [
      "999988887777",
    ]);
    assert.deepEqual(foreignAccountIds({ SourceAccount: 999988887777 }, ACCOUNT), ["999988887777"]);
    assert.deepEqual(foreignAccountIds({ "999988887777": "x" }, ACCOUNT), ["999988887777"]);
    assert.deepEqual(foreignAccountIds({ n: "1234567890123", v: "arn:aws:iam::aws:policy/ReadOnlyAccess" }, ACCOUNT), []);
  });

  test("refuses a recipe naming another account, before creating anything", async () => {
    stubFetch(fixtureCloudControl);
    const out = await applyAws(
      applyCtx(),
      recipe({ QueueName: "q", RedrivePolicy: { deadLetterTargetArn: "arn:aws:sqs:us-west-2:999988887777:dlq" } }),
    );
    assert.equal(out.ok, false);
    assert.match(out.ok ? "" : out.detail, /another AWS account \(999988887777\)/);
    assert.equal(calls.length, 0);
  });

  test("refuses placeholders that point at another account", async () => {
    stubFetch(fixtureCloudControl);
    const ctx = applyCtx();
    ctx.placeholders = { ...ctx.placeholders, aws_account_id: "999988887777" };
    const out = await applyAws(ctx, recipe({ QueueName: "q" }));
    assert.equal(out.ok, false);
    assert.equal(calls.length, 0);
  });

  test("refuses a placeholder the workshop has no value for, and a type that is not AWS's", async () => {
    stubFetch(fixtureCloudControl);
    const missing = await applyAws(applyCtx(), recipe({ ClusterName: "{{cluster_name}}" }, "AWS::ECS::Cluster"));
    assert.equal(missing.ok, false);
    assert.match(missing.ok ? "" : missing.detail, /\{\{cluster_name\}\}/);
    const foreignType = await applyAws(applyCtx(), recipe({}, "Acme::Thing::Widget"));
    assert.equal(foreignType.ok, false);
    assert.equal(calls.length, 0);
  });

  test("fills placeholders, creates, and polls until done", async () => {
    let polls = 0;
    stubFetch((target, body) => {
      if (target === "CreateResource") {
        return { status: 200, body: { ProgressEvent: { TypeName: body.TypeName, OperationStatus: "IN_PROGRESS", RequestToken: "req-1" } } };
      }
      if (target === "GetResourceRequestStatus") {
        assert.equal(body.RequestToken, "req-1");
        polls++;
        const done = polls >= 3;
        return {
          status: 200,
          body: {
            ProgressEvent: {
              OperationStatus: done ? "SUCCESS" : "IN_PROGRESS",
              RequestToken: "req-1",
              Identifier: done ? "orders-ab12" : undefined,
            },
          },
        };
      }
      return fixtureCloudControl(target, body);
    });
    const lines: string[] = [];
    const out = await applyAws(
      applyCtx(lines),
      recipe({ QueueName: "orders-{{suffix}}", Policy: { Resource: "arn:aws:sqs:{{aws_region}}:{{aws_account_id}}:orders-{{suffix}}" } }),
    );
    assert.deepEqual(out, { ok: true, detail: "1 created, 0 already there" });
    assert.equal(polls, 3);
    const create = calls.find((c) => c.target === "CreateResource");
    assert.deepEqual(JSON.parse(create?.body.DesiredState as string), {
      QueueName: "orders-ab12",
      Policy: { Resource: `arn:aws:sqs:${REGION}:${ACCOUNT}:orders-ab12` },
    });
    assert.match(create?.body.ClientToken as string, /^[0-9a-f]{64}$/);
    assert.deepEqual(lines, ["AWS: AWS::SQS::Queue orders-ab12 created"]);
  });

  test("counts AlreadyExists as done, from the progress event or the call itself", async () => {
    let n = 0;
    stubFetch((target) => {
      if (target !== "CreateResource") throw new Error(target);
      n++;
      if (n === 1)
        return {
          status: 200,
          body: { ProgressEvent: { OperationStatus: "FAILED", ErrorCode: "AlreadyExists", RequestToken: "r", StatusMessage: "exists" } },
        };
      return { status: 400, body: { __type: "com.amazon.cloudapiservice#AlreadyExistsException", Message: "exists" } };
    });
    const out = await applyAws(applyCtx(), {
      type: "cloud_control",
      resources: [
        { typeName: "AWS::S3::Bucket", desiredState: { BucketName: "a" } },
        { typeName: "AWS::S3::Bucket", desiredState: { BucketName: "b" } },
      ],
    });
    assert.deepEqual(out, { ok: true, detail: "0 created, 2 already there" });
  });

  test("returns AWS's error and stops at the first failure", async () => {
    stubFetch((target) => {
      if (target === "CreateResource")
        return { status: 200, body: { ProgressEvent: { OperationStatus: "IN_PROGRESS", RequestToken: "r" } } };
      return {
        status: 200,
        body: {
          ProgressEvent: { OperationStatus: "FAILED", RequestToken: "r", ErrorCode: "InvalidRequest", StatusMessage: "Invalid QueueName" },
        },
      };
    });
    const out = await applyAws(applyCtx(), {
      type: "cloud_control",
      resources: [
        { typeName: "AWS::SQS::Queue", desiredState: { QueueName: "bad name" } },
        { typeName: "AWS::SQS::Queue", desiredState: { QueueName: "never" } },
      ],
    });
    assert.deepEqual(out, { ok: false, detail: "AWS::SQS::Queue: InvalidRequest: Invalid QueueName" });
    assert.equal(calls.filter((c) => c.target === "CreateResource").length, 1);
  });
});

describe("the type list", () => {
  // Cloud Control lists AWS's own managed policies alongside the account's;
  // reading each of those (a live account had over a thousand) stalled a
  // workshop's starting point for half an hour.
  test("AWS-managed policies are skipped, the account's own are kept", () => {
    const policy = CLOUD_CONTROL_TYPES.find((t) => t.typeName === "AWS::IAM::ManagedPolicy")!;
    assert.equal(policy.skip?.("arn:aws:iam::aws:policy/AdministratorAccess", {}, "OrganizationAccountAccessRole"), true);
    assert.equal(policy.skip?.("arn:aws:iam::aws:policy/service-role/AWSLambdaRole", {}, "OrganizationAccountAccessRole"), true);
    assert.equal(policy.skip?.(`arn:aws:iam::${ACCOUNT}:policy/lab-read`, {}, "OrganizationAccountAccessRole"), false);
  });
});
