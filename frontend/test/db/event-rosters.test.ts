/**
 * Rosters built from rule groups, against a real database.
 *
 * Creating an event that follows a rule group puts everyone the group matches
 * on its roster, each on the tracks whose own rules they meet; changing the
 * group takes off whom it no longer matches; someone who leaves the company
 * is marked left rather than removed.
 *
 * An event's groups sit in three spaces. Ignored beats the other two, and
 * Required beats Optional; someone added by hand keeps the space picked for
 * them whatever the rules say. A required person who declines gives a reason,
 * and the roster narrows to the required who have declined.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { asc, eq } from "drizzle-orm";

import { db } from "@/db";
import { employees, eventRoster, eventRosterTracks, events } from "@/db/schema";
import { createEvent, eventInputSchema, eventTracksOf, getEvent, updateEvent } from "@/lib/events/events";
import { ruleGroupInputSchema } from "@/lib/events/fields";
import { createRuleGroup, updateRuleGroup } from "@/lib/events/rule-groups";
import {
  addEmployee,
  listRoster,
  markLeavers,
  previewRosterChanges,
  refreshRoster,
  rosterCounts,
  updateRosterEntry,
  type RosterFilter,
} from "@/lib/events/roster";
import { myRsvp, saveAttendance, saveRsvp, setRsvpOpen } from "@/lib/events/rsvp";
import { EVENT_ROSTER_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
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
        rosterSpaces: { required: [everyone] },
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

/** Who a filter of the roster shows, as `email: space`, with the reason of anyone who declined. */
async function shown(eventId: string, filter: RosterFilter) {
  const page = await listRoster(eventId, parseListQuery(new URLSearchParams("sort=email"), EVENT_ROSTER_LIST), filter);
  return page.rows.map((r) => `${r.email}: ${r.attendance}${r.declineReason ? ` (${r.declineReason})` : ""}`);
}

describe("a roster's three spaces", () => {
  let eventId: string;
  let adminId: string;
  let ana: string;
  let ben: string;
  let cal: string;
  let dee: string;
  let required: string;
  let optional: string;
  let ignored: string;

  before(async () => {
    const admin = await scope.createUser("spaces", PERSONAS.eventsAdmin);
    adminId = admin.id;
    [ana, ben, cal, dee] = await Promise.all(["s-ana", "s-ben", "s-cal", "s-dee"].map((n) => scope.createEmployee(n)));
    required = await group(admin.id, `${scope}-required`, [ana, ben]);
    optional = await group(admin.id, `${scope}-optional`, [ben, cal, dee]);
    ignored = await group(admin.id, `${scope}-ignored`, [dee]);
    const created = await createEvent(
      admin.id,
      eventInputSchema.parse({
        name: "Spaces",
        rosterSpaces: { required: [required], optional: [optional], ignored: [ignored] },
        tracks: [{ name: "Main", startDate: "2027-02-08", endDate: "2027-02-11" }],
      }),
    );
    assert.ok(created.ok, JSON.stringify(created));
    eventId = created.id;
  });
  after(async () => {
    await db.delete(events).where(eq(events.id, eventId));
  });

  test("Ignored beats Optional, and Required beats Optional", async () => {
    assert.deepEqual(await shown(eventId, "in"), [`${ana}: required`, `${ben}: required`, `${cal}: optional`]);
    const spaces = (await getEvent(eventId))!.rosterSpaces;
    assert.deepEqual(
      [spaces.required.map((g) => g.id), spaces.optional.map((g) => g.id), spaces.ignored.map((g) => g.id)],
      [[required], [optional], [ignored]],
    );
  });

  test("refuses a group in two spaces", () => {
    const parsed = eventInputSchema.safeParse({
      name: "Twice",
      rosterSpaces: { required: [required], optional: [required] },
      tracks: [{ name: "Main", startDate: "2027-02-08", endDate: "2027-02-08" }],
    });
    assert.equal(parsed.success, false);
  });

  test("keeps someone added by hand in the space picked for them, even when an Ignored group matches them", async () => {
    assert.ok((await addEmployee(eventId, adminId, dee, undefined, "optional")).ok);
    assert.ok((await refreshRoster(eventId)).ok);
    assert.deepEqual(await shown(eventId, "optional"), [`${cal}: optional`, `${dee}: optional`]);
  });

  test("moves people between spaces as their groups change, unless their space was picked by hand", async () => {
    const anaRow = (await listRoster(eventId, parseListQuery(new URLSearchParams(), EVENT_ROSTER_LIST), "in")).rows.find(
      (r) => r.email === ana,
    )!;
    assert.ok((await updateRosterEntry(eventId, anaRow.id, { attendance: "optional" })).ok);
    assert.ok((await updateRuleGroup(required, { rules: people("x", [ana]).rules })).ok);
    // Ben drops to optional with his Required group; Ana stays optional as picked.
    assert.deepEqual(await shown(eventId, "in"), [`${ana}: optional`, `${ben}: optional`, `${cal}: optional`, `${dee}: optional`]);
    assert.ok((await updateRosterEntry(eventId, anaRow.id, { attendance: null })).ok);
    assert.deepEqual(await shown(eventId, "required"), [`${ana}: required`]);
  });

  test("previews and applies a change of spaces: whom an Ignored group takes off", async () => {
    const preview = (await previewRosterChanges(eventId, { required: [required], optional: [optional], ignored: [ignored, optional] }))!;
    assert.deepEqual(preview.joining.total, 0);
    const moved = await updateEvent(
      eventId,
      adminId,
      { rosterSpaces: { required: [required], optional: [], ignored: [ignored, optional] } },
      true,
    );
    assert.ok(moved.ok, JSON.stringify(moved));
    // Ben and Cal came from the Optional group, now Ignored; Dee was added by hand and stays.
    assert.deepEqual(await shown(eventId, "in"), [`${ana}: required`, `${dee}: optional`]);
    const counts = await rosterCounts(eventId);
    assert.deepEqual([counts.in, counts.required, counts.optional], [2, 1, 1]);
  });

  test("asks a reason of the required who decline, and lists them with it", async () => {
    await setRsvpOpen(eventId, true);
    assert.deepEqual(await saveAttendance(eventId, ana, false), { ok: false, error: { problem: "reason_required" } });
    assert.deepEqual(await saveAttendance(eventId, ana, false, "   "), { ok: false, error: { problem: "reason_required" } });
    assert.deepEqual(
      await saveRsvp(eventId, ana, { attending: false, answers: {} }, adminId),
      { ok: false, error: { problem: "reason_required" } },
      "someone with Edit recording it gives a reason too",
    );
    assert.deepEqual(await saveAttendance(eventId, ana, false, " Customer QBR that week "), { ok: true });
    const mine = (await myRsvp(eventId, ana))!;
    assert.deepEqual([mine.required, mine.attending, mine.declineReason], [true, false, "Customer QBR that week"]);

    // Someone optional declines without one, and is not followed up.
    assert.deepEqual(await saveAttendance(eventId, dee, false, "kept for nobody"), { ok: true });
    assert.equal((await myRsvp(eventId, dee))!.declineReason, "");
    assert.deepEqual(await shown(eventId, "declined"), [`${ana}: required (Customer QBR that week)`]);
    assert.equal((await rosterCounts(eventId)).requiredDeclined, 1);

    // Coming after all clears it.
    assert.deepEqual(await saveAttendance(eventId, ana, true), { ok: true });
    assert.equal((await myRsvp(eventId, ana))!.declineReason, "");
    assert.deepEqual(await shown(eventId, "declined"), []);
  });
});
