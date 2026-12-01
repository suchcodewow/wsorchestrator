/**
 * The Workday sync end to end against the database, with Workday's two
 * endpoints stubbed: a token exchange, then the report. It stores workers by
 * email, marks anyone the report drops as inactive, logs every run, and
 * leaves HiBob's `employees` alone.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { gte, inArray, sql } from "drizzle-orm";

import { db } from "@/db";
import { employees, workdayEmployees, workdaySyncRuns } from "@/db/schema";
import { listWorkdayEmployees, listWorkdaySyncRuns, syncWorkdayEmployees, workdayEmployeeSummary } from "@/lib/evals/workday";
import { WORKDAY_EMPLOYEE_LIST, WORKDAY_SYNC_LIST } from "@/lib/list-specs";

const A = "wo-test-workday-a@example.test";
const B = "wo-test-workday-b@example.test";
const C = "wo-test-workday-c@example.test";
const MINE = [A, B, C];

const startedAt = new Date();
const realFetch = globalThis.fetch;
let entries: unknown[] = [];
let tokenStatus = 200;
const seen: { url: string; auth: string | null; body: string }[] = [];
const ENV = ["WORKDAY_TOKEN_URL", "WORKDAY_REPORT_URL", "WORKDAY_CLIENT_ID", "WORKDAY_CLIENT_SECRET", "WORKDAY_REFRESH_TOKEN"] as const;
const savedEnv = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));

function configure() {
  process.env.WORKDAY_TOKEN_URL = "https://wd.example.test/token";
  process.env.WORKDAY_REPORT_URL = "https://wd.example.test/report?format=json";
  process.env.WORKDAY_CLIENT_ID = "client";
  process.env.WORKDAY_CLIENT_SECRET = "secret";
  process.env.WORKDAY_REFRESH_TOKEN = "refresh";
}

before(() => {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    seen.push({
      url,
      auth: new Headers(init?.headers).get("authorization"),
      body: init?.body ? String(init.body) : "",
    });
    if (url.endsWith("/token")) {
      return tokenStatus === 200 ? Response.json({ access_token: "tok" }) : new Response("no", { status: tokenStatus });
    }
    return Response.json({ Report_Entry: entries });
  }) as typeof fetch;
});

after(async () => {
  globalThis.fetch = realFetch;
  for (const k of ENV) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  await db.delete(workdayEmployees).where(inArray(workdayEmployees.email, MINE));
  // The runs this suite logged, and no one else's.
  await db.delete(workdaySyncRuns).where(gte(workdaySyncRuns.startedAt, startedAt));
});

const row = (email: string, title: string) => ({ "Email_-_Work": email, Full_Name: title, businessTitle: title, Worker_Type: "Employee" });

describe("Workday sync", () => {
  test("without credentials it fails and says so in the log", async () => {
    for (const k of ENV) delete process.env[k];
    const result = await syncWorkdayEmployees("manual", null);
    assert.equal(result.ok, false);
    assert.equal(!result.ok && result.error, "not_configured");
    const log = await listWorkdaySyncRuns({ q: "not configured", sort: WORKDAY_SYNC_LIST.sort, dir: WORKDAY_SYNC_LIST.dir, page: 1 });
    assert.equal(log.rows[0]?.status, "failed");
  });

  test("a refused token is rejected, not stored", async () => {
    configure();
    tokenStatus = 401;
    const result = await syncWorkdayEmployees("manual", null);
    assert.equal(!result.ok && result.error, "rejected");
    tokenStatus = 200;
  });

  test("stores each worker by email, skipping repeats and workers with no email", async () => {
    configure();
    entries = [row(A, "Engineer"), row(B.toUpperCase(), "Seller"), row(B, "Seller again"), { Full_Name: "No Email" }];
    const before = await db.select({ n: sql<number>`count(*)::int` }).from(employees);
    const result = await syncWorkdayEmployees("manual", null);
    assert.deepEqual(result.ok && [result.count, result.skipped], [2, 2]);

    const token = seen.find((s) => s.url.endsWith("/token"));
    assert.equal(token?.auth, `Basic ${Buffer.from("client:secret").toString("base64")}`);
    assert.match(token?.body ?? "", /grant_type=refresh_token/);
    assert.equal(seen.at(-1)?.auth, "Bearer tok");

    const page = await listWorkdayEmployees({
      q: "wo-test-workday",
      sort: WORKDAY_EMPLOYEE_LIST.sort,
      dir: WORKDAY_EMPLOYEE_LIST.dir,
      page: 1,
    });
    assert.deepEqual(page.rows.map((r) => r.email).sort(), [A, B]);
    assert.equal((await workdayEmployeeSummary()).count >= 2, true);
    // HiBob's table is untouched.
    const after = await db.select({ n: sql<number>`count(*)::int` }).from(employees);
    assert.equal(after[0]?.n, before[0]?.n);
  });

  test("a worker the report drops is marked inactive and listed no more; one that returns is active again", async () => {
    configure();
    entries = [row(A, "Engineer, promoted"), row(C, "New hire")];
    assert.equal((await syncWorkdayEmployees("manual", null)).ok, true);
    const list = async () =>
      (await listWorkdayEmployees({ q: "wo-test-workday", sort: WORKDAY_EMPLOYEE_LIST.sort, dir: WORKDAY_EMPLOYEE_LIST.dir, page: 1 }))
        .rows;
    const rows = await list();
    assert.deepEqual(rows.map((r) => r.email).sort(), [A, C]);
    assert.equal(rows.find((r) => r.email === A)?.title, "Engineer, promoted");
    const [gone] = await db
      .select()
      .from(workdayEmployees)
      .where(inArray(workdayEmployees.email, [B]));
    assert.equal(gone?.active, false);

    entries = [row(B, "Back"), row(A, "Engineer"), row(C, "New hire")];
    assert.equal((await syncWorkdayEmployees("manual", null)).ok, true);
    assert.deepEqual((await list()).map((r) => r.email).sort(), [A, B, C]);
  });

  test("a report with no Report_Entry list is a bad response and keeps what was stored", async () => {
    configure();
    entries = undefined as unknown as unknown[];
    const result = await syncWorkdayEmployees("manual", null);
    assert.equal(!result.ok && result.error, "bad_response");
    const rows = await db.select().from(workdayEmployees).where(inArray(workdayEmployees.email, MINE));
    assert.equal(rows.filter((r) => r.active).length, 3);
  });
});
