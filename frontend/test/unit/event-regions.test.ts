import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { INTERNATIONAL_EARLY_DAYS, isInternational } from "../../src/lib/events/regions";

const WINTER = "2027-02-09";
const SUMMER = "2027-07-13";
const on = (zones = 3) => ({ earlyArrival: true, earlyArrivalZones: zones });

describe("isInternational", () => {
  test("is someone more time zones from the event than it allows", () => {
    assert.equal(isInternational("Europe/London", "America/Chicago", on(), WINTER), true); // 6 hours
    assert.equal(isInternational("Asia/Kolkata", "America/Chicago", on(), WINTER), true);
    assert.equal(isInternational("America/Chicago", "Europe/Paris", on(), WINTER), true);
  });

  test("is not someone within it: exactly as many zones as allowed is still near", () => {
    assert.equal(isInternational("America/Los_Angeles", "America/New_York", on(), WINTER), false); // 3 hours
    assert.equal(isInternational("America/Los_Angeles", "America/New_York", on(2), WINTER), true);
    assert.equal(isInternational("America/Chicago", "America/Chicago", on(0), WINTER), false);
    assert.equal(isInternational("America/New_York", "America/Chicago", on(0), WINTER), true);
  });

  test("counts half-hour zones, and daylight saving as it is on the event's first day", () => {
    assert.equal(isInternational("Asia/Kolkata", "Asia/Dubai", on(1), WINTER), true); // 1.5 hours
    assert.equal(isInternational("Asia/Kolkata", "Asia/Dubai", on(2), WINTER), false);
    // London is 5 hours from New York, but 4 in the weeks the US has changed its clocks and the UK has not.
    assert.equal(isInternational("Europe/London", "America/New_York", on(4), SUMMER), true);
    assert.equal(isInternational("Europe/London", "America/New_York", on(4), "2027-03-20"), false);
  });

  test("is no one with early arrival off, or when either zone is unknown", () => {
    assert.equal(isInternational("Asia/Tokyo", "America/Chicago", { earlyArrival: false, earlyArrivalZones: 3 }, WINTER), false);
    assert.equal(isInternational(null, "America/Chicago", on(), WINTER), false);
    assert.equal(isInternational("Mars/Olympus", "America/Chicago", on(), WINTER), false);
    assert.equal(isInternational("Asia/Tokyo", "", on(), WINTER), false);
  });

  test("gets two days", () => {
    assert.equal(INTERNATIONAL_EARLY_DAYS, 2);
  });
});
