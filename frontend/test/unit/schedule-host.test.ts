/**
 * How the shared board names and dates each kind of schedule
 * (`scheduler/[id]/host.ts`), and how it moves sessions around one whose
 * tracks are an event's own (`scheduler/[id]/days.ts`).
 *
 * A bootcamp's host must say exactly what the board said before events shared
 * it: its four tracks by their labels, day N of each on the same date, clashes
 * worded by `describeClash`. An event's tracks start on days of their own, so
 * its track-days are turned into days of the event, and dates, before anything
 * is compared or shown.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import type { ScheduleTrack } from "@/db/schema";
import type { SessionRow } from "@/lib/scheduler/schedule";
import { describeClash } from "@/lib/scheduler/timeline";
import { dayOf, everyDay, keyOf, locate, moveTo, resize, type Days } from "@/app/(app)/scheduler/[id]/days";
import { bootcampHost, dateOf, describeOn, eventHost, scheduleDay, trackLabel } from "@/app/(app)/scheduler/[id]/host";

const bootcamp = {
  id: "b1",
  startDate: "2027-08-02",
  btcDays: 4 as number | null,
  intDays: 3 as number | null,
  btcStartDay: 1,
  intStartDay: 1,
  status: "scheduled" as const,
  facilityId: null,
  facilityName: null,
};

const ONE = "11111111-1111-4111-8111-111111111111";
const TWO = "22222222-2222-4222-8222-222222222222";
const event = {
  id: "e1",
  name: "Summit",
  startDate: "2027-03-01",
  facilityId: null,
  facilityName: null,
  tracks: [
    { id: ONE, name: "Main stage", startDay: 1, days: 3 },
    { id: TWO, name: "Partners", startDay: 2, days: 2 },
  ],
};

describe("a bootcamp's host", () => {
  const host = bootcampHost(bootcamp);

  test("has the tracks the bootcamp holds, by their labels, all from day 1", () => {
    assert.deepEqual(
      host.tracks.map((t) => [t.key, t.label, t.days, t.firstDay]),
      [
        ["btc", "Bootcamp", 4, 1],
        ["int", "Intermediate", 3, 1],
        ["btc_se", "SE Bootcamp", 4, 1],
        ["int_se", "SE Intermediate", 3, 1],
      ],
    );
    assert.equal(host.dayCount, 4);
    assert.equal(host.api, "/api/scheduler/bootcamps/b1");
  });

  test("starts each class's tracks on its own first day, and runs to the later-ending one", () => {
    const later = bootcampHost({ ...bootcamp, intStartDay: 3 });
    assert.deepEqual(
      later.tracks.map((t) => [t.key, t.firstDay]),
      [
        ["btc", 1],
        ["int", 3],
        ["btc_se", 1],
        ["int_se", 3],
      ],
    );
    assert.equal(later.dayCount, 5);
    assert.equal(dateOf(later, "int", 1), "2027-08-04");
  });

  test("runs an intermediate alone, without the Bootcamp tracks", () => {
    assert.deepEqual(
      bootcampHost({ ...bootcamp, btcDays: null }).tracks.map((t) => t.key),
      ["int", "int_se"],
    );
  });

  test("leaves out the intermediate tracks of a bootcamp without them", () => {
    assert.deepEqual(
      bootcampHost({ ...bootcamp, intDays: null }).tracks.map((t) => t.key),
      ["btc", "btc_se"],
    );
  });

  test("puts day N of every track on the same day and date", () => {
    for (const t of ["btc", "int", "btc_se", "int_se"]) {
      assert.equal(scheduleDay(host, t, 3), 3);
      assert.equal(dateOf(host, t, 3), "2027-08-04");
    }
  });

  test("offers every kind of session, every audience, and comments", () => {
    assert.deepEqual(host.kinds, ["main", "breakout", "unstructured"]);
    assert.deepEqual(
      host.audiences.map((a) => [a.value, a.label]),
      [
        ["both", "Both"],
        ["sales", "Sales"],
        ["engineers", "Engineers"],
      ],
    );
    assert.equal(host.comments, true);
  });

  test("words a clash exactly as the board always has", () => {
    const clash = { sessionId: "s", name: "Command of the Message", track: "btc" as ScheduleTrack, day: 2, start: 720, end: 840 };
    assert.equal(describeOn(host, clash), describeClash(clash));
  });
});

describe("an event's host", () => {
  const host = eventHost(event);

  test("has the event's tracks, by name, each from the day of the event it starts on", () => {
    assert.deepEqual(
      host.tracks.map((t) => [t.key, t.label, t.days, t.firstDay]),
      [
        [ONE, "Main stage", 3, 1],
        [TWO, "Partners", 2, 2],
      ],
    );
    assert.equal(host.dayCount, 3);
    assert.equal(host.api, "/api/events/e1");
    assert.equal(trackLabel(host, TWO), "Partners");
  });

  test("turns a track's day into the day of the event, and its date", () => {
    assert.equal(scheduleDay(host, ONE, 2), 2);
    assert.equal(scheduleDay(host, TWO, 1), 2);
    assert.equal(dateOf(host, TWO, 1), "2027-03-02");
    assert.equal(dateOf(host, TWO, 2), "2027-03-03");
  });

  test("offers main, breakout and unstructured sessions, for All or General, with comments", () => {
    assert.deepEqual(host.kinds, ["main", "breakout", "unstructured"]);
    assert.deepEqual(
      host.audiences.map((a) => [a.value, a.label]),
      [
        ["both", "All"],
        ["general", "General"],
      ],
    );
    assert.equal(host.comments, true);
  });

  test("words a clash by its track's name and the date, since its tracks number their days from their own starts", () => {
    const clash = { sessionId: "s", name: "Keynote", track: TWO as ScheduleTrack, day: 2, start: 600, end: 660 };
    assert.equal(describeOn(host, clash), "Keynote · Partners, Tue, Mar 2, 10:00 AM–11:00 AM");
  });

  test("an event with no tracks still has a day", () => {
    assert.equal(eventHost({ ...event, tracks: [] }).dayCount, 1);
  });
});

describe("moving sessions on an event's tracks", () => {
  const card = (id: string, track: string, day: number, start: number, minutes = 60) =>
    ({ id, track, day, start, minutes, lane: 0 }) as unknown as SessionRow;
  const days = {
    [ONE]: [[card("a", ONE, 1, 540), card("b", ONE, 1, 600)], [], []],
    [TWO]: [[card("c", TWO, 1, 540)], []],
  } as unknown as Days;

  test("walks the event's own tracks, in the order it holds them", () => {
    assert.deepEqual(
      everyDay(days).map((d) => d.map((s) => s.id)),
      [["a", "b"], [], [], ["c"], []],
    );
    assert.deepEqual(locate(days, "c"), { key: keyOf(TWO as ScheduleTrack, 1), index: 0 });
    assert.equal(locate(days, "missing"), null);
  });

  test("moves a session from one track to another, taking that track and day", () => {
    const next = moveTo(days, "b", keyOf(TWO as ScheduleTrack, 2), 540);
    assert.deepEqual(
      dayOf(next, keyOf(ONE as ScheduleTrack, 1)).map((s) => s.id),
      ["a"],
    );
    const [moved] = dayOf(next, keyOf(TWO as ScheduleTrack, 2));
    assert.deepEqual([moved!.id, moved!.track, moved!.day, moved!.start], ["b", TWO, 2, 540]);
  });

  test("made longer, a session pushes the next one in its day later", () => {
    const next = resize(days, "a", 120);
    assert.deepEqual(
      dayOf(next, keyOf(ONE as ScheduleTrack, 1)).map((s) => [s.id, s.start, s.minutes]),
      [
        ["a", 540, 120],
        ["b", 660, 60],
      ],
    );
  });
});
