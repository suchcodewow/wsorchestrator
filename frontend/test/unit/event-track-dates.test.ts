/**
 * An event's tracks by date and by day of the event, as the event dialog and
 * the server both count them: day 1 is the earliest track's first date. And
 * the event's hotel dates, a first check-in and a last check-out.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { EVENT_LIMITS } from "@/db/schema";
import {
  HOTEL_NIGHTS,
  daysFrom,
  hotelDatesError,
  hotelWindow,
  shiftDay,
  trackDatesOf,
  trackDaysOf,
  type TrackDates,
} from "@/lib/events/track-dates";

const track = (startDate: string, endDate: string): TrackDates => ({ startDate, endDate });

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
    const counted = trackDaysOf([track("2027-05-12", "2027-05-13"), track("2027-05-10", "2027-05-12")]);
    assert.deepEqual(counted, {
      startDate: "2027-05-10",
      tracks: [
        { startDay: 3, days: 2 },
        { startDay: 1, days: 3 },
      ],
    });
  });

  test("undoes trackDatesOf", () => {
    const dates = [track("2027-05-10", "2027-05-12"), track("2027-05-14", "2027-05-14")];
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
});

describe("hotelDatesError", () => {
  test("takes no hotel, or a check-out after the check-in", () => {
    assert.equal(hotelDatesError(null, null), null);
    assert.equal(hotelDatesError("2027-05-09", "2027-05-10"), null);
    assert.equal(hotelDatesError("2027-05-09", shiftDay("2027-05-09", HOTEL_NIGHTS)), null);
  });

  test("refuses half a pair, a check-out on or before the check-in, or too many nights", () => {
    assert.ok(hotelDatesError("2027-05-09", null));
    assert.ok(hotelDatesError(null, "2027-05-09"));
    assert.ok(hotelDatesError("2027-05-09", "2027-05-09"));
    assert.ok(hotelDatesError("2027-05-09", "2027-05-08"));
    assert.ok(hotelDatesError("2027-05-09", shiftDay("2027-05-09", HOTEL_NIGHTS + 1)));
  });
});

describe("hotelWindow", () => {
  const hotel = { from: "2027-02-06", to: "2027-02-13" };
  const track = (startDate: string, endDate: string) => ({ startDate, endDate });

  test("runs from the day before the first track to the day after the last", () => {
    assert.deepEqual(hotelWindow(hotel, [track("2027-02-08", "2027-02-10"), track("2027-02-11", "2027-02-12")]), {
      from: "2027-02-07",
      to: "2027-02-13",
    });
    assert.deepEqual(hotelWindow(hotel, [track("2027-02-09", "2027-02-10")]), { from: "2027-02-08", to: "2027-02-11" });
  });

  test("never leaves the event's hotel", () => {
    assert.deepEqual(hotelWindow(hotel, [track("2027-02-06", "2027-02-13")]), hotel);
  });

  test("is the whole hotel with no track, and nothing without a hotel or a night", () => {
    assert.deepEqual(hotelWindow(hotel, []), hotel);
    assert.equal(hotelWindow(null, [track("2027-02-08", "2027-02-09")]), null);
    assert.equal(hotelWindow(hotel, [track("2027-03-01", "2027-03-02")]), null);
  });
});

describe("hotelWindow for someone international", () => {
  const hotel = { from: "2027-02-06", to: "2027-02-13" };

  test("opens two days before the first track, and still ends a day after the last", () => {
    assert.deepEqual(hotelWindow(hotel, [{ startDate: "2027-02-09", endDate: "2027-02-10" }], 2), { from: "2027-02-07", to: "2027-02-11" });
  });

  test("never leaves the event's hotel", () => {
    assert.deepEqual(hotelWindow(hotel, [{ startDate: "2027-02-07", endDate: "2027-02-10" }], 2), { from: "2027-02-06", to: "2027-02-11" });
  });
});
