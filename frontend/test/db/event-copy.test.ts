/**
 * Copying one event's schedule into another, against a real database.
 *
 * Each of the target's tracks is filled from the source's track of the same
 * name, or else from the one in the same place. Sessions keep their day of
 * their track and who runs them, checklists come with the days copied, and a
 * day the target's track does not run is left out and said so.
 *
 * Here the source has Main (2 days) and Partners (2 days), and the target
 * Main (2 days) and Workshop (1 day): Main fills Main, and Partners, in the
 * same place, fills Workshop's one day. A copy can also take only some of
 * what it would bring: the sessions without who runs them, or the checklists alone.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

import { db } from "@/db";
import { scheduleSessions } from "@/db/schema";
import { createEvent, eventInputSchema, eventTracksOf } from "@/lib/events/events";
import { loadEventSchedule } from "@/lib/events/schedule";
import { addChecklistItem, listDayItems } from "@/lib/scheduler/checklist";
import { copyScheduleOn, copySourcesOn, createSessionOn } from "@/lib/scheduler/schedules";
import { eventSessionInputSchema } from "@/lib/events/schedule";
import { PERSONAS } from "../support/access";
import { testScope, type TestUser } from "../support/seed";

const scope = testScope("evcopy");

let admin: TestUser;
let source: string;
let target: string;
const tracksOf = async (id: string) => Object.fromEntries((await eventTracksOf(id)).map((t) => [t.name, t.id]));

before(async () => {
  await scope.setUp();
  admin = await scope.createUser("admin", PERSONAS.eventsAdmin);
  const make = async (name: string, tracks: { name: string; startDate: string; endDate: string }[]) => {
    const created = await createEvent(admin.id, eventInputSchema.parse({ name, tracks }));
    assert.ok(created.ok, JSON.stringify(created));
    return created.id;
  };
  source = await make("evcopy Source", [
    { name: "Main", startDate: "2027-05-03", endDate: "2027-05-04" },
    { name: "Partners", startDate: "2027-05-05", endDate: "2027-05-06" },
  ]);
  target = await make("evcopy Target", [
    { name: "Main", startDate: "2027-09-06", endDate: "2027-09-07" },
    { name: "Workshop", startDate: "2027-09-08", endDate: "2027-09-08" },
  ]);
  const t = await tracksOf(source);
  const session = async (track: string, day: number, name: string) => {
    const made = await createSessionOn(
      admin.id,
      { kind: "event", id: source },
      eventSessionInputSchema.parse({
        track,
        day,
        start: 540,
        kind: "main",
        name,
        minutes: 60,
        staff: [{ email: admin.email, leader: true }],
      }),
    );
    assert.ok(made.ok, JSON.stringify(made));
  };
  await session(t.Main!, 2, "Main day two");
  await session(t.Partners!, 1, "Partners day one");
  await session(t.Partners!, 2, "Partners day two");
  assert.ok((await addChecklistItem(admin.id, { kind: "event", id: source }, t.Partners!, 1, { name: "Book the hall" })).ok);
});
after(() => scope.tearDown());

describe("copying an event's schedule", () => {
  test("lists the earlier events with sessions to start from", async () => {
    const sources = await copySourcesOn({ kind: "event", id: target });
    assert.ok(sources.some((s) => s.id === source && s.name === "evcopy Source" && s.sessions === 3));
    assert.ok(!(await copySourcesOn({ kind: "event", id: source })).some((s) => s.id === source));
  });

  test("fills each track from its pair, by name then by place, and says what was left out", async () => {
    const copied = await copyScheduleOn(admin.id, { kind: "event", id: target }, source, false);
    assert.ok(copied.ok, JSON.stringify(copied));
    assert.deepEqual([copied.summary.sessions, copied.summary.checklistItems], [2, 1]);
    assert.ok(
      copied.summary.notes.some((n) => n.startsWith("Left out Partners days 2–2")),
      copied.summary.notes.join(" | "),
    );

    const t = await tracksOf(target);
    const schedule = (await loadEventSchedule(target))!;
    assert.deepEqual(
      schedule.days[t.Main!]!.map((d) => d.map((s) => s.name)),
      [[], ["Main day two"]],
    );
    assert.deepEqual(
      schedule.days[t.Workshop!]!.map((d) => d.map((s) => s.name)),
      [["Partners day one"]],
    );
    const rows = await db
      .select({ track: scheduleSessions.track, eventTrackId: scheduleSessions.eventTrackId })
      .from(scheduleSessions)
      .where(eq(scheduleSessions.eventId, target));
    assert.ok(rows.every((r) => r.track === r.eventTrackId));
    assert.deepEqual(
      (await listDayItems({ kind: "event", id: target }, t.Workshop!, 1)).map((i) => i.name),
      ["Book the hall"],
    );
  });

  test("refuses a target with sessions unless told to replace them, and a bootcamp as the source", async () => {
    assert.deepEqual(await copyScheduleOn(admin.id, { kind: "event", id: target }, source, false), { ok: false, error: "has_sessions" });
    assert.ok((await copyScheduleOn(admin.id, { kind: "event", id: target }, source, true)).ok);
    assert.deepEqual(await copyScheduleOn(admin.id, { kind: "event", id: target }, target, true), { ok: false, error: "same_bootcamp" });
  });

  test("copies only the parts picked, and keeps its own sessions without them", async () => {
    const event = { kind: "event", id: target } as const;
    const none = { sessions: false, staff: false, rooms: false, assessments: false, checklists: false };
    assert.deepEqual(await copyScheduleOn(admin.id, event, source, false, none), { ok: false, error: "nothing_picked" });

    // Sessions without who runs them.
    const bare = await copyScheduleOn(admin.id, event, source, true, { ...none, sessions: true });
    assert.ok(bare.ok, JSON.stringify(bare));
    assert.deepEqual([bare.summary.sessions, bare.summary.checklistItems], [2, 0]);
    const t = await tracksOf(target);
    const schedule = (await loadEventSchedule(target))!;
    assert.ok(
      Object.values(schedule.days)
        .flat(2)
        .every((s) => s.staff.length === 0),
    );

    // Checklists alone need no replace, and leave the sessions there as they are.
    const lists = await copyScheduleOn(admin.id, event, source, false, { ...none, checklists: true });
    assert.ok(lists.ok, JSON.stringify(lists));
    assert.equal(lists.summary.sessions, 0);
    assert.deepEqual(
      (await loadEventSchedule(target))!.days[t.Workshop!]!.map((d) => d.map((s) => s.name)),
      [["Partners day one"]],
    );
  });
});
