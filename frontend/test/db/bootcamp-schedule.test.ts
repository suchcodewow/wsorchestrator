/**
 * A bootcamp's schedule, against a real database: the rules every session of
 * the Training scheduler is written by, pinned so a change to the shared
 * scheduler (which events now use too) cannot quietly change a bootcamp's.
 *
 * The four tracks run as long as their class: Bootcamp and SE Bootcamp for the
 * bootcamp's BTC days, Intermediate and SE Intermediate for its INT days, and
 * day N of every track is the same calendar day. A new session must fit in the
 * time free where it goes; making one longer must not push the next. A busy
 * room is refused, a busy person is allowed and shown. A class and its SE track
 * are the same people, so a session for engineers beside one for both clashes.
 * Who can run a session is the Training administrators and the bootcamp's
 * guest judges. A layout that no longer matches the days it names is stale.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

import { db } from "@/db";
import { additionalStaff, bootcamps, facilities, facilityRooms, scheduleSessions } from "@/db/schema";
import {
  availability,
  clashesOf,
  createSession,
  deleteSession,
  getSession,
  instructorPool,
  loadSchedule,
  saveLayout,
  scheduleBootcamp,
  sessionInputSchema,
  updateSession,
} from "@/lib/scheduler/schedule";
import { PERSONAS } from "../support/access";
import { TEST_EMAIL_DOMAIN } from "../support/db";
import { testScope, type TestUser } from "../support/seed";

const scope = testScope("bcsched");

let admin: TestUser;
let judge: string;
let bootcampId: string;
let roomA: string;
let roomB: string;
const outsider = `bcsched_outsider@${TEST_EMAIL_DOMAIN}`;

const input = (over: Record<string, unknown>) => sessionInputSchema.parse({ kind: "main", name: "Session", minutes: 60, ...over });

before(async () => {
  await scope.setUp();
  admin = await scope.createUser("admin", PERSONAS.trainingAdmin);
  judge = await scope.createEmployee("judge");
  const [facility] = await db.insert(facilities).values({ name: "Bootcamp schedule facility", createdBy: admin.id }).returning();
  const rooms = await db
    .insert(facilityRooms)
    .values([
      { facilityId: facility!.id, name: "Room A", capacity: 20, position: 0 },
      { facilityId: facility!.id, name: "Room B", capacity: 20, position: 1 },
    ])
    .returning();
  roomA = rooms[0]!.id;
  roomB = rooms[1]!.id;
  const [made] = await db
    .insert(bootcamps)
    .values({ startDate: "2027-08-02", btcDays: 4, intDays: 3, facilityId: facility!.id, createdBy: admin.id })
    .returning({ id: bootcamps.id });
  bootcampId = made!.id;
  await db.insert(additionalStaff).values({ bootcampId, email: judge });
});
after(() => scope.tearDown());

describe("a bootcamp's schedule", () => {
  test("has each track's days, as long as its class", async () => {
    const schedule = await loadSchedule(bootcampId);
    assert.deepEqual(Object.fromEntries(Object.entries(schedule!.days).map(([t, d]) => [t, d.length])), {
      btc: 4,
      int: 3,
      btc_se: 4,
      int_se: 3,
    });
    assert.deepEqual(
      schedule!.rooms.map((r) => r.name),
      ["Room A", "Room B"],
    );
  });

  test("its instructors are the Training administrators and its guest judges", async () => {
    const pool = new Map((await instructorPool(bootcampId)).map((i) => [i.email, i.role]));
    assert.equal(pool.get(admin.email), "administrator");
    assert.equal(pool.get(judge), "staff");
    assert.equal(pool.has(outsider), false);
  });
});

describe("adding sessions", () => {
  let opening: string;

  test("goes where it is put, taught to both on a class and to engineers on an SE track", async () => {
    const made = await createSession(
      admin.id,
      bootcampId,
      input({ track: "btc", day: 1, start: 540, name: "Opening", roomId: roomA, staff: [{ email: admin.email, leader: true }] }),
    );
    assert.ok(made.ok, JSON.stringify(made));
    opening = made.session.id;
    assert.deepEqual(
      [
        made.session.track,
        made.session.day,
        made.session.start,
        made.session.minutes,
        made.session.lane,
        made.session.audience,
        made.session.roomId,
      ],
      ["btc", 1, 540, 60, 0, "both", roomA],
    );
    assert.deepEqual(made.session.staff, [{ email: admin.email, fullName: "admin", leader: true, roomId: null }]);
    const se = await createSession(admin.id, bootcampId, input({ track: "btc_se", day: 2, start: 540, name: "SE" }));
    assert.ok(se.ok && se.session.audience === "engineers");
  });

  test("left without a start, goes straight after the day's last session", async () => {
    const made = await createSession(admin.id, bootcampId, input({ track: "btc", day: 1, name: "Next" }));
    assert.ok(made.ok, JSON.stringify(made));
    assert.equal(made.session.start, 600);
  });

  test("a day past its track's last is refused", async () => {
    for (const [track, day] of [
      ["btc", 5],
      ["int", 4],
      ["int_se", 4],
    ] as const) {
      const made = await createSession(admin.id, bootcampId, input({ track, day }));
      assert.ok(!made.ok && made.error === "no_day", `${track} ${day}`);
    }
  });

  test("one that would push another later is refused", async () => {
    const made = await createSession(admin.id, bootcampId, input({ track: "btc", day: 1, start: 570, minutes: 120 }));
    assert.ok(!made.ok && made.error === "no_room", JSON.stringify(made));
  });

  test("staff without exactly one leader, or with someone who is not an instructor, is refused", async () => {
    const leaderless = await createSession(
      admin.id,
      bootcampId,
      input({ track: "int", day: 1, start: 540, staff: [{ email: admin.email, leader: false }] }),
    );
    assert.ok(!leaderless.ok && leaderless.error === "no_leader");
    const outside = await createSession(
      admin.id,
      bootcampId,
      input({ track: "int", day: 1, start: 540, staff: [{ email: outsider, leader: true }] }),
    );
    assert.ok(!outside.ok && outside.error === "not_instructor" && outside.email === outsider);
  });

  test("a room busy then on another track is allowed, and both sessions show it", async () => {
    const made = await createSession(admin.id, bootcampId, input({ track: "int", day: 1, start: 540, name: "Same room", roomId: roomA }));
    assert.ok(made.ok, JSON.stringify(made));
    const bootcamp = (await scheduleBootcamp(bootcampId))!;
    assert.deepEqual(
      (await clashesOf(bootcamp, made.session)).map((c) => [c.name, c.track, c.day, c.what.kind]),
      [["Opening", "btc", 1, "room"]],
    );
    const opened = (await getSession(bootcampId, opening))!;
    assert.deepEqual(
      (await clashesOf(bootcamp, opened)).map((c) => [c.name, c.what.kind]),
      [["Same room", "room"]],
    );
    assert.deepEqual(await deleteSession(bootcampId, made.session.id), { ok: true });
  });

  test("a person busy then is allowed, and both sessions show it", async () => {
    const made = await createSession(
      admin.id,
      bootcampId,
      input({ track: "int", day: 1, start: 540, name: "Busy lead", roomId: roomB, staff: [{ email: admin.email, leader: true }] }),
    );
    assert.ok(made.ok, JSON.stringify(made));
    const bootcamp = (await scheduleBootcamp(bootcampId))!;
    assert.deepEqual(
      (await clashesOf(bootcamp, made.session)).map((c) => [c.name, c.what.kind]),
      [["Opening", "person"]],
    );
    const busy = await availability(bootcamp, { day: 1, start: 540, minutes: 60 });
    assert.deepEqual(Object.keys(busy.people), [admin.email]);
    assert.deepEqual(Object.keys(busy.rooms).sort(), [roomA, roomB].sort());
    assert.ok(opening);
  });

  test("engineers taught beside a class's session for both clash; a different day does not", async () => {
    const made = await createSession(
      admin.id,
      bootcampId,
      input({ track: "btc_se", day: 1, start: 540, name: "Engineers", audience: "engineers" }),
    );
    assert.ok(made.ok, JSON.stringify(made));
    const bootcamp = (await scheduleBootcamp(bootcampId))!;
    assert.deepEqual(
      (await clashesOf(bootcamp, made.session)).map((c) => [c.name, c.what.kind === "audience" && c.what.group]),
      [["Opening", "engineers"]],
    );
    const later = await createSession(admin.id, bootcampId, input({ track: "btc_se", day: 3, start: 540, audience: "engineers" }));
    assert.ok(later.ok);
    assert.deepEqual(await clashesOf(bootcamp, later.session), []);
  });
});

describe("changing a session", () => {
  let first: string;
  let second: string;

  before(async () => {
    const a = await createSession(admin.id, bootcampId, input({ track: "int", day: 2, start: 540, name: "First" }));
    const b = await createSession(admin.id, bootcampId, input({ track: "int", day: 2, start: 600, name: "Second" }));
    assert.ok(a.ok && b.ok);
    first = a.session.id;
    second = b.session.id;
  });

  test("an edit changes only what it names", async () => {
    const changed = await updateSession(bootcampId, first, { name: "First, renamed", audience: "sales", color: "teal" });
    assert.ok(changed.ok, JSON.stringify(changed));
    assert.deepEqual(
      [changed.session.name, changed.session.audience, changed.session.color, changed.session.start, changed.session.minutes],
      ["First, renamed", "sales", "teal", 540, 60],
    );
  });

  test("made longer into the next session, it is refused", async () => {
    const changed = await updateSession(bootcampId, first, { minutes: 90 });
    assert.ok(!changed.ok && changed.error === "no_room");
  });

  test("a guest judge can be added to its staff", async () => {
    const changed = await updateSession(bootcampId, second, { staff: [{ email: judge, leader: true }] });
    assert.ok(changed.ok, JSON.stringify(changed));
    assert.deepEqual(
      changed.session.staff.map((s) => [s.email, s.leader]),
      [[judge, true]],
    );
  });

  test("someone already on it stays after they stop being an instructor", async () => {
    await db.delete(additionalStaff).where(eq(additionalStaff.email, judge));
    const changed = await updateSession(bootcampId, second, { name: "Second, renamed" });
    assert.ok(changed.ok, JSON.stringify(changed));
    assert.deepEqual(
      changed.session.staff.map((s) => s.email),
      [judge],
    );
    await db.insert(additionalStaff).values({ bootcampId, email: judge });
  });

  test("a session of another bootcamp cannot be reached through this one", async () => {
    const [other] = await db.insert(bootcamps).values({ startDate: "2027-09-06", btcDays: 1, createdBy: admin.id }).returning();
    assert.deepEqual(await updateSession(other!.id, first, { name: "Taken" }), { ok: false, error: "not_found" });
    assert.deepEqual(await deleteSession(other!.id, first), { ok: false, error: "not_found" });
    assert.equal(await getSession(other!.id, first), null);
  });
});

describe("rearranging the schedule", () => {
  test("a session moved to another day saves on both days", async () => {
    const schedule = (await loadSchedule(bootcampId))!;
    const day2 = schedule.days.int[1]!;
    const moved = day2.find((s) => s.name === "Second, renamed")!;
    const keep = (sessions: typeof day2) => sessions.map((s) => ({ id: s.id, start: s.start, minutes: s.minutes, lane: s.lane }));
    const saved = await saveLayout(bootcampId, {
      days: [
        { track: "int", day: 2, sessions: keep(day2.filter((s) => s.id !== moved.id)) },
        { track: "int", day: 3, sessions: [...keep(schedule.days.int[2]!), { id: moved.id, start: 780, minutes: 45, lane: 0 }] },
      ],
    });
    assert.deepEqual(saved, { ok: true });
    const [row] = await db
      .select({
        track: scheduleSessions.track,
        day: scheduleSessions.day,
        start: scheduleSessions.start,
        minutes: scheduleSessions.minutes,
      })
      .from(scheduleSessions)
      .where(eq(scheduleSessions.id, moved.id));
    assert.deepEqual(row, { track: "int", day: 3, start: 780, minutes: 45 });
  });

  test("a layout that no longer matches what a day holds is stale, and changes nothing", async () => {
    assert.deepEqual(await saveLayout(bootcampId, { days: [{ track: "int", day: 3, sessions: [] }] }), { ok: false, error: "stale" });
    assert.equal((await loadSchedule(bootcampId))!.days.int[2]!.length, 1);
  });

  test("overlapping sessions in one lane are refused", async () => {
    const day = (await loadSchedule(bootcampId))!.days.btc[0]!;
    const crowded = day.map((s) => ({ id: s.id, start: 540, minutes: s.minutes, lane: 0 }));
    assert.deepEqual(await saveLayout(bootcampId, { days: [{ track: "btc", day: 1, sessions: crowded }] }), {
      ok: false,
      error: "overlap",
    });
  });

  test("a day past the track's last is refused", async () => {
    assert.deepEqual(await saveLayout(bootcampId, { days: [{ track: "int", day: 4, sessions: [] }] }), { ok: false, error: "no_day" });
  });
});

describe("removing a session", () => {
  test("takes it off, and removing it again finds nothing", async () => {
    const made = await createSession(admin.id, bootcampId, input({ track: "btc", day: 4, start: 540 }));
    assert.ok(made.ok);
    assert.deepEqual(await deleteSession(bootcampId, made.session.id), { ok: true });
    assert.deepEqual(await deleteSession(bootcampId, made.session.id), { ok: false, error: "not_found" });
  });
});
