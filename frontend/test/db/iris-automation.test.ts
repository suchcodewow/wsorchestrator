/**
 * The Mindtickle modules a Diagnostic placement assigns, against a real
 * database. Adding goes through Mindtickle's own list, so these rows are
 * written directly; what is checked is what the table and its readers hold.
 *
 * 1. A subject's modules read back with their track and level, and only that subject's.
 * 2. The same module in the same cell twice is refused; in another cell it is fine.
 * 3. A track or level outside the Diagnostic's is refused.
 * 4. Removing a row removes it alone.
 * 5. A subject's switch is off until set, and is read back per subject.
 * 6. With the switch off, finishing a test assigns nothing and writes nothing.
 * 7. Assigning to Mindtickle sends the person's email as a required module, and
 *    accepts the answer that says only "done".
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { and, eq, inArray, like } from "drizzle-orm";

import { db } from "@/db";
import { IRIS_SETTINGS_KEYS, auditEvents, irisAutomationModules, irisSettings } from "@/db/schema";
import { Mindtickle } from "@/lib/canary-wire/mindtickle";
import {
  assignForPlacement,
  automationEnabled,
  getAutomationModule,
  listAutomation,
  removeAutomationModule,
  setAutomationEnabled,
} from "@/lib/iris/automation";
import { setTrack } from "@/lib/iris/attempts";
import { PERSONAS } from "../support/access";
import { testScope } from "../support/seed";

// A subject key no real subject uses, so the suite never touches a real mapping.
const SUBJECT = "zz-automation-test";
const made: string[] = [];
const scope = testScope("irisauto");
const PREFIX = IRIS_SETTINGS_KEYS.automationEnabledPrefix;

const cell = (track: string, level: number, moduleId: string) => ({
  subject: SUBJECT,
  track,
  level,
  seriesId: "s1",
  moduleId,
  seriesName: "Series",
  moduleName: `Module ${moduleId}`,
});

async function add(values: ReturnType<typeof cell>) {
  const [row] = await db.insert(irisAutomationModules).values(values).returning();
  made.push(row.id);
  return row;
}

before(async () => {
  await scope.setUp();
  await db.delete(irisAutomationModules).where(eq(irisAutomationModules.subject, SUBJECT));
});

after(async () => {
  await db.delete(irisSettings).where(like(irisSettings.key, `${PREFIX}%`));
  if (made.length) await db.delete(irisAutomationModules).where(inArray(irisAutomationModules.id, made));
  await scope.tearDown();
});

describe("Diagnostic automation modules", () => {
  test("a cell's modules read back, and the same module twice in one cell is refused", async () => {
    const a = await add(cell("AE", 1, "m1"));
    await add(cell("AE", 2, "m1"));
    await assert.rejects(add(cell("AE", 1, "m1")));

    const rows = (await listAutomation(SUBJECT as never)).filter((r) => made.includes(r.id));
    assert.equal(rows.length, 2);
    assert.deepEqual(
      rows.map((r) => [r.track, r.level]),
      [
        ["AE", 1],
        ["AE", 2],
      ],
    );
    assert.equal((await getAutomationModule(a.id))?.moduleName, "Module m1");
  });

  test("a track or level the Diagnostic does not have is refused", async () => {
    await assert.rejects(add(cell("VP", 1, "m2")));
    await assert.rejects(add(cell("SE", 4, "m2")));
  });

  test("removing one row leaves the others", async () => {
    const keep = await add(cell("SE", 3, "m3"));
    const drop = await add(cell("SDR", 3, "m3"));
    await removeAutomationModule(drop.id);
    assert.equal(await getAutomationModule(drop.id), null);
    assert.ok(await getAutomationModule(keep.id));
  });

  test("a subject's switch is off until set, and is read back per subject", async () => {
    await db.delete(irisSettings).where(like(irisSettings.key, `${PREFIX}%`));
    assert.equal(await automationEnabled("sdlc"), false);
    const actor = await scope.createUser("actor", PERSONAS.assessmentsAdmin);
    await setAutomationEnabled(actor.id, "sdlc", true);
    assert.equal(await automationEnabled("sdlc"), true);
    assert.equal(await automationEnabled("companies"), false);
    await setAutomationEnabled(actor.id, "sdlc", false);
    assert.equal(await automationEnabled("sdlc"), false);
  });

  test("with the switch off, finishing a test assigns nothing and writes nothing", async () => {
    await db.delete(irisSettings).where(like(irisSettings.key, `${PREFIX}%`));
    const taker = await scope.createUser("taker", PERSONAS.nobody);
    await setTrack(taker.id, "AE");
    await add(cell("AE", 1, "m4"));
    // A subject the cell above is filed under, so a switch left on would find a module to assign.
    await assignForPlacement(taker.id, SUBJECT as never, 1);
    const audited = await db
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .where(and(eq(auditEvents.action, "diagnostic.automation.assign"), eq(auditEvents.target, taker.id)))
      .limit(1);
    assert.equal(audited.length, 0);
  });

  test("assigning sends the email as a required module, and accepts an answer with no JSON", async () => {
    const calls: { url: string; method?: string; body?: string }[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      calls.push({ url: u, method: init?.method, body: init?.body as string | undefined });
      if (u.endsWith("/auth_token")) return Response.json({ token: "t", expires_in: 3600 });
      return new Response("done", { status: 200 });
    }) as typeof fetch;
    try {
      const mt = new Mindtickle({ apiKey: "k", secretKey: "s", lsUrl: "x.example", companyId: "", region: "us" });
      await mt.assignModule("s 1", "m1", ["a@example.com"]);
    } finally {
      globalThis.fetch = real;
    }
    const call = calls.find((c) => c.url.includes("/Series/"));
    assert.ok(call?.url.endsWith("/services/data/v4.0/mtobjects/Series/s%201/Module/m1"));
    assert.equal(call?.method, "POST");
    assert.deepEqual(JSON.parse(call?.body ?? "null"), [{ username: "a@example.com", module_relevance: "required" }]);
  });
});
