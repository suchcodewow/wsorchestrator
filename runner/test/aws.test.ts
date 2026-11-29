/**
 * The SigV4 signer against AWS's own published examples. A signer that is
 * subtly wrong fails every call it makes with SignatureDoesNotMatch, which the
 * routine checks would report as the orchestrator's key having stopped working
 * — so it is pinned to answers AWS wrote down, not to its own output.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { awsErrorOf, envCredentials, planAccountClose, signRequest, type OrgAccount } from "../src/aws.js";

/** The credentials every AWS signing example uses. */
const EXAMPLE = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };
const AT = new Date("2015-08-30T12:36:00Z");

describe("signRequest", () => {
  test("matches the get-vanilla case of the SigV4 test suite", () => {
    const headers = signRequest({
      method: "GET",
      host: "example.amazonaws.com",
      region: "us-east-1",
      service: "service",
      credentials: EXAMPLE,
      now: AT,
    });
    assert.equal(
      headers.Authorization,
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, " +
        "SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
    );
    assert.equal(headers["x-amz-date"], "20150830T123600Z");
  });

  test("matches the IAM ListUsers example from the SigV4 documentation", () => {
    const headers = signRequest({
      method: "GET",
      host: "iam.amazonaws.com",
      query: { Action: "ListUsers", Version: "2010-05-08" },
      headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
      region: "us-east-1",
      service: "iam",
      credentials: EXAMPLE,
      now: AT,
    });
    assert.match(headers.Authorization, /SignedHeaders=content-type;host;x-amz-date, /);
    assert.match(headers.Authorization, /Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7$/);
  });

  test("signs the session token when there is one", () => {
    const headers = signRequest({
      method: "POST",
      host: "sts.amazonaws.com",
      body: "Action=GetCallerIdentity&Version=2011-06-15",
      region: "us-east-1",
      service: "sts",
      credentials: { ...EXAMPLE, sessionToken: "token" },
      now: AT,
    });
    assert.equal(headers["x-amz-security-token"], "token");
    assert.match(headers.Authorization, /SignedHeaders=host;x-amz-date;x-amz-security-token,/);
  });
});

describe("envCredentials", () => {
  test("reads the provider's variables, and nothing when they are absent", () => {
    assert.deepEqual(envCredentials({ AWS_ACCESS_KEY_ID: "a", AWS_SECRET_ACCESS_KEY: "b" }), { accessKeyId: "a", secretAccessKey: "b" });
    assert.equal(envCredentials({}), null);
    assert.equal(envCredentials({ AWS_ACCESS_KEY_ID: "a" }), null);
  });
});

describe("awsErrorOf", () => {
  test("reads STS's XML and the JSON services' __type", () => {
    assert.equal(
      awsErrorOf({
        status: 403,
        body: "<ErrorResponse><Error><Code>InvalidClientTokenId</Code><Message>bad</Message></Error></ErrorResponse>",
      }),
      "InvalidClientTokenId: bad",
    );
    assert.equal(
      awsErrorOf({ status: 400, body: '{"__type":"com.amazonaws#AccessDeniedException","message":"no"}' }),
      "AccessDeniedException: no",
    );
    assert.match(awsErrorOf({ status: 502, body: "<html>" }), /^HTTP 502/);
  });
});

/**
 * Closing a run's member account is the whole AWS teardown, and closing the
 * wrong account cannot be taken back, so what gets closed is decided here and
 * pinned.
 */
describe("planAccountClose", () => {
  const NAME = "ws-november-2026-int-57687d";
  const accounts: OrgAccount[] = [
    { id: "654129064688", name: "management", status: "ACTIVE" },
    { id: "164980860285", name: NAME, status: "ACTIVE" },
    { id: "577331852365", name: "ws-aws-cardinal-8cfff1", status: "SUSPENDED" },
    { id: "111111111111", name: "ws-pending-aaaaaa", status: "PENDING_CLOSURE" },
  ];

  test("closes the run's active account, found by name", () => {
    assert.deepEqual(planAccountClose(accounts, { name: NAME }), { action: "close", id: "164980860285" });
  });

  test("closes it by recorded id when the name matches", () => {
    assert.deepEqual(planAccountClose(accounts, { name: NAME, id: "164980860285" }), { action: "close", id: "164980860285" });
  });

  test("an account already suspended or closing is done", () => {
    // The two runs whose accounts were suspended failed every destroy on a 403:
    // a closed account cannot be assumed into. There is nothing left to do.
    assert.deepEqual(planAccountClose(accounts, { name: "ws-aws-cardinal-8cfff1" }), {
      action: "closed",
      id: "577331852365",
      status: "SUSPENDED",
    });
    assert.equal(planAccountClose(accounts, { name: "ws-pending-aaaaaa" }).action, "closed");
  });

  test("an account that does not exist is nothing to close", () => {
    assert.deepEqual(planAccountClose(accounts, { name: "ws-never-built-bbbbbb" }), { action: "absent" });
  });

  test("refuses a recorded id that names another account", () => {
    assert.throws(() => planAccountClose(accounts, { name: NAME, id: "577331852365" }), /not this run's/);
  });

  test("refuses the orchestrator's own account", () => {
    const mine: OrgAccount[] = [{ id: "654129064688", name: NAME, status: "ACTIVE" }];
    assert.throws(() => planAccountClose(mine, { name: NAME, callerAccountId: "654129064688" }), /orchestrator signs in to/);
  });
});
