/**
 * Leader Choice, against a real database.
 *
 * A track's leaders each decide for their own org on it: the nearest leader
 * above someone owns them, so a leader under another owns their own branch.
 * A slot is still to decide until a leader chose for it, the track's rules
 * place them, or event staff picked for them by hand. A choice beats the
 * rules on the roster; someone new in a leader's org is to decide at once.
 * A track's own leaders are required on it, so nobody chooses for them there.
 * Team Details shows a people leader on the roster their org on their own
 * tracks, to read.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";

import { db } from "@/db";
import { employees, eventLeaderChoices, eventRoster, eventRosterChanges } from "@/db/schema";
import { auditScope } from "@/lib/audit-context";
import { createEvent, eventInputSchema, eventTracksOf } from "@/lib/events/events";
import { ruleGroupInputSchema } from "@/lib/events/fields";
import { actingLeader, leaderOrg, leaderSummary, leadersAwaiting, saveLeaderChoices } from "@/lib/events/leader-choice";
import { leaderReminderText } from "@/lib/events/leader-reminder-values";
import { createRuleGroup } from "@/lib/events/rule-groups";
import { teamOrg, teamSummary } from "@/lib/events/team-details";
import { addEmployee } from "@/lib/events/roster";
import { listRosterHistory } from "@/lib/events/roster-history";
import { PERSONAS } from "../support/access";
import { testScope, type TestUser } from "../support/seed";

const scope = testScope("evleader");

let admin: TestUser;
let leaderUser: TestUser;
let top: string;
let boss: string;
let mgr: string;
let ic1: string;
let ic2: string;
let ruled: string;
let ic3: string;
let eventId: string;
let mainId: string;

/** Puts `email` under `manager`, with the chain above them. */
async function reportsTo(email: string, manager: string, chain: string[]) {
  await db
    .update(employees)
    .set({ reportsToEmail: manager, companyChain: chain.join(";") })
    .where(eq(employees.email, email));
}

const rosterRow = (email: string) =>
  db
    .select({ source: eventRoster.source, attendance: eventRoster.attendance })
    .from(eventRoster)
    .where(and(eq(eventRoster.eventId, eventId), eq(eventRoster.email, email)))
    .then((r) => r[0] ?? null);

before(async () => {
  await scope.setUp();
  admin = await scope.createUser("admin", PERSONAS.eventsAdmin);
  top = await scope.createEmployee("top");
  boss = await scope.createEmployee("boss");
  mgr = await scope.createEmployee("mgr");
  ic1 = await scope.createEmployee("ic1");
  ic2 = await scope.createEmployee("ic2");
  ruled = await scope.createEmployee("ruled");
  await reportsTo(boss, top, [top]);
  for (const e of [mgr, ic1, ruled]) await reportsTo(e, boss, [boss, top]);
  await reportsTo(ic2, mgr, [mgr, boss, top]);
  leaderUser = await scope.createUser("boss", PERSONAS.nobody, boss);

  const group = await createRuleGroup(
    admin.id,
    ruleGroupInputSchema.parse({ name: `${scope}-ruled`, rules: [{ id: "r1", field: "email", operator: "is", values: [ruled] }] }),
  );
  assert.ok(group.ok, JSON.stringify(group));
  const created = await createEvent(
    admin.id,
    eventInputSchema.parse({
      name: "evleader Summit",
      tracks: [{ name: "Main", startDate: "2027-06-07", endDate: "2027-06-08", spaces: { required: [group.id] }, leaders: [boss, mgr] }],
    }),
  );
  assert.ok(created.ok, JSON.stringify(created));
  eventId = created.id;
  mainId = (await eventTracksOf(eventId))[0]!.id;
});
after(() => scope.tearDown());

describe("Leader Choice", () => {
  test("names only people who manage someone", async () => {
    const refused = await createEvent(
      admin.id,
      eventInputSchema.parse({
        name: "evleader Bad",
        tracks: [{ name: "Main", startDate: "2027-06-07", endDate: "2027-06-07", leaders: [ic1] }],
      }),
    );
    assert.deepEqual(refused, { ok: false, error: "not_leader" });
    const tracks = await eventTracksOf(eventId);
    assert.deepEqual(tracks[0]!.leaders.map((l) => l.email).sort(), [boss, mgr].sort());
  });

  test("gives each person to the nearest leader above them, the rules deciding whom they place", async () => {
    assert.equal(await leaderSummary(eventId, ic1), null);
    assert.equal((await leaderSummary(eventId, boss))!.pending, 1, "ic1; ruled is placed by the rules, mgr leads Main, ic2 is mgr's");
    assert.equal((await leaderSummary(eventId, mgr))!.pending, 1);

    const org = await leaderOrg(eventId, boss, boss, true, 1);
    assert.ok(org.ok);
    assert.deepEqual(org.page.rows.map((r) => r.email).sort(), [ic1, mgr].sort(), "mgr leads Main, but ic2 below is still to decide");

    const all = await leaderOrg(eventId, boss, boss, false, 1);
    assert.ok(all.ok);
    assert.equal(all.page.rows.find((r) => r.email === ruled)!.slots[0]!.rule, "required");
    const mgrRow = all.page.rows.find((r) => r.email === mgr)!;
    assert.equal(mgrRow.reports, 1);
    assert.equal(mgrRow.pendingBelow, 0, "ic2 is mgr's to decide, not boss's");
    const { leads, decides, invited, rule, choice } = mgrRow.slots[0]!;
    assert.deepEqual(
      { leads, decides, invited, rule, choice },
      { leads: true, decides: false, invited: true, rule: "required", choice: null },
    );

    const below = await leaderOrg(eventId, boss, mgr, false, 1);
    assert.ok(below.ok);
    assert.deepEqual(
      below.page.rows.map((r) => [r.email, r.slots[0]!.decides, r.slots[0]!.decidedBy]),
      [[ic2, false, "mgr employee"]],
    );
    assert.deepEqual(await leaderOrg(eventId, boss, top, false, 1), { ok: false, error: "not_in_org" });
    assert.deepEqual(await leaderOrg(eventId, ic1, ic1, false, 1), { ok: false, error: "not_leader" });

    assert.deepEqual(
      (await leadersAwaiting(eventId)).map((l) => [l.email, l.people]),
      [
        [boss, 1],
        [mgr, 1],
      ],
    );
  });

  test("saves only a leader's own choices, which beat the rules on the roster", async () => {
    const notMine = await saveLeaderChoices(eventId, boss, leaderUser.id, {
      choices: [{ email: ic2, trackId: mainId, choice: "required" }],
    });
    assert.deepEqual(notMine, { ok: false, error: "not_yours", emails: [ic2] });
    const aLeader = await saveLeaderChoices(eventId, boss, leaderUser.id, {
      choices: [{ email: mgr, trackId: mainId, choice: "no" }],
    });
    assert.deepEqual(aLeader, { ok: false, error: "not_yours", emails: [mgr] }, "mgr leads Main, so is required on it");

    assert.ok((await rosterRow(ruled)) !== null, "the rules put ruled on");
    const saved = await saveLeaderChoices(eventId, boss, leaderUser.id, {
      choices: [
        { email: ic1, trackId: mainId, choice: "optional" },
        { email: ruled, trackId: mainId, choice: "no" },
      ],
    });
    assert.deepEqual(saved, { ok: true, dryRun: false, people: 2, saved: 2, cleared: 0, pending: 0 });
    assert.deepEqual(await rosterRow(ic1), { source: "leader", attendance: "optional" });
    assert.equal((await rosterRow(mgr))?.attendance, "required", "a leader is required on their own track");
    assert.equal(await rosterRow(ruled), null, "a leader's No beats the rules");

    assert.deepEqual(
      (await leadersAwaiting(eventId)).map((l) => [l.email, l.people]),
      [
        [mgr, 1],
        [boss, 0],
      ],
    );

    // Taken back, the rules decide again.
    assert.ok((await saveLeaderChoices(eventId, boss, leaderUser.id, { choices: [{ email: ruled, trackId: mainId, choice: null }] })).ok);
    assert.deepEqual(await rosterRow(ruled), { source: "rule", attendance: "required" });
  });

  test("starts again for someone new in the org, and leaves anyone staff picked for to staff", async () => {
    ic3 = await scope.createEmployee("ic3");
    await reportsTo(ic3, boss, [boss, top]);
    assert.equal((await leaderSummary(eventId, boss))!.pending, 1);
    assert.ok((await leadersAwaiting(eventId)).some((l) => l.email === boss));

    assert.ok((await addEmployee(eventId, admin.id, ic3)).ok);
    assert.equal((await leaderSummary(eventId, boss))!.pending, 0);
    const refused = await saveLeaderChoices(eventId, boss, leaderUser.id, { choices: [{ email: ic3, trackId: mainId, choice: "no" }] });
    assert.deepEqual(refused, { ok: false, error: "not_yours", emails: [ic3] });
  });

  test("sets everyone below someone at once, a choice for one person beating it", async () => {
    // Boss decides ic1 and ruled on Main; mgr leads it, ic2 is mgr's, and ic3 was added by staff.
    const preview = await saveLeaderChoices(eventId, boss, leaderUser.id, {
      choices: [],
      below: [{ under: boss, trackId: mainId, choice: "required" }],
      dryRun: true,
    });
    assert.deepEqual(preview, { ok: true, dryRun: true, people: 2, saved: 2, cleared: 0, pending: 0 });
    assert.deepEqual(await rosterRow(ic1), { source: "leader", attendance: "optional" }, "a dry run saves nothing");

    const saved = await saveLeaderChoices(eventId, boss, leaderUser.id, {
      choices: [{ email: ic1, trackId: mainId, choice: "no" }],
      below: [{ under: boss, trackId: mainId, choice: "required" }],
    });
    assert.ok(saved.ok && saved.people === 2, JSON.stringify(saved));
    assert.equal(await rosterRow(ic1), null, "the one choice beats everyone below");
    assert.deepEqual(await rosterRow(ruled), { source: "rule", attendance: "required" });
    assert.equal((await rosterRow(mgr))?.attendance, "required", "nobody's choice reaches a leader on their own track");

    const nestedBranch = await saveLeaderChoices(eventId, boss, leaderUser.id, {
      choices: [],
      below: [{ under: mgr, trackId: mainId, choice: "no" }],
      dryRun: true,
    });
    assert.ok(nestedBranch.ok && nestedBranch.people === 0, "ic2 is mgr's own to decide");
    const own = await saveLeaderChoices(eventId, mgr, leaderUser.id, {
      choices: [],
      below: [{ under: mgr, trackId: mainId, choice: "optional" }],
    });
    assert.ok(own.ok && own.people === 1 && own.pending === 0, JSON.stringify(own));
    assert.deepEqual(await rosterRow(ic2), { source: "leader", attendance: "optional" });
  });

  test("leaves whom a track ignores off it, uninvited, and lists a nearer leader's undecided branch", async () => {
    const ignoring = await createRuleGroup(
      admin.id,
      ruleGroupInputSchema.parse({ name: `${scope}-ignored`, rules: [{ id: "r1", field: "email", operator: "is", values: [ic1] }] }),
    );
    assert.ok(ignoring.ok, JSON.stringify(ignoring));
    const created = await createEvent(
      admin.id,
      eventInputSchema.parse({
        name: "evleader Offsite",
        tracks: [{ name: "Day", startDate: "2027-07-07", endDate: "2027-07-07", spaces: { ignored: [ignoring.id] }, leaders: [boss, mgr] }],
      }),
    );
    assert.ok(created.ok, JSON.stringify(created));
    const dayId = (await eventTracksOf(created.id))[0]!.id;
    const onRoster = (email: string) =>
      db
        .select({ email: eventRoster.email })
        .from(eventRoster)
        .where(and(eq(eventRoster.eventId, created.id), eq(eventRoster.email, email)))
        .then((r) => r.length > 0);

    const org = await leaderOrg(created.id, boss, boss, true, 1);
    assert.ok(org.ok);
    assert.deepEqual(org.page.rows.map((r) => r.email).sort(), [ic3, mgr, ruled].sort(), "ic1 is decided, by not being invited");
    const everyone = await leaderOrg(created.id, boss, boss, false, 1);
    assert.ok(everyone.ok);
    const { invited, decides } = everyone.page.rows.find((r) => r.email === ic1)!.slots[0]!;
    assert.deepEqual({ invited, decides }, { invited: false, decides: false });
    const mgrSlot = everyone.page.rows.find((r) => r.email === mgr)!.slots[0]!;
    assert.deepEqual(
      [mgrSlot.decides, mgrSlot.decidesBelow, mgrSlot.leads],
      [false, false, true],
      "mgr leads Day, and mgr's team is mgr's",
    );

    const underMgr = await leaderOrg(created.id, boss, mgr, true, 1);
    assert.ok(underMgr.ok);
    assert.deepEqual(
      underMgr.page.rows.map((r) => [r.email, r.slots[0]!.decides]),
      [[ic2, false]],
      "ic2 is mgr's still to decide, so Unselected only lists them",
    );

    const refused = await saveLeaderChoices(created.id, boss, leaderUser.id, {
      choices: [{ email: ic1, trackId: dayId, choice: "required" }],
    });
    assert.deepEqual(refused, { ok: false, error: "not_yours", emails: [ic1] });
    const all = await saveLeaderChoices(created.id, boss, leaderUser.id, {
      below: [{ under: boss, trackId: dayId, choice: "required" }],
      choices: [],
    });
    assert.ok(all.ok && all.people === 2, JSON.stringify(all));
    assert.equal(await onRoster(ic1), false, "nobody's choice puts on whom the track ignores");
    assert.equal(await onRoster(mgr), true);
  });

  test("copies one track's choices onto the next for everyone the leader decides there, saved or set in the same save", async () => {
    const ignoring = await createRuleGroup(
      admin.id,
      ruleGroupInputSchema.parse({ name: `${scope}-copy-ignored`, rules: [{ id: "r1", field: "email", operator: "is", values: [ic1] }] }),
    );
    assert.ok(ignoring.ok, JSON.stringify(ignoring));
    const created = await createEvent(
      admin.id,
      eventInputSchema.parse({
        name: "evleader Copy",
        tracks: [
          { name: "First", startDate: "2027-09-07", endDate: "2027-09-07", leaders: [boss, mgr] },
          { name: "Second", startDate: "2027-09-08", endDate: "2027-09-08", spaces: { ignored: [ignoring.id] }, leaders: [boss, mgr] },
        ],
      }),
    );
    assert.ok(created.ok, JSON.stringify(created));
    const [first, second] = (await eventTracksOf(created.id)).map((t) => t.id) as [string, string];
    const chosen = async (trackId: string) =>
      Object.fromEntries(
        (await db.select().from(eventLeaderChoices).where(eq(eventLeaderChoices.trackId, trackId))).map((r) => [r.email, r.choice]),
      );

    // Two are saved on First already; the rest of the copy is set by the same save.
    assert.ok(
      (await saveLeaderChoices(created.id, boss, leaderUser.id, { choices: [{ email: ic1, trackId: first, choice: "required" }] })).ok,
    );
    const preview = await saveLeaderChoices(created.id, boss, leaderUser.id, {
      choices: [{ email: ic3, trackId: first, choice: "no" }],
      copy: [{ from: first, to: second }],
      dryRun: true,
    });
    assert.ok(preview.ok && preview.people === 1 && preview.saved === 2, JSON.stringify(preview));
    assert.deepEqual(await chosen(second), {}, "a dry run saves nothing");

    const saved = await saveLeaderChoices(created.id, boss, leaderUser.id, {
      choices: [{ email: ic3, trackId: first, choice: "no" }],
      copy: [{ from: first, to: second }],
    });
    assert.ok(saved.ok, JSON.stringify(saved));
    assert.deepEqual(await chosen(first), { [ic1]: "required", [ic3]: "no" });
    assert.deepEqual(await chosen(second), { [ic3]: "no" }, "ic1 is not invited to Second, so nothing is copied for them");

    // A choice made for Second in the same save beats the copy, and copying again replaces what was there.
    const overwrite = await saveLeaderChoices(created.id, boss, leaderUser.id, {
      choices: [{ email: ic3, trackId: second, choice: "optional" }],
      copy: [{ from: first, to: second }],
    });
    assert.ok(overwrite.ok, JSON.stringify(overwrite));
    assert.deepEqual(await chosen(second), { [ic3]: "optional" });
    assert.ok((await saveLeaderChoices(created.id, boss, leaderUser.id, { choices: [], copy: [{ from: first, to: second }] })).ok);
    assert.deepEqual(await chosen(second), { [ic3]: "no" });
    // A whole team picked for on Second beats the copy onto it, in whatever order they were made.
    const team = await saveLeaderChoices(created.id, boss, leaderUser.id, {
      choices: [],
      below: [{ under: boss, trackId: second, choice: "optional" }],
      copy: [{ from: first, to: second }],
    });
    assert.ok(team.ok, JSON.stringify(team));
    assert.equal((await chosen(second))[ic3], "optional");
    assert.deepEqual(await saveLeaderChoices(created.id, boss, leaderUser.id, { choices: [], copy: [{ from: first, to: mainId }] }), {
      ok: false,
      error: "unknown_track",
    });
  });

  test("hands a leader's list to anyone in their org, and the history says whose list they used", async () => {
    const access = PERSONAS.nobody;
    const asBoss = (email: string | null) => actingLeader({ access, email }, eventId, boss);
    assert.equal(await asBoss(ic1), boss, "a direct report");
    assert.equal(await asBoss(ic2), boss, "someone deeper in the org");
    assert.equal(await asBoss(mgr), boss, "another leader below them");
    assert.equal(await asBoss(top), null, "above them is not in their org");
    assert.equal(await asBoss(boss), boss);
    assert.equal(await asBoss(null), null);
    assert.equal(await actingLeader({ access, email: ic1 }, eventId, mgr), null, "ic1 is boss's, not mgr's");
    assert.equal(await actingLeader({ access, email: ic1 }, eventId, null), ic1, "without as, the caller's own");

    const created = await createEvent(
      admin.id,
      eventInputSchema.parse({
        name: "evleader Handoff",
        tracks: [{ name: "Main", startDate: "2027-08-02", endDate: "2027-08-02", leaders: [boss] }],
      }),
    );
    assert.ok(created.ok, JSON.stringify(created));
    const handoffTrack = (await eventTracksOf(created.id))[0]!.id;
    const delegate = await scope.createUser("ic1", PERSONAS.nobody, ic1);
    const save = (choice: "required" | "optional" | "no" | null) =>
      auditScope.run({ actor: { id: delegate.id, email: ic1, name: "ic1" }, note: {} }, () =>
        saveLeaderChoices(created.id, boss, delegate.id, { choices: [{ email: ic3, trackId: handoffTrack, choice }] }),
      );
    const history = async () => {
      const [row] = await db
        .select({ id: eventRoster.id })
        .from(eventRoster)
        .where(and(eq(eventRoster.eventId, created.id), eq(eventRoster.email, ic3)));
      const page = await listRosterHistory(created.id, row!.id, 1);
      return page!.rows.map((r) => r.summary);
    };

    assert.ok((await save("required")).ok, "a delegate may even choose for themselves, and for anyone else the leader decides");
    const first = await history();
    assert.ok(first.includes("ic1 employee set ic3 employee to Required on Main using boss employee's list"), first.join(" | "));
    assert.ok(!first.some((l) => l.startsWith("Put on the roster")), "the choice's own line already says they were put on the roster");

    assert.ok((await save("optional")).ok);
    const second = await history();
    assert.ok(second.includes("ic1 employee set ic3 employee to Optional on Main using boss employee's list"), second.join(" | "));

    // Dropped from the roster, so the row is gone: read what was written down for them.
    assert.ok((await save("no")).ok);
    const written = await db
      .select({ summary: eventRosterChanges.summary })
      .from(eventRosterChanges)
      .where(and(eq(eventRosterChanges.eventId, created.id), eq(eventRosterChanges.email, ic3)));
    assert.ok(
      written.some((r) => r.summary === "Dropped from the roster after ic1 employee set them to No using boss employee's list"),
      written.map((r) => r.summary).join(" | "),
    );
  });

  test("shows a people leader on the roster their org on their own tracks, to read", async () => {
    assert.equal(await teamSummary(eventId, ic1), null, "ic1 manages nobody");
    assert.equal(await teamSummary(eventId, top), null, "top is not on the roster");
    assert.ok((await addEmployee(eventId, admin.id, top, [mainId])).ok);
    const summary = await teamSummary(eventId, top);
    assert.ok(summary);
    assert.deepEqual(
      summary.tracks.map((t) => t.id),
      [mainId],
    );
    const below = await teamOrg(summary, top, 1);
    assert.ok(below);
    assert.deepEqual(
      below.rows.map((r) => [r.email, r.slots[0]!.decides, r.slots[0]!.choice]),
      [[boss, false, "required"]],
      "boss leads Main",
    );
    assert.deepEqual((await teamOrg(summary, ic1, 1))?.rows, [], "ic1 has nobody below them");
    assert.equal(await teamOrg(summary, `outside-${scope}@example.com`, 1), null, "not in top's org");
  });

  test("reminds with the facts exactly, whatever Val's line says", () => {
    assert.equal(
      leaderReminderText("Hello!", "Summit", 3, "https://x/leader-choice/1"),
      "Hello!\n\n*Summit*: 3 people in your org are waiting for you to choose Required, Optional or No.\n\n<https://x/leader-choice/1|Make your choices>",
    );
    assert.match(leaderReminderText("Hi", "S", 1, "l"), /1 person in your org is waiting/);
  });
});
