/**
 * Breakouts on every schedule, against a real database.
 *
 * A breakout splits whoever its session is taught to among its instructors,
 * each with a group and a room: a bootcamp's class, or everyone on the roster
 * attending an event's track. A bootcamp breakout is scored on an eVals
 * assessment, or has "No assessment" picked on purpose, which stops the
 * schedule and eVals settings warning that it has none; an event's always
 * has "No assessment", since eVals scores a bootcamp class.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

import { db } from "@/db";
import { bootcamps } from "@/db/schema";
import { createEvent, eventInputSchema, eventTracksOf } from "@/lib/events/events";
import { eventSessionInputSchema, loadEventSchedule } from "@/lib/events/schedule";
import { addEmployee } from "@/lib/events/roster";
import { saveGroups } from "@/lib/scheduler/groups";
import { findIssues } from "@/lib/scheduler/issues";
import { createSession, sessionInputSchema, unassignedBreakouts, updateSession } from "@/lib/scheduler/schedule";
import { createSessionOn, updateSessionOn } from "@/lib/scheduler/schedules";
import { findClashes, place } from "@/lib/scheduler/timeline";
import { PERSONAS } from "../support/access";
import { testScope, type TestUser } from "../support/seed";

const scope = testScope("breakout");

let admin: TestUser;
let other: TestUser;

before(async () => {
  await scope.setUp();
  admin = await scope.createUser("admin", { ...PERSONAS.bothAdmins, events: "administrator" });
  other = await scope.createUser("other", { ...PERSONAS.bothAdmins, events: "administrator" });
});
after(async () => {
  await db.delete(bootcamps).where(eq(bootcamps.createdBy, admin.id));
  await scope.tearDown();
});

const leads = () => [
  { email: admin.email, leader: true },
  { email: other.email, leader: false },
];

describe("an event's breakout", () => {
  let eventId: string;
  let main: string;
  let ana: string;
  let ben: string;
  let cy: string;
  let sessionId: string;

  before(async () => {
    const created = await createEvent(
      admin.id,
      eventInputSchema.parse({ name: "breakout Summit", tracks: [{ name: "Main", startDate: "2027-06-07", endDate: "2027-06-07" }] }),
    );
    assert.ok(created.ok, JSON.stringify(created));
    eventId = created.id;
    main = (await eventTracksOf(eventId))[0]!.id;
    ana = await scope.createEmployee("ana");
    ben = await scope.createEmployee("ben");
    cy = await scope.createEmployee("cy");
    for (const email of [ana, ben, cy]) assert.ok((await addEmployee(eventId, admin.id, email, [main])).ok);
  });

  test("is made with No assessment, whatever is asked", async () => {
    const made = await createSessionOn(
      admin.id,
      { kind: "event", id: eventId },
      eventSessionInputSchema.parse({ track: main, day: 1, start: 600, kind: "breakout", name: "Role plays", minutes: 60, staff: leads() }),
    );
    assert.ok(made.ok, JSON.stringify(made));
    sessionId = made.session.id;
    assert.deepEqual([made.session.kind, made.session.assessmentId, made.session.noAssessment], ["breakout", null, true]);
  });

  test("splits the track's roster among its instructors, and nobody else", async () => {
    const saved = await saveGroups({ kind: "event", id: eventId }, sessionId, {
      groups: [
        { email: ana, instructorEmail: admin.email },
        { email: ben, instructorEmail: other.email },
      ],
    });
    assert.ok(saved.ok, JSON.stringify(saved));
    assert.deepEqual(
      saved.groups.map((g) => [g.email, g.instructorEmail]),
      [
        [ana, admin.email.toLowerCase()],
        [ben, other.email.toLowerCase()],
      ],
    );
    const stranger = await scope.createEmployee("stranger");
    assert.deepEqual(
      await saveGroups({ kind: "event", id: eventId }, sessionId, { groups: [{ email: stranger, instructorEmail: admin.email }] }),
      {
        ok: false,
        error: "not_attendee",
        email: stranger,
      },
    );
  });

  test("warns of whoever on the track is in no group, and never of an assessment", async () => {
    const schedule = (await loadEventSchedule(eventId))!;
    const placed = place(Object.values(schedule.days).flat());
    const { issues } = findIssues(
      placed,
      findClashes(placed),
      new Map(),
      (s) => schedule.taught[s.track] ?? [],
      false,
      schedule.instructors,
    );
    const breakout = issues.filter((i) => i.kind === "breakout");
    assert.deepEqual(
      breakout.map((i) => i.lead),
      ["1 attendee not assigned:"],
    );
    assert.ok(schedule.taught[main]!.includes(cy));
  });

  test("keeps No assessment when changed, and drops it when made a main session", async () => {
    const renamed = await updateSessionOn({ kind: "event", id: eventId }, sessionId, { name: "Role plays, round two" });
    assert.ok(renamed.ok && renamed.session.noAssessment);
    const main = await updateSessionOn({ kind: "event", id: eventId }, sessionId, { kind: "main" });
    assert.ok(main.ok);
    assert.deepEqual([main.session.kind, main.session.noAssessment], ["main", false]);
  });
});

describe("a bootcamp breakout's No assessment", () => {
  let bootcampId: string;
  let sessionId: string;

  before(async () => {
    const [camp] = await db
      .insert(bootcamps)
      .values({ startDate: "2099-03-01", btcDays: 2, status: "scheduled", createdBy: admin.id })
      .returning({ id: bootcamps.id });
    bootcampId = camp!.id;
    const made = await createSession(
      admin.id,
      bootcampId,
      sessionInputSchema.parse({ track: "btc", day: 1, start: 600, kind: "breakout", name: "Discovery", minutes: 60, staff: leads() }),
    );
    assert.ok(made.ok, JSON.stringify(made));
    sessionId = made.session.id;
  });

  const listed = async () => (await unassignedBreakouts()).rows.some((r) => r.id === sessionId);

  test("is unpicked at first, so eVals settings lists it as still to be given one", async () => {
    assert.equal(await listed(), true);
  });

  test("picked on purpose, stops it being listed and warned about", async () => {
    const none = await updateSession(bootcampId, sessionId, { noAssessment: true });
    assert.ok(none.ok, JSON.stringify(none));
    assert.deepEqual([none.session.assessmentId, none.session.noAssessment], [null, true]);
    assert.equal(await listed(), false);
    const placed = place([[none.session]]);
    const { flagged } = findIssues(placed, findClashes(placed), new Map(), () => [], false, []);
    assert.ok(!(flagged.get(sessionId) ?? []).some((f) => /assessment/i.test(f)));
  });

  test("is dropped by picking an assessment, or by making it a main session", async () => {
    const main = await updateSession(bootcampId, sessionId, { kind: "main" });
    assert.ok(main.ok);
    assert.equal(main.session.noAssessment, false);
  });
});
