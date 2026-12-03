/**
 * An event's schedule on the Training scheduler, against a real database.
 *
 * An event's sessions live in `schedule_sessions` beside a bootcamp's and are
 * written by the same rules (`lib/scheduler/schedule.ts`) through an event
 * owner (`lib/events/schedule.ts`). What is particular to an event, and so
 * checked here:
 *
 *   * its tracks start on days of their own, so two sessions clash by the day
 *     of the event they share, not by their track-day numbers;
 *   * who can run a session is its Events Administrators and the people on its
 *     Access controls;
 *   * a session is main or unstructured, taught to All or General;
 *   * a session's track is held twice, in `track` and `event_track_id`, and a
 *     move between tracks keeps the two the same;
 *   * copying a track copies its sessions with their staff, not their rooms.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";

import { db } from "@/db";
import { additionalStaff, facilities, facilityRooms, scheduleSessions } from "@/db/schema";
import { createEvent, eventInputSchema, eventTracksOf, updateEvent } from "@/lib/events/events";
import { eventSessionInputSchema, loadEventSchedule } from "@/lib/events/schedule";
import {
  availabilityOn,
  createSessionOn,
  deleteSessionOn,
  saveLayoutOn,
  sessionWithClashesOn,
  updateSessionOn,
} from "@/lib/scheduler/schedules";
import { PERSONAS } from "../support/access";
import { TEST_EMAIL_DOMAIN } from "../support/db";
import { testScope, type TestUser } from "../support/seed";

const scope = testScope("evsched");

let admin: TestUser;
let eventId: string;
/** Track One runs event days 1–3, Track Two event days 2–3: Track Two's day 1 is Track One's day 2. */
let one: string;
let two: string;
let room: string;
const staffer = `evsched_staffer@${TEST_EMAIL_DOMAIN}`;
const outsider = `evsched_outsider@${TEST_EMAIL_DOMAIN}`;

const session = (over: Record<string, unknown>) =>
  eventSessionInputSchema.parse({ kind: "main", name: "Session", minutes: 60, staff: [], ...over });

before(async () => {
  await scope.setUp();
  admin = await scope.createUser("admin", PERSONAS.eventsAdmin);
  const [facility] = await db.insert(facilities).values({ name: "Event schedule facility", createdBy: admin.id }).returning();
  const [made] = await db.insert(facilityRooms).values({ facilityId: facility!.id, name: "Room A", capacity: 20 }).returning();
  room = made!.id;
  const created = await createEvent(
    admin.id,
    eventInputSchema.parse({
      name: "Event schedule",
      facilityId: facility!.id,
      tracks: [
        { name: "Track One", startDate: "2027-03-01", endDate: "2027-03-03" },
        { name: "Track Two", startDate: "2027-03-02", endDate: "2027-03-03" },
      ],
    }),
  );
  assert.ok(created.ok, JSON.stringify(created));
  eventId = created.id;
  const tracks = await eventTracksOf(eventId);
  one = tracks.find((t) => t.name === "Track One")!.id;
  two = tracks.find((t) => t.name === "Track Two")!.id;
  await db.insert(additionalStaff).values({ eventId, email: staffer, level: "view" });
});
after(() => scope.tearDown());

describe("loading an event's schedule", () => {
  test("has its tracks in order, with the day of the event each starts on", async () => {
    const schedule = await loadEventSchedule(eventId);
    assert.deepEqual(
      schedule!.event.tracks.map((t) => [t.name, t.startDay, t.days]),
      [
        ["Track One", 1, 3],
        ["Track Two", 2, 2],
      ],
    );
    assert.equal(schedule!.days[one]!.length, 3);
    assert.equal(schedule!.days[two]!.length, 2);
    assert.deepEqual(
      schedule!.rooms.map((r) => r.name),
      ["Room A"],
    );
  });

  test("anyone on its Access controls can run a session, beside the Events Administrators", async () => {
    const schedule = await loadEventSchedule(eventId);
    const pool = new Map(schedule!.instructors.map((i) => [i.email, i.role]));
    assert.equal(pool.get(admin.email), "administrator");
    assert.equal(pool.get(staffer), "staff");
    assert.equal(pool.has(outsider), false);
  });

  test("an event that does not exist has no schedule", async () => {
    assert.equal(await loadEventSchedule(randomUUID()), null);
  });
});

describe("clashes across tracks", () => {
  let first: string;

  test("a session on Track One's day 2 makes its person and room busy on Track Two's day 1, the same day of the event", async () => {
    const made = await createSessionOn(
      admin.id,
      { kind: "event", id: eventId },
      session({ track: one, day: 2, start: 600, name: "First", roomId: room, staff: [{ email: staffer, leader: true }] }),
    );
    assert.ok(made.ok, JSON.stringify(made));
    first = made.session.id;
    const busy = await availabilityOn({ kind: "event", id: eventId }, { track: two, day: 1, start: 600, minutes: 60 });
    assert.deepEqual(Object.keys(busy!.people), [staffer]);
    assert.deepEqual(Object.keys(busy!.rooms), [room]);
  });

  test("on another day of the event nobody is busy", async () => {
    const busy = await availabilityOn({ kind: "event", id: eventId }, { track: two, day: 2, start: 600, minutes: 60 });
    assert.deepEqual(busy!.people, {});
    assert.deepEqual(busy!.rooms, {});
  });

  test("a room busy then is allowed, and the session shows what it is busy with", async () => {
    const made = await createSessionOn(
      admin.id,
      { kind: "event", id: eventId },
      session({ track: two, day: 1, start: 600, name: "Same room", roomId: room }),
    );
    assert.ok(made.ok, JSON.stringify(made));
    assert.deepEqual(
      (await sessionWithClashesOn({ kind: "event", id: eventId }, made.session.id))!.clashes.map((c) => [c.name, c.day, c.what.kind]),
      [["First", 2, "room"]],
    );
    assert.deepEqual(await deleteSessionOn({ kind: "event", id: eventId }, made.session.id), { ok: true });
  });

  test("a person busy then is allowed, and the session shows the clash", async () => {
    const made = await createSessionOn(
      admin.id,
      { kind: "event", id: eventId },
      session({ track: two, day: 1, start: 600, name: "Second", staff: [{ email: staffer, leader: true }] }),
    );
    assert.ok(made.ok, JSON.stringify(made));
    const read = await sessionWithClashesOn({ kind: "event", id: eventId }, made.session.id);
    assert.deepEqual(
      read!.clashes.map((c) => [c.name, c.what.kind]),
      [["First", "person"]],
    );
    const firstRead = await sessionWithClashesOn({ kind: "event", id: eventId }, first);
    assert.deepEqual(
      firstRead!.clashes.map((c) => [c.name, c.what.kind]),
      [["Second", "person"]],
    );
  });

  test("availability on a track the event does not have is not found", async () => {
    assert.equal(await availabilityOn({ kind: "event", id: eventId }, { track: randomUUID(), day: 1, start: 600, minutes: 60 }), null);
  });
});

describe("what a session may be", () => {
  test("someone not on the event cannot run one", async () => {
    const made = await createSessionOn(
      admin.id,
      { kind: "event", id: eventId },
      session({ track: one, day: 1, start: 720, staff: [{ email: outsider, leader: true }] }),
    );
    assert.ok(!made.ok && made.error === "not_instructor" && made.email === outsider, JSON.stringify(made));
  });

  test("a breakout can be added, and an assessment is never taken", () => {
    assert.equal(eventSessionInputSchema.safeParse({ track: one, day: 1, kind: "breakout", name: "B", minutes: 60 }).success, true);
    const parsed = eventSessionInputSchema.parse({
      track: one,
      day: 1,
      kind: "breakout",
      name: "B",
      minutes: 60,
      assessmentId: randomUUID(),
    });
    assert.equal("assessmentId" in parsed, false);
    assert.equal("noAssessment" in parsed, false);
  });

  test("its audience is All or General", () => {
    const base = { track: one, day: 1, kind: "main", name: "M", minutes: 60 };
    assert.equal(eventSessionInputSchema.safeParse({ ...base, audience: "general" }).success, true);
    assert.equal(eventSessionInputSchema.safeParse({ ...base, audience: "both" }).success, true);
    assert.equal(eventSessionInputSchema.safeParse({ ...base, audience: "sales" }).success, false);
  });

  test("a day past its track's last is refused", async () => {
    const made = await createSessionOn(admin.id, { kind: "event", id: eventId }, session({ track: two, day: 3 }));
    assert.ok(!made.ok && made.error === "no_day", JSON.stringify(made));
  });

  test("a new session defaults to All and takes General when asked", async () => {
    const all = await createSessionOn(admin.id, { kind: "event", id: eventId }, session({ track: one, day: 3, start: 540, name: "All" }));
    const general = await createSessionOn(
      admin.id,
      { kind: "event", id: eventId },
      session({ track: one, day: 3, start: 660, name: "General", audience: "general" }),
    );
    assert.ok(all.ok && general.ok);
    assert.equal(all.session.audience, "both");
    assert.equal(general.session.audience, "general");
  });
});

describe("changing, moving and removing a session", () => {
  let moving: string;

  before(async () => {
    const made = await createSessionOn(
      admin.id,
      { kind: "event", id: eventId },
      session({ track: one, day: 1, start: 540, name: "Moving" }),
    );
    assert.ok(made.ok, JSON.stringify(made));
    moving = made.session.id;
  });

  test("an edit changes only what it names", async () => {
    const changed = await updateSessionOn({ kind: "event", id: eventId }, moving, { name: "Moved", minutes: 90, audience: "general" });
    assert.ok(changed.ok, JSON.stringify(changed));
    assert.deepEqual(
      [changed.session.name, changed.session.minutes, changed.session.audience, changed.session.start],
      ["Moved", 90, "general", 540],
    );
  });

  test("a move to another track keeps both of its track columns that track", async () => {
    const schedule = await loadEventSchedule(eventId);
    const keep = (sessions: { id: string; start: number; minutes: number; lane: number }[]) =>
      sessions.map((s) => ({ id: s.id, start: s.start, minutes: s.minutes, lane: s.lane }));
    const target = schedule!.days[two]![1]!;
    const saved = await saveLayoutOn(
      { kind: "event", id: eventId },
      {
        days: [
          { track: one, day: 1, sessions: keep(schedule!.days[one]![0]!.filter((s) => s.id !== moving)) },
          { track: two, day: 2, sessions: [...keep(target), { id: moving, start: 480, minutes: 90, lane: 0 }] },
        ],
      },
    );
    assert.deepEqual(saved, { ok: true });
    const [row] = await db
      .select({ track: scheduleSessions.track, eventTrackId: scheduleSessions.eventTrackId, day: scheduleSessions.day })
      .from(scheduleSessions)
      .where(eq(scheduleSessions.id, moving));
    assert.deepEqual(row, { track: two, eventTrackId: two, day: 2 });
  });

  test("a layout that no longer matches what a day holds is stale", async () => {
    const saved = await saveLayoutOn({ kind: "event", id: eventId }, { days: [{ track: two, day: 2, sessions: [] }] });
    assert.deepEqual(saved, { ok: false, error: "stale" });
  });

  test("another event's id reaches none of its sessions", async () => {
    const other = await createEvent(
      admin.id,
      eventInputSchema.parse({ name: "Another event", tracks: [{ name: "Only", startDate: "2027-04-01", endDate: "2027-04-01" }] }),
    );
    assert.ok(other.ok);
    assert.deepEqual(await updateSessionOn({ kind: "event", id: other.id }, moving, { name: "Taken" }), { ok: false, error: "not_found" });
    assert.deepEqual(await deleteSessionOn({ kind: "event", id: other.id }, moving), { ok: false, error: "not_found" });
    assert.equal(await sessionWithClashesOn({ kind: "event", id: other.id }, moving), null);
  });

  test("removing it takes it off, and removing it again finds nothing", async () => {
    assert.deepEqual(await deleteSessionOn({ kind: "event", id: eventId }, moving), { ok: true });
    assert.deepEqual(await deleteSessionOn({ kind: "event", id: eventId }, moving), { ok: false, error: "not_found" });
  });
});

describe("changing the event's tracks", () => {
  const trackInput = (t: { id: string; name: string; startDate: string; endDate: string }) => ({
    id: t.id,
    name: t.name,
    startDate: t.startDate,
    endDate: t.endDate,
    hotelFrom: null,
    hotelTo: null,
    ruleGroupId: null,
  });

  test("a new track copied from another starts with its sessions and staff, but none of its rooms", async () => {
    await createSessionOn(
      admin.id,
      { kind: "event", id: eventId },
      session({
        track: two,
        day: 2,
        start: 840,
        name: "Roomed",
        roomId: room,
        audience: "general",
        staff: [{ email: staffer, leader: true }],
      }),
    );
    const tracks = await eventTracksOf(eventId);
    const source = (await loadEventSchedule(eventId))!.days[two]!.flat();
    const updated = await updateEvent(
      eventId,
      admin.id,
      {
        tracks: [
          ...tracks.map(trackInput),
          {
            name: "Copied",
            startDate: "2027-03-02",
            endDate: "2027-03-03",
            hotelFrom: null,
            hotelTo: null,
            ruleGroupId: null,
            copyFrom: two,
          },
        ],
      },
      true,
    );
    assert.ok(updated.ok, JSON.stringify(updated));
    const schedule = await loadEventSchedule(eventId);
    const copied = schedule!.event.tracks.find((t) => t.name === "Copied")!;
    const sessions = schedule!.days[copied.id]!.flat();
    assert.deepEqual(
      sessions.map((s) => [s.name, s.day, s.start, s.audience, s.staff.map((p) => [p.email, p.leader]), s.roomId]).sort(),
      source.map((s) => [s.name, s.day, s.start, s.audience, s.staff.map((p) => [p.email, p.leader]), null]).sort(),
    );
    const rows = await db
      .select({ track: scheduleSessions.track, eventTrackId: scheduleSessions.eventTrackId })
      .from(scheduleSessions)
      .where(eq(scheduleSessions.eventTrackId, copied.id));
    assert.ok(rows.length > 0 && rows.every((r) => r.track === copied.id));
  });

  test("a shorter track loses the sessions on the days it no longer has", async () => {
    const tracks = await eventTracksOf(eventId);
    await updateEvent(
      eventId,
      admin.id,
      { tracks: tracks.map((t) => trackInput(t.id === one ? { ...t, endDate: t.startDate } : t)) },
      true,
    );
    const left = await db
      .select({ day: scheduleSessions.day })
      .from(scheduleSessions)
      .where(and(eq(scheduleSessions.eventTrackId, one)));
    assert.ok(
      left.every((r) => r.day <= 1),
      JSON.stringify(left),
    );
  });

  test("a track removed from the event takes its sessions with it", async () => {
    const tracks = await eventTracksOf(eventId);
    await updateEvent(eventId, admin.id, { tracks: tracks.filter((t) => t.id !== two).map(trackInput) }, true);
    const left = await db.select({ id: scheduleSessions.id }).from(scheduleSessions).where(eq(scheduleSessions.eventTrackId, two));
    assert.deepEqual(left, []);
  });
});
