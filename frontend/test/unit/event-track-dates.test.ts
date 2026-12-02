/**
 * An event's tracks by date and by day of the event, as the event dialog and
 * the server both count them: day 1 is the earliest track's first date, and a
 * hotel night is the night of its date, night 0 being the one before day 1.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { EVENT_LIMITS } from "@/db/schema";
import { daysFrom, shiftDay, trackDatesOf, trackDaysOf, type TrackDates } from "@/lib/events/track-dates";

const track = (startDate: string, endDate: string, hotelFrom: string | null = null, hotelTo: string | null = null): TrackDates => ({
  startDate,
  endDate,
  hotelFrom,
  hotelTo,
});

describe("dates", () => {
  test("count across a month and a year's end", () => {
    assert.equal(daysFrom("2027-01-30", "2027-02-02"), 3);
    assert.equal(daysFrom("2026-12-31", "2027-01-01"), 1);
    assert.equal(daysFrom("2027-03-05", "2027-03-01"), -4);
    assert.equal(shiftDay("2027-02-27", 2), "2027-03-01");
    assert.equal(shiftDay("2027-01-01", -1), "2026-12-31");
  });

  test("count across a change of clocks", () => {
    assert.equal(daysFrom("2027-03-13", "2027-03-15"), 2);
    assert.equal(shiftDay("2027-11-06", 1), "2027-11-07");
  });
});

describe("trackDaysOf", () => {
  test("day 1 is the earliest track's first date, whichever track it is", () => {
    const counted = trackDaysOf([track("2027-05-12", "2027-05-13"), track("2027-05-10", "2027-05-12", "2027-05-09", "2027-05-11")]);
    assert.deepEqual(counted, {
      startDate: "2027-05-10",
      tracks: [
        { startDay: 3, days: 2, hotelFrom: null, hotelTo: null },
        { startDay: 1, days: 3, hotelFrom: 0, hotelTo: 2 },
      ],
    });
  });

  test("undoes trackDatesOf", () => {
    const dates = [track("2027-05-10", "2027-05-12", "2027-05-09", "2027-05-11"), track("2027-05-14", "2027-05-14")];
    const counted = trackDaysOf(dates);
    assert.ok("startDate" in counted);
    assert.deepEqual(
      counted.tracks.map((t) => trackDatesOf(counted.startDate, t)),
      dates,
    );
  });

  test("refuses a track that ends before it starts, or runs too long", () => {
    assert.ok("error" in trackDaysOf([track("2027-05-10", "2027-05-09")]));
    assert.ok("error" in trackDaysOf([track("2027-05-01", shiftDay("2027-05-01", EVENT_LIMITS.trackDays))]));
    assert.ok("startDate" in trackDaysOf([track("2027-05-01", shiftDay("2027-05-01", EVENT_LIMITS.trackDays - 1))]));
  });

  test("refuses a track starting too long after the first", () => {
    const late = shiftDay("2027-05-01", EVENT_LIMITS.trackStart);
    assert.ok("error" in trackDaysOf([track("2027-05-01", "2027-05-01"), track(late, late)]));
  });

  test("refuses hotel nights that run backwards, are half given, or fall before the night before day 1", () => {
    assert.ok("error" in trackDaysOf([track("2027-05-10", "2027-05-12", "2027-05-11", "2027-05-10")]));
    assert.ok("error" in trackDaysOf([track("2027-05-10", "2027-05-12", "2027-05-10", null)]));
    assert.ok("error" in trackDaysOf([track("2027-05-10", "2027-05-12", "2027-05-08", "2027-05-10")]));
    assert.ok("startDate" in trackDaysOf([track("2027-05-10", "2027-05-12", "2027-05-09", "2027-05-09")]));
  });
});
