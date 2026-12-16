/**
 * What happens to access when HiBob stops sending someone, against a real
 * database. They lose roles, sessions, tokens and places on staff and
 * facilitator lists once the grace period has passed; the employee row and
 * everything about their bootcamp history stays.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { eq, inArray } from "drizzle-orm";

import { db } from "@/db";
import { additionalStaff, apiTokens, employees, EVALS_SETTINGS_KEYS, evalsSettings, events, sessions } from "@/db/schema";
import { LEAVER_GRACE_DAYS, removeLeaverAccess } from "@/lib/evals/leavers";
import { PERSONAS } from "../support/access";
import { TEST_EMAIL_DOMAIN } from "../support/db";
import { createSession, readRoles, testScope } from "../support/seed";

const scope = testScope("leavers");
const NOW = new Date("2026-12-16T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const hibob = { id: 1 };

let savedFacilitators: string | undefined;
let eventId: string;

async function employee(key: string, email: string, over: Partial<typeof employees.$inferInsert>) {
  await db
    .insert(employees)
    .values({
      id: `wo_test_leavers_${key}`,
      email,
      fullName: key,
      raw: hibob,
      active: false,
      importedAt: new Date(NOW.getTime() - 10 * DAY),
      ...over,
    })
    .onConflictDoNothing();
}

before(async () => {
  await scope.setUp();
  const [saved] = await db.select().from(evalsSettings).where(eq(evalsSettings.key, EVALS_SETTINGS_KEYS.meetingFacilitators));
  savedFacilitators = saved?.value;
  const [event] = await db.insert(events).values({ name: "Leavers event", startDate: "2027-01-10" }).returning({ id: events.id });
  eventId = event!.id;
});

after(async () => {
  await db.delete(events).where(eq(events.id, eventId));
  await db.delete(employees).where(
    inArray(
      employees.id,
      ["gone", "recent", "history", "back"].map((k) => `wo_test_leavers_${k}`),
    ),
  );
  if (savedFacilitators === undefined) await db.delete(evalsSettings).where(eq(evalsSettings.key, EVALS_SETTINGS_KEYS.meetingFacilitators));
  else
    await db.update(evalsSettings).set({ value: savedFacilitators }).where(eq(evalsSettings.key, EVALS_SETTINGS_KEYS.meetingFacilitators));
  await scope.tearDown();
});

describe("removing a leaver's access", () => {
  test("takes roles, sessions, tokens and list places from someone gone past the grace period, and keeps their employee row", async () => {
    const gone = await scope.createUser("gone", { ...PERSONAS.bothAdmins, platform: true });
    const recent = await scope.createUser("recent", PERSONAS.bothAdmins);
    const history = await scope.createUser("history", PERSONAS.bothAdmins);
    const back = await scope.createUser("back", PERSONAS.bothAdmins);
    await employee("gone", gone.email, {});
    // Gone for less than the grace period: a HiBob run that dropped them by mistake may still be put right.
    await employee("recent", recent.email, { importedAt: new Date(NOW.getTime() - (LEAVER_GRACE_DAYS - 1) * DAY) });
    // Added by the old bootcamp history, never sent by HiBob.
    await employee("history", history.email, { raw: {} });
    // Sent again since.
    await employee("back", back.email, { active: true });

    for (const u of [gone, recent, history, back]) await createSession(u.id);
    const [token] = await db
      .insert(apiTokens)
      .values({ userId: gone.id, name: "t", prefix: `wo_test_leavers_${Date.now()}`, tokenHash: "x" })
      .returning({ id: apiTokens.id });
    await db.insert(additionalStaff).values([
      { eventId, email: gone.email, level: "edit" },
      { eventId, email: recent.email, level: "edit" },
    ]);
    const facilitators = [
      { email: gone.email, fullName: "Gone" },
      { email: recent.email, fullName: "Recent" },
    ];
    await db
      .insert(evalsSettings)
      .values({ key: EVALS_SETTINGS_KEYS.meetingFacilitators, value: JSON.stringify(facilitators) })
      .onConflictDoUpdate({ target: evalsSettings.key, set: { value: JSON.stringify(facilitators) } });

    const done = await removeLeaverAccess(NOW);
    assert.ok(done.rolesRemoved.includes(gone.email));
    assert.ok(!done.rolesRemoved.includes(recent.email));

    assert.deepEqual(await readRoles(gone.id).then((r) => [r.workshop, r.training, r.assessments, r.events, r.platform]), [
      "none",
      null,
      null,
      null,
      false,
    ]);
    for (const u of [recent, history, back]) assert.notEqual((await readRoles(u.id)).training, null, `${u.email} keeps their roles`);

    const left = await db
      .select({ userId: sessions.userId })
      .from(sessions)
      .where(inArray(sessions.userId, [gone.id, recent.id, history.id, back.id]));
    assert.deepEqual(left.map((s) => s.userId).sort(), [recent.id, history.id, back.id].sort());
    const [revoked] = await db.select().from(apiTokens).where(eq(apiTokens.id, token!.id));
    assert.ok(revoked!.revokedAt);

    const staff = await db.select({ email: additionalStaff.email }).from(additionalStaff).where(eq(additionalStaff.eventId, eventId));
    assert.deepEqual(
      staff.map((s) => s.email),
      [recent.email],
    );
    const [setting] = await db.select().from(evalsSettings).where(eq(evalsSettings.key, EVALS_SETTINGS_KEYS.meetingFacilitators));
    assert.deepEqual(JSON.parse(setting!.value), [{ email: recent.email, fullName: "Recent" }]);

    const [row] = await db.select().from(employees).where(eq(employees.id, "wo_test_leavers_gone"));
    assert.equal(row?.active, false, "the employee row stays");
  });

  test("a second run finds nothing more to do", async () => {
    const again = await removeLeaverAccess(NOW);
    assert.deepEqual([again.sessionsEnded, again.tokensRevoked, again.facilitatorsRemoved.length, again.staffRemoved], [0, 0, 0, 0]);
    assert.ok(!again.rolesRemoved.some((e) => e.endsWith(`@${TEST_EMAIL_DOMAIN}`) && e.startsWith("leavers_gone")));
  });
});
