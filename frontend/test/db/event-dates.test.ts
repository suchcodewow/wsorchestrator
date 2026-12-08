/**
 * An event's dates and status, against a real database.
 *
 * Each track has a first and last date, and says whether Harness books a
 * hotel for it; the event has no start of its own and runs from its earliest
 * track's first day. Moving that track moves day 1, and every other track
 * keeps its dates and its sessions where they were, as the hotel keeps its
 * dates. A track's sessions keep their day of the track, so moving its dates
 * moves its schedule with it.
 *
 * An event is Active or Complete, set by hand, and any number may be active.
 * The list leaves complete ones out unless asked.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

import { createEvent, eventInputSchema, eventPatchSchema, eventTracksOf, getEvent, listEvents, updateEvent } from "@/lib/events/events";
import { eventSessionInputSchema, loadEventSchedule, scheduleEvent } from "@/lib/events/schedule";
import { createSessionOn } from "@/lib/scheduler/schedules";
import { hotelNights } from "@/lib/events/roster";
import { EVENT_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { PERSONAS } from "../support/access";
import { testScope, type TestUser } from "../support/seed";

const scope = testScope("evdates");

let admin: TestUser;

before(async () => {
  await scope.setUp();
  admin = await scope.createUser("admin", PERSONAS.eventsAdmin);
});
after(() => scope.tearDown());

async function made(input: unknown): Promise<string> {
  const created = await createEvent(admin.id, eventInputSchema.parse(input));
  assert.ok(created.ok, JSON.stringify(created));
  return created.id;
}

/** A saved track as a PATCH sends it back, with `change` over it. */
const resend = (t: Awaited<ReturnType<typeof eventTracksOf>>[number], change: Record<string, unknown> = {}) => ({
  id: t.id,
  name: t.name,
  startDate: t.startDate,
  endDate: t.endDate,
  hotel: t.hotel,
  spaces: {
    required: t.spaces.required.map((g) => g.id),
    optional: t.spaces.optional.map((g) => g.id),
    ignored: t.spaces.ignored.map((g) => g.id),
  },
  ...change,
});

describe("an event's dates", () => {
  let eventId: string;

  before(async () => {
    eventId = await made({
      name: "evdates Summit",
      tracks: [
        { name: "Partners", startDate: "2027-06-09", endDate: "2027-06-10", hotel: true },
        { name: "Kickoff", startDate: "2027-06-07", endDate: "2027-06-08", hotel: true },
      ],
    });
  });

  test("run from its earliest track's first day to its latest track's last, whatever their order", async () => {
    const event = (await getEvent(eventId))!;
    assert.deepEqual([event.startDate, event.endDate], ["2027-06-07", "2027-06-10"]);
    assert.deepEqual(
      event.tracks.map((t) => [t.name, t.startDate, t.endDate, t.startDay, t.days]),
      [
        ["Partners", "2027-06-09", "2027-06-10", 3, 2],
        ["Kickoff", "2027-06-07", "2027-06-08", 1, 2],
      ],
    );
  });

  test("hotel nights are counted from day 1, from the night before the first hotel track to the night of the last day", async () => {
    assert.deepEqual(
      (await hotelNights(eventId)).map((n) => n.night),
      [0, 1, 2, 3, 4],
    );
  });

  test("moving the earliest track moves day 1, and the other track keeps its dates and schedule, and the hotel follows the tracks", async () => {
    const [partners, kickoff] = await eventTracksOf(eventId);
    const first = await createSessionOn(
      admin.id,
      { kind: "event", id: eventId },
      eventSessionInputSchema.parse({ track: partners!.id, day: 1, start: 540, kind: "main", name: "Partner day one", minutes: 60 }),
    );
    assert.ok(first.ok, JSON.stringify(first));
    const opening = await createSessionOn(
      admin.id,
      { kind: "event", id: eventId },
      eventSessionInputSchema.parse({ track: kickoff!.id, day: 2, start: 540, kind: "main", name: "Kickoff day two", minutes: 60 }),
    );
    assert.ok(opening.ok, JSON.stringify(opening));

    // Kickoff moves a day later, to Jun 8–9, so day 1 is Jun 8.
    const moved = await updateEvent(
      eventId,
      admin.id,
      { tracks: [resend(partners!), resend(kickoff!, { startDate: "2027-06-08", endDate: "2027-06-09" })] },
      true,
    );
    assert.ok(moved.ok, JSON.stringify(moved));

    const event = (await getEvent(eventId))!;
    assert.deepEqual([event.startDate, event.endDate], ["2027-06-08", "2027-06-10"]);
    assert.deepEqual(
      event.tracks.map((t) => [t.name, t.startDate, t.endDate, t.startDay]),
      [
        ["Partners", "2027-06-09", "2027-06-10", 2],
        ["Kickoff", "2027-06-08", "2027-06-09", 1],
      ],
    );
    assert.deepEqual(
      (await hotelNights(eventId)).map((n) => n.night),
      [0, 1, 2, 3],
    );
    assert.equal((await scheduleEvent(eventId))!.startDate, "2027-06-08");

    // Each session keeps its day of its track: Partners' is still on Jun 9, and
    // Kickoff's day 2 has moved with its track to Jun 9.
    const schedule = (await loadEventSchedule(eventId))!;
    assert.deepEqual(
      schedule.days[partners!.id]!.flat().map((s) => [s.name, s.day]),
      [["Partner day one", 1]],
    );
    assert.deepEqual(
      schedule.days[kickoff!.id]!.flat().map((s) => [s.name, s.day]),
      [["Kickoff day two", 2]],
    );
  });

  test("a date of its own is ignored: it has none", async () => {
    const parsed = eventInputSchema.parse({
      name: "evdates Ignored",
      startDate: "2020-01-01",
      tracks: [{ name: "Main", startDate: "2027-07-01", endDate: "2027-07-01" }],
    });
    assert.equal("startDate" in parsed, false);
  });

  test("a track's hotel is its own: left out, a new track has none and a saved one keeps what it had", async () => {
    const tracks = [{ name: "Main", startDate: "2027-07-02", endDate: "2027-07-03" }];
    assert.equal(eventInputSchema.parse({ name: "evdates Hotel", tracks }) !== null, true);
    const id = await made({
      name: "evdates Hotel",
      tracks: [
        { ...tracks[0], hotel: true },
        { name: "Side", startDate: "2027-07-02", endDate: "2027-07-02" },
      ],
    });
    assert.deepEqual(
      (await eventTracksOf(id)).map((t) => [t.name, t.hotel]),
      [
        ["Main", true],
        ["Side", false],
      ],
    );
    const [main, side] = await eventTracksOf(id);
    const { hotel: _main, ...mainKept } = resend(main!);
    const { hotel: _side, ...sideKept } = resend(side!);
    assert.ok((await updateEvent(id, admin.id, { tracks: [mainKept, { ...sideKept, hotel: true }] }, true)).ok);
    assert.deepEqual(
      (await eventTracksOf(id)).map((t) => [t.name, t.hotel]),
      [
        ["Main", true],
        ["Side", true],
      ],
    );
  });

  test("dates out of order or out of range are refused", () => {
    const refused = (tracks: unknown[]) => !eventInputSchema.safeParse({ name: "evdates Refused", tracks }).success;
    assert.ok(refused([{ name: "Backwards", startDate: "2027-07-02", endDate: "2027-07-01" }]));
    assert.ok(refused([{ name: "No end", startDate: "2027-07-02" }]));
    assert.ok(refused([{ name: "Not a day", startDate: "2027-02-30", endDate: "2027-03-01" }]));

    assert.ok(
      refused([
        { name: "First", startDate: "2027-07-01", endDate: "2027-07-01" },
        { name: "Far off", startDate: "2027-12-01", endDate: "2027-12-01" },
      ]),
    );
    assert.equal(
      eventPatchSchema.safeParse({ tracks: [{ name: "Backwards", startDate: "2027-07-02", endDate: "2027-07-01" }] }).success,
      false,
    );
  });
});

describe("an event's status", () => {
  const query = parseListQuery({ q: "evdates status" }, EVENT_LIST);
  const listed = async (includeComplete: boolean) =>
    (await listEvents(query, { all: true, email: null }, includeComplete)).rows.map((r) => [r.name, r.status]).sort();
  let one: string;

  before(async () => {
    one = await made({ name: "evdates status one", tracks: [{ name: "Main", startDate: "2027-08-02", endDate: "2027-08-02" }] });
    await made({ name: "evdates status two", tracks: [{ name: "Main", startDate: "2027-08-02", endDate: "2027-08-03" }] });
  });

  test("a new event is active, and any number are active at once", async () => {
    assert.deepEqual(await listed(false), [
      ["evdates status one", "active"],
      ["evdates status two", "active"],
    ]);
  });

  test("someone at Edit marks one complete, and the list leaves it out unless asked", async () => {
    assert.deepEqual(await updateEvent(one, admin.id, eventPatchSchema.parse({ status: "complete" }), false, false), { ok: true });
    assert.equal((await getEvent(one))!.status, "complete");
    assert.deepEqual(await listed(false), [["evdates status two", "active"]]);
    assert.deepEqual(await listed(true), [
      ["evdates status one", "complete"],
      ["evdates status two", "active"],
    ]);
  });

  test("is only Active or Complete", () => {
    assert.equal(eventPatchSchema.safeParse({ status: "scheduled" }).success, false);
  });
});
