import crypto from "node:crypto";

/**
 * Just enough of the AWS API for the routine checks: proving the orchestrator's
 * key works, that it can still assume into a member account, and how close the
 * organization is to its account quota.
 *
 * Everything that builds in AWS goes through Terraform, which brings its own
 * client, so the runner has never needed an SDK; these few read-only calls do
 * not justify one. Signature Version 4 is short and fully specified, and
 * `aws.test.ts` holds this signer to AWS's own published examples.
 */

export type AwsCredentials = {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
};

/** The orchestrator's own key, as the aws provider reads it. */
export function envCredentials(env: NodeJS.ProcessEnv = process.env): AwsCredentials | null {
  const accessKeyId = env.AWS_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.AWS_SECRET_ACCESS_KEY?.trim();
  if (!accessKeyId || !secretAccessKey) return null;
  return { accessKeyId, secretAccessKey, ...(env.AWS_SESSION_TOKEN ? { sessionToken: env.AWS_SESSION_TOKEN } : {}) };
}

const sha256 = (data: string) => crypto.createHash("sha256").update(data, "utf8").digest("hex");
const hmac = (key: crypto.BinaryLike, data: string) => crypto.createHmac("sha256", key).update(data, "utf8").digest();

/** RFC 3986 encoding, which is what SigV4 means by "URI-encode". */
function uriEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export type SignInput = {
  method: "GET" | "POST";
  host: string;
  path?: string;
  query?: Record<string, string>;
  headers?: Record<string, string>;
  body?: string;
  region: string;
  service: string;
  credentials: AwsCredentials;
  /** Injectable for the published test vectors. */
  now?: Date;
};

/**
 * The headers a SigV4-signed request needs: every header given, plus
 * `x-amz-date`, the session token if there is one, and `Authorization`.
 */
export function signRequest(input: SignInput): Record<string, string> {
  const now = input.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const date = amzDate.slice(0, 8);

  const headers: Record<string, string> = { ...(input.headers ?? {}), host: input.host, "x-amz-date": amzDate };
  if (input.credentials.sessionToken) headers["x-amz-security-token"] = input.credentials.sessionToken;

  const names = Object.keys(headers)
    .map((h) => h.toLowerCase())
    .sort();
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const canonicalHeaders = names.map((n) => `${n}:${lower[n].trim().replace(/\s+/g, " ")}\n`).join("");
  const signedHeaders = names.join(";");

  const canonicalQuery = Object.entries(input.query ?? {})
    .map(([k, v]) => [uriEncode(k), uriEncode(v)])
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");

  const path = (input.path ?? "/")
    .split("/")
    .map((segment) => uriEncode(decodeURIComponent(segment)))
    .join("/");

  const canonicalRequest = [input.method, path, canonicalQuery, canonicalHeaders, signedHeaders, sha256(input.body ?? "")].join("\n");

  const scope = `${date}/${input.region}/${input.service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256(canonicalRequest)].join("\n");

  const kDate = hmac(`AWS4${input.credentials.secretAccessKey}`, date);
  const kRegion = hmac(kDate, input.region);
  const kService = hmac(kRegion, input.service);
  const kSigning = hmac(kService, "aws4_request");
  const signature = crypto.createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");

  const { host: _host, ...rest } = headers;
  return {
    ...rest,
    Authorization: `AWS4-HMAC-SHA256 Credential=${input.credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

/** An AWS answer, status and body, for the caller to read. */
export type AwsReply = { status: number; body: string };

async function send(input: Omit<SignInput, "now">): Promise<AwsReply> {
  const headers = signRequest(input);
  const qs = new URLSearchParams(input.query ?? {}).toString();
  const res = await fetch(`https://${input.host}${input.path ?? "/"}${qs ? `?${qs}` : ""}`, {
    method: input.method,
    headers,
    body: input.body,
    signal: AbortSignal.timeout(30_000),
  });
  return { status: res.status, body: await res.text() };
}

/** STS's query API, which every call below that is not a JSON service uses. */
function sts(credentials: AwsCredentials, params: Record<string, string>): Promise<AwsReply> {
  return send({
    method: "POST",
    host: "sts.amazonaws.com",
    region: "us-east-1",
    service: "sts",
    credentials,
    headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
    body: new URLSearchParams({ ...params, Version: "2011-06-15" }).toString(),
  });
}

/** A JSON 1.1 service in us-east-1: Organizations and Service Quotas both are. */
function jsonService(credentials: AwsCredentials, service: string, host: string, target: string, payload: unknown): Promise<AwsReply> {
  return send({
    method: "POST",
    host,
    region: "us-east-1",
    service,
    credentials,
    headers: { "content-type": "application/x-amz-json-1.1", "x-amz-target": target },
    body: JSON.stringify(payload),
  });
}

/** A tag's text out of an STS XML reply. */
function xmlValue(xml: string, tag: string): string | undefined {
  return new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml)?.[1];
}

/** AWS's own error code and message, from either reply shape. */
export function awsErrorOf(reply: AwsReply): string {
  const code = xmlValue(reply.body, "Code");
  if (code) return `${code}: ${xmlValue(reply.body, "Message") ?? ""}`.trim();
  try {
    const json = JSON.parse(reply.body) as { __type?: string; message?: string; Message?: string };
    const type = json.__type?.split("#").pop();
    if (type) return `${type}: ${json.message ?? json.Message ?? ""}`.trim();
  } catch {
    // Not JSON: fall through to the raw body.
  }
  return `HTTP ${reply.status}: ${reply.body.slice(0, 200)}`;
}

/** Who these credentials are, or AWS's refusal. */
export async function callerIdentity(credentials: AwsCredentials): Promise<{ ok: true; arn: string } | { ok: false; reply: AwsReply }> {
  const reply = await sts(credentials, { Action: "GetCallerIdentity" });
  const arn = reply.status === 200 ? xmlValue(reply.body, "Arn") : undefined;
  return arn ? { ok: true, arn } : { ok: false, reply };
}

/** Assume a role for fifteen minutes, which is all a check needs, and drop the result. */
export async function assumeRole(credentials: AwsCredentials, roleArn: string): Promise<{ ok: true } | { ok: false; reply: AwsReply }> {
  const reply = await sts(credentials, {
    Action: "AssumeRole",
    RoleArn: roleArn,
    RoleSessionName: "workshop-routine-check",
    DurationSeconds: "900",
  });
  return reply.status === 200 && reply.body.includes("<AccessKeyId>") ? { ok: true } : { ok: false, reply };
}

/**
 * Every account in the organization by status. A closed account stays in the
 * organization, SUSPENDED, for about ninety days, and counts against the
 * account quota for all of them — which is how a busy month of workshops runs
 * the organization out of accounts without anyone creating more than usual.
 */
export async function organizationAccounts(
  credentials: AwsCredentials,
): Promise<{ ok: true; byStatus: Record<string, number> } | { ok: false; reply: AwsReply }> {
  const byStatus: Record<string, number> = {};
  let token: string | undefined;
  for (let page = 0; page < 50; page++) {
    const reply = await jsonService(
      credentials,
      "organizations",
      "organizations.us-east-1.amazonaws.com",
      "AWSOrganizationsV20161128.ListAccounts",
      token ? { NextToken: token } : {},
    );
    if (reply.status !== 200) return { ok: false, reply };
    const json = JSON.parse(reply.body) as { Accounts?: { Status?: string }[]; NextToken?: string };
    for (const a of json.Accounts ?? []) byStatus[a.Status ?? "UNKNOWN"] = (byStatus[a.Status ?? "UNKNOWN"] ?? 0) + 1;
    token = json.NextToken;
    if (!token) break;
  }
  return { ok: true, byStatus };
}

/** The organization's account quota (`L-29A0C5DF`), or AWS's refusal. */
export async function accountQuota(credentials: AwsCredentials): Promise<{ ok: true; value: number } | { ok: false; reply: AwsReply }> {
  const reply = await jsonService(
    credentials,
    "servicequotas",
    "servicequotas.us-east-1.amazonaws.com",
    "ServiceQuotasV20190624.GetServiceQuota",
    {
      ServiceCode: "organizations",
      QuotaCode: "L-29A0C5DF",
    },
  );
  if (reply.status !== 200) return { ok: false, reply };
  const value = (JSON.parse(reply.body) as { Quota?: { Value?: number } }).Quota?.Value;
  return typeof value === "number" ? { ok: true, value } : { ok: false, reply };
}
