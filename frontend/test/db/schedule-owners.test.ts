/**
 * Who a session belongs to, as the database enforces it.
 *
 * `schedule_sessions` holds a bootcamp's sessions and an event's. Its checks
 * keep the two apart: a session belongs to exactly one, a bootcamp session is
 * on one of the four fixed tracks and never taught to "general", and an event
 * session's `track` is the same track as its `event_track_id`. Deleting an
 * event, a track or a bootcamp takes its sessions with it.
 *
 * And the migration that brought event sessions into this table: an old
 * `event_sessions` row is copied once, with its presenter kept at the top of
 * its description, however many times the migration runs.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

import { pool } from "@/db";
import { PERSONAS } from "../support/access";
import { testScope, type TestUser } from "../support/seed";

const scope = testScope("schedowner");

let admin: TestUser;
let bootcampId: string;
let eventId: string;
let trackId: string;
let otherTrackId: string;

const one = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows[0];

/** A session row as raw SQL writes it, so the database's own checks are what is tested. */
function insert(values: Record<string, unknown>) {
  const row = { day: 1, start_minute: 540, minutes: 60, kind: "main", audience: "both", name: "Raw", ...values };
  const columns = Object.keys(row);
  return pool.query(
    `insert into schedule_sessions (${columns.join(", ")}) values (${columns.map((_, i) => `$${i + 1}`).join(", ")}) returning id`,
    Object.values(row),
  );
}

const refused = (work: Promise<unknown>) => assert.rejects(work, /violates check constraint "schedule_sessions_(track|audience)_check"/);

before(async () => {
  await scope.setUp();
  admin = await scope.createUser("admin", PERSONAS.bothAdmins);
  bootcampId = (
    await one(`insert into bootcamps (start_date, btc_days, int_days, created_by) values ('2027-05-03', 4, 3, $1) returning id`, [admin.id])
  ).id;
  eventId = (await one(`insert into events (name, start_date, created_by) values ('Owners', '2027-05-03', $1) returning id`, [admin.id]))
    .id;
  trackId = (await one(`insert into event_tracks (event_id, name, start_day, days) values ($1, 'A', 1, 2) returning id`, [eventId])).id;
  otherTrackId = (await one(`insert into event_tracks (event_id, name, start_day, days) values ($1, 'B', 1, 2) returning id`, [eventId]))
    .id;
});
after(() => scope.tearDown());

describe("a session belongs to one schedule", () => {
  test("a bootcamp session on one of the four tracks is kept", async () => {
    for (const track of ["btc", "int", "btc_se", "int_se"]) {
      await insert({ bootcamp_id: bootcampId, track });
    }
  });

  test("an event session whose track is its event track is kept", async () => {
    await insert({ event_id: eventId, event_track_id: trackId, track: trackId });
  });

  test("one on both a bootcamp and an event is refused", async () => {
    await refused(insert({ bootcamp_id: bootcampId, event_id: eventId, event_track_id: trackId, track: trackId }));
    await refused(insert({ bootcamp_id: bootcampId, event_id: eventId, track: "btc" }));
  });

  test("one on neither is refused", async () => {
    await refused(insert({ track: "btc" }));
  });

  test("a bootcamp session on any other track is refused", async () => {
    await refused(insert({ bootcamp_id: bootcampId, track: trackId }));
    await refused(insert({ bootcamp_id: bootcampId, track: "general" }));
    await refused(insert({ bootcamp_id: bootcampId, event_track_id: trackId, track: "btc" }));
  });

  test("an event session whose two track columns disagree, or name no event track, is refused", async () => {
    await refused(insert({ event_id: eventId, event_track_id: trackId, track: otherTrackId }));
    await refused(insert({ event_id: eventId, event_track_id: trackId, track: "btc" }));
    await refused(insert({ event_id: eventId, track: trackId }));
  });

  test("'general' is an event audience; a bootcamp session cannot hold it", async () => {
    await insert({ event_id: eventId, event_track_id: trackId, track: trackId, audience: "general" });
    await refused(insert({ bootcamp_id: bootcampId, track: "btc", audience: "general" }));
  });
});

describe("removing a schedule removes its sessions", () => {
  test("deleting an event track deletes its sessions and no other track's", async () => {
    const kept = (await insert({ event_id: eventId, event_track_id: otherTrackId, track: otherTrackId })).rows[0].id;
    const gone = (await insert({ event_id: eventId, event_track_id: trackId, track: trackId })).rows[0].id;
    await pool.query("delete from event_tracks where id = $1", [trackId]);
    assert.equal(await one("select id from schedule_sessions where id = $1", [gone]), undefined);
    assert.ok(await one("select id from schedule_sessions where id = $1", [kept]));
  });

  test("deleting an event deletes all of its sessions", async () => {
    const id = (await one(`insert into events (name, start_date, created_by) values ('Gone', '2027-05-03', $1) returning id`, [admin.id]))
      .id;
    const track = (await one(`insert into event_tracks (event_id, name) values ($1, 'T') returning id`, [id])).id;
    await insert({ event_id: id, event_track_id: track, track });
    await pool.query("delete from events where id = $1", [id]);
    assert.equal((await one("select count(*)::int as n from schedule_sessions where event_id = $1", [id])).n, 0);
  });

  test("deleting a bootcamp deletes its sessions and leaves an event's alone", async () => {
    const id = (await one(`insert into bootcamps (start_date, btc_days, created_by) values ('2027-06-07', 2, $1) returning id`, [admin.id]))
      .id;
    await insert({ bootcamp_id: id, track: "btc" });
    const before = (await one("select count(*)::int as n from schedule_sessions where event_id = $1", [eventId])).n;
    await pool.query("delete from bootcamps where id = $1", [id]);
    assert.equal((await one("select count(*)::int as n from schedule_sessions where bootcamp_id = $1", [id])).n, 0);
    assert.equal((await one("select count(*)::int as n from schedule_sessions where event_id = $1", [eventId])).n, before);
  });
});

describe("the migration that brought event sessions over", () => {
  const migration = readFileSync(path.join(process.cwd(), "drizzle/20261202154818_schedule_sessions_for_events.sql"), "utf8");

  test("copies an old event session once, keeping its presenter at the top of its description", async () => {
    const legacy = randomUUID();
    const bare = randomUUID();
    await pool.query(
      `insert into event_sessions (id, event_id, track_id, day, start_minute, minutes, lane, name, description, presenter, created_by)
       values ($1, $3, $4, 2, 600, 45, 1, 'Legacy', 'What it covers', ' Pat Presenter ', $5),
              ($2, $3, $4, 1, 540, 30, 0, 'Bare', '', '', $5)`,
      [legacy, bare, eventId, otherTrackId, admin.id],
    );
    await pool.query(migration);
    await pool.query(migration);
    const copied = await one("select * from schedule_sessions where id = $1", [legacy]);
    assert.deepEqual(
      {
        event: copied.event_id,
        track: copied.track,
        eventTrack: copied.event_track_id,
        day: copied.day,
        start: copied.start_minute,
        minutes: copied.minutes,
        lane: copied.lane,
        kind: copied.kind,
        audience: copied.audience,
        description: copied.description,
      },
      {
        event: eventId,
        track: otherTrackId,
        eventTrack: otherTrackId,
        day: 2,
        start: 600,
        minutes: 45,
        lane: 1,
        kind: "main",
        audience: "both",
        description: "Presenter: Pat Presenter\n\nWhat it covers",
      },
    );
    assert.equal((await one("select description from schedule_sessions where id = $1", [bare])).description, "");
    assert.equal((await one("select count(*)::int as n from schedule_sessions where id in ($1, $2)", [legacy, bare])).n, 2);
  });
});
