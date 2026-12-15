/**
 * Val's weekly digest, against a real database: every count's query runs,
 * and a fresh database answers zeros rather than failing.
 */

import "../support/test-env";

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { gatherDigestStats } from "@/lib/weekly-digest";
import { digestText } from "@/lib/weekly-digest-values";

describe("weekly digest stats", () => {
  test("reads every count and words them", async () => {
    const stats = await gatherDigestStats(new Date("2027-01-04T13:00:00Z"));
    assert.equal(stats.from, "Dec 28");
    assert.equal(stats.to, "Jan 4");
    for (const n of [stats.hibob.syncs, stats.slack.messages, stats.events.rosterChanges, stats.failures.count])
      assert.ok(Number.isInteger(n) && n >= 0);
    assert.match(digestText(stats), /^\*Val's week in review\* \(Dec 28 – Jan 4\)/);
  });
});
