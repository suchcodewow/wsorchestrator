/**
 * Rosters built from rule groups, against a real database.
 *
 * Each track's rule groups put people on it, and the roster is everyone some
 * track puts on; a track with no group takes the whole roster. Changing a
 * group takes off whom no track puts on any more; someone who leaves the
 * company is marked left rather than removed.
 *
 * A track's groups sit in three spaces. Ignored beats the other two, and
 * Required beats Optional; someone is required if any track requires them.
 * Someone added by hand keeps the space picked for them whatever the rules
 * say. A required person who declines gives a reason, and the roster narrows
 * to the required who have declined.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { asc, eq, inArray } from "drizzle-orm";

import { db } from "@/db";
import { employees, eventRoster, eventRosterTracks, events } from "@/db/schema";
import { createEvent, eventInputSchema, eventTracksOf, getEvent, updateEvent } from "@/lib/events/events";
import { ruleGroupInputSchema } from "@/lib/events/fields";
import { createRuleGroup, updateRuleGroup } from "@/lib/events/rule-groups";
import {
  addEmployee,
  listRoster,
  markLeavers,
  refreshRoster,
  rosterCounts,
  updateRosterEntry,
  type RosterFilter,
} from "@/lib/events/roster";
import { myRsvp, saveAttendance, saveRsvp } from "@/lib/events/rsvp";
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
  test("is everyone its tracks put on, each on theirs and on every track with no group, and marks leavers", async () => {
    const admin = await scope.createUser("admin", PERSONAS.eventsAdmin);
    const ana = await scope.createEmployee("ana");
    const ben = await scope.createEmployee("ben");
    const everyone = await group(admin.id, `${scope}-everyone`, [ana, ben]);
    const anaOnly = await group(admin.id, `${scope}-ana`, [ana]);

    const created = await createEvent(
      admin.id,
      eventInputSchema.parse({
        name: "Rules",
        tracks: [
          { name: "Main", startDate: "2026-12-15", endDate: "2026-12-16", spaces: { required: [everyone] } },
          { name: "Breakout", startDate: "2026-12-16", endDate: "2026-12-16", spaces: { required: [anaOnly] } },
          { name: "Social", startDate: "2026-12-16", endDate: "2026-12-16" },
        ],
      }),
    );
    assert.ok(created.ok, JSON.stringify(created));
    const names = new Map((await eventTracksOf(created.id)).map((t) => [t.id, t.name]));

    assert.deepEqual(await rosterOf(created.id, names), [`${ana}: rule, Breakout+Main+Social`, `${ben}: rule, Main+Social`]);

    // Main no longer has Ana; Breakout still puts her on.
    assert.ok((await updateRuleGroup(everyone, { rules: people("x", [ben]).rules })).ok);
    assert.deepEqual(await rosterOf(created.id, names), [`${ana}: rule, Breakout+Social`, `${ben}: rule, Main+Social`]);

    await db.update(employees).set({ active: false }).where(eq(employees.email, ben));
    await markLeavers(created.id);
    assert.deepEqual(await rosterOf(created.id, names), [`${ana}: rule, Breakout+Social`, `${ben}: rule left, Main+Social`]);
  });
});

describe("required or optional on each track", () => {
  test("someone is required on one track and optional on another, required overall, and a hand-picked space covers every track", async () => {
    const admin = await scope.createUser("pertrack", PERSONAS.eventsAdmin);
    const ana = await scope.createEmployee("pt-ana");
    const ben = await scope.createEmployee("pt-ben");
    const must = await group(admin.id, `${scope}-pt-must`, [ana]);
    const invited = await group(admin.id, `${scope}-pt-invited`, [ana, ben]);
    const created = await createEvent(
      admin.id,
      eventInputSchema.parse({
        name: "Per track",
        tracks: [
          { name: "SKO", startDate: "2026-12-15", endDate: "2026-12-16", spaces: { required: [must] } },
          { name: "SL2", startDate: "2026-12-17", endDate: "2026-12-17", spaces: { optional: [invited] } },
        ],
      }),
    );
    assert.ok(created.ok, JSON.stringify(created));
    const names = new Map((await eventTracksOf(created.id)).map((t) => [t.id, t.name]));
    const perTrack = async (email: string) => {
      const page = await listRoster(created.id, parseListQuery(new URLSearchParams("q=" + email), EVENT_ROSTER_LIST), "in");
      const row = page.rows.find((r) => r.email === email)!;
      return { overall: row.attendance, tracks: row.tracks.map((t) => `${names.get(t)}: ${row.trackAttendance[t]}`).sort(), id: row.id };
    };

    const ana1 = await perTrack(ana);
    assert.deepEqual([ana1.overall, ana1.tracks], ["required", ["SKO: required", "SL2: optional"]]);
    const ben1 = await perTrack(ben);
    assert.deepEqual([ben1.overall, ben1.tracks], ["optional", ["SL2: optional"]]);

    // Picked by hand, it holds on every track; handed back to the rules, it goes track by track again.
    assert.ok((await updateRosterEntry(created.id, ana1.id, { attendance: "optional" })).ok);
    assert.deepEqual((await perTrack(ana)).tracks, ["SKO: optional", "SL2: optional"]);
    assert.ok((await updateRosterEntry(created.id, ana1.id, { attendance: null })).ok);
    assert.deepEqual((await perTrack(ana)).tracks, ["SKO: required", "SL2: optional"]);

    // Picked track by track, each holds through a refresh, and their own space follows: required if any is.
    const [sko, sl2] = [...names].map(([id]) => id);
    assert.ok(
      (await updateRosterEntry(created.id, ana1.id, { tracks: [sko!, sl2!], trackAttendance: { [sko!]: "optional", [sl2!]: "required" } }))
        .ok,
    );
    assert.ok((await refreshRoster(created.id)).ok);
    const picked = await perTrack(ana);
    assert.deepEqual([picked.overall, picked.tracks], ["required", ["SKO: optional", "SL2: required"]]);
    // A pick for a track they are not given is refused.
    assert.deepEqual(await updateRosterEntry(created.id, ana1.id, { tracks: [sko!], trackAttendance: { [sl2!]: "optional" } }), {
      ok: false,
      error: "invalid",
    });
    assert.deepEqual(await updateRosterEntry(created.id, ana1.id, { trackAttendance: { [sko!]: "optional" } }), {
      ok: false,
      error: "invalid",
    });
    // Back to the rules.
    assert.ok((await updateRosterEntry(created.id, ana1.id, { tracks: null, attendance: null })).ok);
    assert.deepEqual((await perTrack(ana)).tracks, ["SKO: required", "SL2: optional"]);
  });
});

/** Who a filter of the roster shows, as `email: space`, with the reason of anyone who declined. */
async function shown(eventId: string, filter: RosterFilter) {
  const page = await listRoster(eventId, parseListQuery(new URLSearchParams("sort=email"), EVENT_ROSTER_LIST), filter);
  return page.rows.map((r) => `${r.email}: ${r.attendance}${r.declineReason ? ` (${r.declineReason})` : ""}`);
}

describe("a track's three spaces", () => {
  let eventId: string;
  let trackId: string;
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
        tracks: [
          {
            name: "Main",
            startDate: "2027-02-08",
            endDate: "2027-02-11",
            spaces: { required: [required], optional: [optional], ignored: [ignored] },
          },
        ],
      }),
    );
    assert.ok(created.ok, JSON.stringify(created));
    eventId = created.id;
    trackId = (await eventTracksOf(eventId))[0]!.id;
  });
  after(async () => {
    await db.delete(events).where(eq(events.id, eventId));
  });

  test("Ignored beats Optional, and Required beats Optional", async () => {
    assert.deepEqual(await shown(eventId, "in"), [`${ana}: required`, `${ben}: required`, `${cal}: optional`]);
    const spaces = (await getEvent(eventId))!.tracks[0]!.spaces;
    assert.deepEqual(
      [spaces.required.map((g) => g.id), spaces.optional.map((g) => g.id), spaces.ignored.map((g) => g.id)],
      [[required], [optional], [ignored]],
    );
  });

  test("narrows the people and every count to one leader's org", async () => {
    const boss = await scope.createEmployee("s-boss");
    await db
      .update(employees)
      .set({ companyChain: `top@x.test;${boss}` })
      .where(inArray(employees.email, [ana, cal]));
    try {
      const page = await listRoster(eventId, parseListQuery(new URLSearchParams("sort=email"), EVENT_ROSTER_LIST), "in", null, false, boss);
      assert.deepEqual(page.rows.map((r) => r.email).sort(), [ana, cal].sort());
      const counts = await rosterCounts(eventId, null, boss);
      assert.deepEqual([counts.in, counts.required, counts.optional], [2, 1, 1]);
      assert.deepEqual(counts.tracks, { [trackId]: 2 });
      assert.equal(counts.trackRsvp[trackId]!.required + counts.trackRsvp[trackId]!.optional, 2);
      assert.equal((await rosterCounts(eventId)).in, 3, "the whole roster without one");
      assert.equal((await rosterCounts(eventId, null, ana)).in, 0, "nobody is below Ana, herself included");
    } finally {
      await db
        .update(employees)
        .set({ companyChain: null })
        .where(inArray(employees.email, [ana, cal]));
    }
  });

  test("refuses a group in two spaces of one track", () => {
    const parsed = eventInputSchema.safeParse({
      name: "Twice",
      tracks: [{ name: "Main", startDate: "2027-02-08", endDate: "2027-02-08", spaces: { required: [required], optional: [required] } }],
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

  test("applies a change of a track's spaces: whom an Ignored group takes off", async () => {
    const moved = await updateEvent(
      eventId,
      adminId,
      {
        tracks: [
          {
            id: trackId,
            name: "Main",
            startDate: "2027-02-08",
            endDate: "2027-02-11",
            spaces: { required: [required], optional: [], ignored: [ignored, optional] },
          },
        ],
      },
      true,
    );
    assert.ok(moved.ok, JSON.stringify(moved));
    // Ben and Cal came from the Optional group, now Ignored; Dee was added by hand and stays.
    assert.deepEqual(await shown(eventId, "in"), [`${ana}: required`, `${dee}: optional`]);
    const counts = await rosterCounts(eventId);
    assert.deepEqual([counts.in, counts.required, counts.optional], [2, 1, 1]);
  });

  test("asks a reason of the required who decline, and lists them with it", async () => {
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

describe("across tracks", () => {
  test("someone required on one track and optional on another is required", async () => {
    const admin = await scope.createUser("across", PERSONAS.eventsAdmin);
    const [eve, fay] = await Promise.all(["x-eve", "x-fay"].map((n) => scope.createEmployee(n)));
    const both = await group(admin.id, `${scope}-both`, [eve, fay]);
    const eveOnly = await group(admin.id, `${scope}-eve`, [eve]);
    const created = await createEvent(
      admin.id,
      eventInputSchema.parse({
        name: "Across",
        tracks: [
          { name: "SKO", startDate: "2027-02-08", endDate: "2027-02-10", spaces: { optional: [both] } },
          { name: "QBR", startDate: "2027-02-11", endDate: "2027-02-12", spaces: { required: [eveOnly] } },
        ],
      }),
    );
    assert.ok(created.ok, JSON.stringify(created));
    try {
      assert.deepEqual(await shown(created.id, "in"), [`${eve}: required`, `${fay}: optional`]);
      const names = new Map((await eventTracksOf(created.id)).map((t) => [t.id, t.name]));
      assert.deepEqual(await rosterOf(created.id, names), [`${eve}: rule, QBR+SKO`, `${fay}: rule, SKO`]);
    } finally {
      await db.delete(events).where(eq(events.id, created.id));
    }
  });
});

describe("a title rule", () => {
  test("contains finds the text anywhere in the field, ignoring case, and does not contain is the rest", async () => {
    const admin = await scope.createUser("contains", PERSONAS.eventsAdmin);
    const [vp, eng] = await Promise.all(["c-vp", "c-eng"].map((n) => scope.createEmployee(n)));
    await db.update(employees).set({ title: "Area Vice President, Enterprise Sales" }).where(eq(employees.email, vp));
    await db.update(employees).set({ title: "Senior 100% Engineer" }).where(eq(employees.email, eng));
    const titled = async (name: string, operator: string, values: string[]) => {
      const made = await createRuleGroup(
        admin.id,
        ruleGroupInputSchema.parse({
          name,
          rules: [
            { id: "r1", field: "email", operator: "is", values: [vp, eng] },
            { id: "r2", field: "title", operator, values },
          ],
        }),
      );
      assert.ok(made.ok, JSON.stringify(made));
      return made.id;
    };
    const contains = await titled(`${scope}-contains`, "contains", ["vice president"]);
    const notContains = await titled(`${scope}-not-contains`, "not_contains", ["Vice President"]);
    // % in a value is the character itself, not a wildcard.
    const percent = await titled(`${scope}-percent`, "contains", ["100%"]);
    const created = await createEvent(
      admin.id,
      eventInputSchema.parse({
        name: "Titles",
        tracks: [
          { name: "Contains", startDate: "2027-03-01", endDate: "2027-03-01", spaces: { required: [contains] } },
          { name: "Not", startDate: "2027-03-01", endDate: "2027-03-01", spaces: { required: [notContains] } },
          { name: "Percent", startDate: "2027-03-01", endDate: "2027-03-01", spaces: { required: [percent] } },
        ],
      }),
    );
    assert.ok(created.ok, JSON.stringify(created));
    try {
      const names = new Map((await eventTracksOf(created.id)).map((t) => [t.id, t.name]));
      assert.deepEqual(await rosterOf(created.id, names), [`${eng}: rule, Not+Percent`, `${vp}: rule, Contains`]);
    } finally {
      await db.delete(events).where(eq(events.id, created.id));
    }
  });
});

describe("when someone on a roster last changed", () => {
  test("moves on only for what changes them, a refresh's included, and for each RSVP", async () => {
    const admin = await scope.createUser("updated", PERSONAS.eventsAdmin);
    const [una, vic] = await Promise.all(["u-una", "u-vic"].map((n) => scope.createEmployee(n)));
    const both = await group(admin.id, `${scope}-updated-both`, [una, vic]);
    const unaOnly = await group(admin.id, `${scope}-updated-una`, [una]);
    const created = await createEvent(
      admin.id,
      eventInputSchema.parse({
        name: "Updated",
        tracks: [
          { name: "Main", startDate: "2027-04-05", endDate: "2027-04-06", spaces: { required: [both] } },
          { name: "Extra", startDate: "2027-04-06", endDate: "2027-04-06", spaces: { optional: [unaOnly] } },
        ],
      }),
    );
    assert.ok(created.ok, JSON.stringify(created));
    const eventId = created.id;
    const stamps = async () => {
      const rows = await db
        .select({ email: eventRoster.email, id: eventRoster.id, updatedAt: eventRoster.updatedAt })
        .from(eventRoster)
        .where(eq(eventRoster.eventId, eventId));
      return new Map(rows.map((r) => [r.email!, r]));
    };
    const pause = () => new Promise((r) => setTimeout(r, 20));
    try {
      const first = await stamps();
      await pause();
      assert.ok((await refreshRoster(eventId)).ok);
      const same = await stamps();
      assert.deepEqual(
        [same.get(una)!.updatedAt.getTime(), same.get(vic)!.updatedAt.getTime()],
        [first.get(una)!.updatedAt.getTime(), first.get(vic)!.updatedAt.getTime()],
        "a refresh that changes nothing leaves them alone",
      );

      // Una no longer on Extra: her tracks change, Vic's do not.
      await pause();
      assert.ok((await updateRuleGroup(unaOnly, { rules: people("x", [vic]).rules })).ok);
      const moved = await stamps();
      assert.ok(moved.get(una)!.updatedAt > same.get(una)!.updatedAt, "Una's tracks changed");
      assert.ok(moved.get(vic)!.updatedAt > same.get(vic)!.updatedAt, "Vic joined Extra");

      await pause();
      assert.ok((await updateRosterEntry(eventId, moved.get(una)!.id, { notes: "Vegan" })).ok);
      await pause();
      assert.deepEqual(await saveAttendance(eventId, vic, true), { ok: true });
      const after = await stamps();
      assert.ok(after.get(una)!.updatedAt > moved.get(una)!.updatedAt, "a note is a change");
      assert.ok(after.get(vic)!.updatedAt > moved.get(vic)!.updatedAt, "an RSVP is a change");

      const sorted = await listRoster(eventId, parseListQuery(new URLSearchParams("sort=updatedAt&dir=desc"), EVENT_ROSTER_LIST));
      assert.deepEqual(
        sorted.rows.map((r) => r.email),
        [vic, una],
        "sorts by it",
      );
    } finally {
      await db.delete(events).where(eq(events.id, eventId));
    }
  });
});
