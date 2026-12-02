/**
 * Rosters built from rule groups, against a real database.
 *
 * Creating an event that follows a rule group puts everyone the group matches
 * on its roster, each on the tracks whose own rules they meet; changing the
 * group takes off whom it no longer matches; someone who leaves the company
 * is marked left rather than removed.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { asc, eq } from "drizzle-orm";

import { db } from "@/db";
import { employees, eventRoster, eventRosterTracks } from "@/db/schema";
import { createEvent, eventInputSchema, eventTracksOf } from "@/lib/events/events";
import { ruleGroupInputSchema } from "@/lib/events/fields";
import { createRuleGroup, updateRuleGroup } from "@/lib/events/rule-groups";
import { markLeavers } from "@/lib/events/roster";
import { PERSONAS } from "../support/access";
import { testScope } from "../support/seed";

const scope = testScope("evroster");

before(() => scope.setUp());
after(() => scope.tearDown());

const people = (name: string, emails: string[]) =>
  ruleGroupInputSchema.parse({ name, rules: [{ id: "r1", field: "email", operator: "is", values: emails }] });

async function group(actorId: string, name: string, emails: string[]) {
  const made = await createRuleGroup(actorId, people(name, emails));
  assert.ok(made.ok, JSON.stringify(made));
  return made.id;
}

/** Each roster entry as `email: source, tracks`, sorted, so a whole roster compares at once. */
async function rosterOf(eventId: string, trackNames: Map<string, string>) {
  const rows = await db
    .select({ id: eventRoster.id, email: eventRoster.email, source: eventRoster.source, left: eventRoster.left })
    .from(eventRoster)
    .where(eq(eventRoster.eventId, eventId))
    .orderBy(asc(eventRoster.email));
  const out: string[] = [];
  for (const r of rows) {
    const tracks = await db
      .select({ trackId: eventRosterTracks.trackId })
      .from(eventRosterTracks)
      .where(eq(eventRosterTracks.rosterId, r.id));
    const names = tracks.map((t) => trackNames.get(t.trackId)!).sort();
    out.push(`${r.email}: ${r.source}${r.left ? " left" : ""}, ${names.join("+")}`);
  }
  return out;
}

describe("a roster from rules", () => {
  test("follows its rule group and each track's own, drops whom the group stops matching, and marks leavers", async () => {
    const admin = await scope.createUser("admin", PERSONAS.eventsAdmin);
    const ana = await scope.createEmployee("ana");
    const ben = await scope.createEmployee("ben");
    const everyone = await group(admin.id, `${scope}-everyone`, [ana, ben]);
    const anaOnly = await group(admin.id, `${scope}-ana`, [ana]);

    const created = await createEvent(
      admin.id,
      eventInputSchema.parse({
        name: "Rules",
        ruleGroupId: everyone,
        tracks: [
          { name: "Main", startDate: "2026-12-15", endDate: "2026-12-16" },
          { name: "Breakout", startDate: "2026-12-16", endDate: "2026-12-16", ruleGroupId: anaOnly },
        ],
      }),
    );
    assert.ok(created.ok, JSON.stringify(created));
    const names = new Map((await eventTracksOf(created.id)).map((t) => [t.id, t.name]));

    assert.deepEqual(await rosterOf(created.id, names), [`${ana}: rule, Breakout+Main`, `${ben}: rule, Main`]);

    assert.ok((await updateRuleGroup(everyone, { rules: people("x", [ben]).rules })).ok);
    assert.deepEqual(await rosterOf(created.id, names), [`${ben}: rule, Main`]);

    await db.update(employees).set({ active: false }).where(eq(employees.email, ben));
    await markLeavers(created.id);
    assert.deepEqual(await rosterOf(created.id, names), [`${ben}: rule left, Main`]);
  });
});
