import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { INTERNATIONAL_EARLY_DAYS, isInternational } from "../../src/lib/events/regions";

const WINTER = "2027-02-09";
const SUMMER = "2027-07-13";

describe("isInternational", () => {
  test("is someone outside the zones of the event's region", () => {
    assert.equal(isInternational("Europe/London", "US", WINTER), true);
    assert.equal(isInternational("Asia/Kolkata", "US", WINTER), true);
    assert.equal(isInternational("America/Chicago", "EMEA", WINTER), true);
    assert.equal(isInternational("America/Chicago", "APAC", WINTER), true);
    assert.equal(isInternational("Europe/Berlin", "LATAM", WINTER), true);
  });

  test("is not someone inside them, daylight saving as it is on the event's date", () => {
    for (const zone of ["America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "Pacific/Honolulu"]) {
      assert.equal(isInternational(zone, "US", WINTER), false, zone);
      assert.equal(isInternational(zone, "US", SUMMER), false, zone);
    }
    for (const zone of ["Europe/London", "Europe/Paris", "Africa/Johannesburg", "Asia/Dubai"])
      assert.equal(isInternational(zone, "EMEA", SUMMER), false, zone);
    for (const zone of ["Asia/Singapore", "Asia/Tokyo", "Australia/Sydney", "Pacific/Auckland"])
      assert.equal(isInternational(zone, "APAC", WINTER), false, zone);
    for (const zone of ["America/Mexico_City", "America/Bogota", "America/Sao_Paulo"])
      assert.equal(isInternational(zone, "LATAM", WINTER), false, zone);
  });

  test("is no one when the zone or the region is unknown", () => {
    assert.equal(isInternational(null, "US", WINTER), false);
    assert.equal(isInternational("Mars/Olympus", "US", WINTER), false);
    assert.equal(isInternational("Europe/London", "", WINTER), false);
    assert.equal(isInternational("Europe/London", "Atlantis", WINTER), false);
  });

  test("gets two days", () => {
    assert.equal(INTERNATIONAL_EARLY_DAYS, 2);
  });
});
