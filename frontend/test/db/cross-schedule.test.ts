/**
 * Clashes across schedules, against a real database.
 *
 * A person or a room can only be in one session at a time, whichever
 * bootcamp or event each is on. Each schedule is checked against the sessions
 * of every other one on the same calendar date that one of its people leads
 * or instructs in, or that takes a room of its facility; nothing else of
 * another schedule reaches it. Those sessions are checked against, never
 * moved: they count for people and rooms, never for attendees, since another
 * schedule's attendees are not this one's.
 *
 * Here a bootcamp starting 2027-10-04 and an event share a person and a room.
 * The event's first track runs Oct 1–2 and its second Oct 4–5, so the
 * second's day 1 is the bootcamp's day 1 and the event's day 4.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

import { eq } from "drizzle-orm";

import { db } from "@/db";
import { bootcampJudges, bootcamps, eventAccess, facilities, facilityRooms } from "@/db/schema";
import { createEvent, eventInputSchema, eventTracksOf } from "@/lib/events/events";
import { eventSessionInputSchema, loadEventSchedule } from "@/lib/events/schedule";
import { availabilityOn, createSessionOn, sessionWithClashesOn } from "@/lib/scheduler/schedules";
import { scheduleIssues } from "@/lib/scheduler/issues";
import { availability, clashesOf, createSession, loadSchedule, scheduleBootcamp, sessionInputSchema } from "@/lib/scheduler/schedule";
import { PERSONAS } from "../support/access";
import { testScope, type TestUser } from "../support/seed";

const scope = testScope("crosssched");

let admin: TestUser;
let shared: string;
let bootcampOnly: string;
let room: string;
let otherRoom: string;
let bootcampId: string;
let eventId: string;
let track: string;
let bootcampSession: string;
let eventSession: string;

before(async () => {
  await scope.setUp();
  admin = await scope.createUser("admin", { ...PERSONAS.bothAdmins, events: "administrator" });
  shared = await scope.createEmployee("shared");
  bootcampOnly = await scope.createEmployee("bootcamponly");
  const [facility] = await db.insert(facilities).values({ name: "Shared facility", createdBy: admin.id }).returning();
  const [elsewhere] = await db.insert(facilities).values({ name: "Another facility", createdBy: admin.id }).returning();
  room = (await db.insert(facilityRooms).values({ facilityId: facility!.id, name: "Hall", capacity: 50 }).returning())[0]!.id;
  otherRoom = (await db.insert(facilityRooms).values({ facilityId: elsewhere!.id, name: "Annex", capacity: 10 }).returning())[0]!.id;

  const [camp] = await db
    .insert(bootcamps)
    .values({ startDate: "2027-10-04", btcDays: 2, facilityId: facility!.id, createdBy: admin.id })
    .returning();
  bootcampId = camp!.id;
  await db.insert(bootcampJudges).values([
    { bootcampId, email: shared },
    { bootcampId, email: bootcampOnly },
  ]);

  const created = await createEvent(
    admin.id,
    eventInputSchema.parse({
      name: "Cross event",
      facilityId: facility!.id,
      tracks: [
        { name: "Early", startDate: "2027-10-01", endDate: "2027-10-02" },
        { name: "Partners", startDate: "2027-10-04", endDate: "2027-10-05" },
      ],
    }),
  );
  assert.ok(created.ok, JSON.stringify(created));
  eventId = created.id;
  track = (await eventTracksOf(eventId)).find((t) => t.name === "Partners")!.id;
  await db.insert(eventAccess).values({ eventId, email: shared, level: "view" });

  const b = await createSession(
    admin.id,
    bootcampId,
    sessionInputSchema.parse({
      track: "btc",
      day: 1,
      start: 600,
      kind: "main",
      name: "Bootcamp opening",
      minutes: 60,
      roomId: room,
      staff: [{ email: shared, leader: true }],
    }),
  );
  assert.ok(b.ok, JSON.stringify(b));
  bootcampSession = b.session.id;
  const e = await createSessionOn(
    admin.id,
    { kind: "event", id: eventId },
    eventSessionInputSchema.parse({
      track,
      day: 1,
      start: 630,
      kind: "main",
      name: "Partner keynote",
      minutes: 60,
      roomId: room,
      staff: [{ email: shared, leader: true }],
    }),
  );
  assert.ok(e.ok, JSON.stringify(e));
  eventSession = e.session.id;
});
after(() => scope.tearDown());

async function facilityOf(roomId: string): Promise<string | undefined> {
  const [row] = await db.select({ facilityId: facilityRooms.facilityId }).from(facilityRooms).where(eq(facilityRooms.id, roomId));
  return row?.facilityId;
}

describe("a bootcamp's schedule", () => {
  test("carries the event's session its person and room are in, on the bootcamp's day it falls on", async () => {
    const schedule = (await loadSchedule(bootcampId))!;
    assert.deepEqual(
      schedule.outside.map((s) => [s.id, s.name, s.day, s.start, s.where]),
      [[eventSession, "Partner keynote", 1, 630, "Cross event"]],
    );
  });

  test("shows the clash with it, by person and by room, naming the event", async () => {
    const schedule = (await loadSchedule(bootcampId))!;
    const session = schedule.days.btc[0]!.find((s) => s.id === bootcampSession)!;
    const clashes = await clashesOf((await scheduleBootcamp(bootcampId))!, session);
    assert.deepEqual(clashes.map((c) => [c.name, c.where, c.what.kind]).sort(), [
      ["Partner keynote", "Cross event", "person"],
      ["Partner keynote", "Cross event", "room"],
    ]);
    assert.ok(scheduleIssues(schedule).some((i) => i.kind === "clash" && i.spots.some((s) => s.where === "Cross event")));
  });

  test("finds the event's person and room busy when adding a session then", async () => {
    const busy = await availability((await scheduleBootcamp(bootcampId))!, { day: 1, start: 660, minutes: 30 });
    assert.ok(busy.people[shared]?.some((c) => c.where === "Cross event"));
    assert.ok(busy.rooms[room]?.some((c) => c.where === "Cross event"));
  });
});

describe("an event's schedule", () => {
  test("carries the bootcamp's session, on the event's day it falls on", async () => {
    const schedule = (await loadEventSchedule(eventId))!;
    assert.deepEqual(
      schedule.outside.map((s) => [s.id, s.day, s.where]),
      [[bootcampSession, 4, "Bootcamp starting Oct 4, 2027"]],
    );
  });

  test("shows the clash with it", async () => {
    const read = (await sessionWithClashesOn({ kind: "event", id: eventId }, eventSession))!;
    assert.deepEqual(read.clashes.map((c) => [c.name, c.where, c.what.kind]).sort(), [
      ["Bootcamp opening", "Bootcamp starting Oct 4, 2027", "person"],
      ["Bootcamp opening", "Bootcamp starting Oct 4, 2027", "room"],
    ]);
  });

  test("finds the bootcamp's person busy, by the date they share", async () => {
    const busy = await availabilityOn({ kind: "event", id: eventId }, { track, day: 1, start: 600, minutes: 15 });
    assert.ok(busy!.people[shared]?.some((c) => c.where === "Bootcamp starting Oct 4, 2027"));
    const nextDay = await availabilityOn({ kind: "event", id: eventId }, { track, day: 2, start: 600, minutes: 60 });
    assert.equal(nextDay!.people[shared], undefined);
  });
});

describe("what another schedule's sessions never reach", () => {
  test("a session with none of the schedule's people and none of its facility's rooms", async () => {
    const lone = await createSession(
      admin.id,
      bootcampId,
      sessionInputSchema.parse({
        track: "btc",
        day: 1,
        start: 780,
        kind: "main",
        name: "Not theirs",
        minutes: 60,
        staff: [{ email: bootcampOnly, leader: true }],
      }),
    );
    assert.ok(lone.ok, JSON.stringify(lone));
    const schedule = (await loadEventSchedule(eventId))!;
    assert.ok(!schedule.outside.some((s) => s.id === lone.session.id));
  });

  test("a room of another facility", async () => {
    const [elsewhere] = await db
      .insert(bootcamps)
      .values({ startDate: "2027-10-04", btcDays: 1, facilityId: (await facilityOf(otherRoom))!, createdBy: admin.id })
      .returning();
    const there = await createSession(
      admin.id,
      elsewhere!.id,
      sessionInputSchema.parse({ track: "btc", day: 1, start: 630, kind: "main", name: "Elsewhere", minutes: 60, roomId: otherRoom }),
    );
    assert.ok(there.ok, JSON.stringify(there));
    const schedule = (await loadEventSchedule(eventId))!;
    assert.ok(!schedule.outside.some((s) => s.id === there.session.id));
  });

  test("counts another schedule's later day as the day of this one it falls on", async () => {
    const later = await createSession(
      admin.id,
      bootcampId,
      sessionInputSchema.parse({
        track: "btc",
        day: 2,
        start: 600,
        kind: "main",
        name: "Day two",
        minutes: 60,
        staff: [{ email: shared, leader: true }],
      }),
    );
    assert.ok(later.ok);
    // The event's track runs Oct 4–5, its days 4 and 5; the bootcamp's day 2 is Oct 5.
    const schedule = (await loadEventSchedule(eventId))!;
    assert.deepEqual(
      schedule.outside.filter((s) => s.id === later.session.id).map((s) => s.day),
      [5],
    );
  });

  test("another schedule's session is never an attendee clash, however its audience is set", async () => {
    const schedule = (await loadSchedule(bootcampId))!;
    const session = schedule.days.btc[0]!.find((s) => s.id === bootcampSession)!;
    const clashes = await clashesOf((await scheduleBootcamp(bootcampId))!, session);
    assert.ok(!clashes.some((c) => c.what.kind === "audience"));
  });
});
