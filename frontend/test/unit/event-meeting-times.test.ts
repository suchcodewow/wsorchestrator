/** An event's Google meetings are timed: the first day starts when its track says, the last ends when it says, and every other hour is 7 AM to 5 PM. */

import { test } from "node:test";
import assert from "node:assert/strict";

import { MEETING_TIME_CHOICES, meetingTimesValid, meetingTiming, timeLabel, trackMeetingSlots } from "../../src/lib/events/meetings-values";

const track = (days: number, firstDayStart = "07:00", lastDayEnd = "17:00", startDay = 1) => ({
  startDay,
  days,
  firstDayStart,
  lastDayEnd,
});

test("a track's first day starts at its first day start, its last ends at its last day end, and the days between run 7 to 5", () => {
  assert.deepEqual(trackMeetingSlots("2026-12-14", track(4, "09:30", "12:00")), [
    { day: "2026-12-14", start: "09:30", end: "17:00" },
    { day: "2026-12-15", start: "07:00", end: "17:00" },
    { day: "2026-12-16", start: "07:00", end: "17:00" },
    { day: "2026-12-17", start: "07:00", end: "12:00" },
  ]);
});

test("the defaults are 7 AM on the first day and 5 PM on the last", () => {
  assert.deepEqual(trackMeetingSlots("2026-12-14", track(2)), [
    { day: "2026-12-14", start: "07:00", end: "17:00" },
    { day: "2026-12-15", start: "07:00", end: "17:00" },
  ]);
});

test("a one-day track starts at its first day start and ends at its last day end", () => {
  assert.deepEqual(trackMeetingSlots("2026-12-14", track(1, "10:00", "15:00")), [{ day: "2026-12-14", start: "10:00", end: "15:00" }]);
});

test("a track that starts on a later day of the event keeps its own first and last day", () => {
  const slots = trackMeetingSlots("2026-12-14", track(2, "08:00", "13:00", 3));
  assert.deepEqual(slots, [
    { day: "2026-12-16", start: "08:00", end: "17:00" },
    { day: "2026-12-17", start: "07:00", end: "13:00" },
  ]);
});

test("a day must start before it ends", () => {
  assert.equal(meetingTimesValid({ days: 3, firstDayStart: "07:00", lastDayEnd: "17:00" }), true);
  assert.equal(meetingTimesValid({ days: 3, firstDayStart: "17:00", lastDayEnd: "17:00" }), false);
  assert.equal(meetingTimesValid({ days: 3, firstDayStart: "09:00", lastDayEnd: "07:00" }), false);
  assert.equal(meetingTimesValid({ days: 1, firstDayStart: "09:00", lastDayEnd: "15:00" }), true);
  assert.equal(meetingTimesValid({ days: 1, firstDayStart: "15:00", lastDayEnd: "09:00" }), false);
  // Two days: the first runs 4:30 to 5 PM and the last 7 to 7:30 AM, both short but valid.
  assert.equal(meetingTimesValid({ days: 2, firstDayStart: "16:30", lastDayEnd: "07:30" }), true);
});

test("the pickers offer every half hour, labelled for reading", () => {
  assert.equal(MEETING_TIME_CHOICES.length, 48);
  assert.equal(MEETING_TIME_CHOICES[0]!.label, "12:00 AM");
  assert.equal(MEETING_TIME_CHOICES.find((c) => c.value === "07:00")!.label, "7:00 AM");
  assert.equal(timeLabel("17:30"), "5:30 PM");
  assert.equal(timeLabel("12:00"), "12:00 PM");
});

test("the timing a meeting is stored with names its hours and zone", () => {
  assert.equal(meetingTiming("07:00", "17:00", "America/Chicago"), "07:00-17:00 America/Chicago");
});
