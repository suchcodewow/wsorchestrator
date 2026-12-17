/** An event's Slack channel name, made from the event's: what Slack takes, and nothing else. */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { CHANNEL_NAME, SLACK_CHANNEL_MODES, eventChannelName } from "@/lib/events/slack-values";

describe("eventChannelName", () => {
  test("lowercases the name and makes each run of anything else a hyphen", () => {
    assert.equal(eventChannelName("Kickoff 2027: Partners!"), "kickoff-2027-partners");
    assert.equal(eventChannelName("  Q3 — QBR  "), "q3-qbr");
    assert.equal(eventChannelName("Café Résumé"), "cafe-resume");
  });

  test("is always one Slack takes, however long or empty the name", () => {
    for (const name of ["x".repeat(200), "!!!", "", "a-".repeat(60)]) {
      const made = eventChannelName(name);
      assert.ok(CHANNEL_NAME.test(made), made);
      assert.ok(made.length <= 80);
    }
    assert.equal(eventChannelName("!!!"), "event");
  });
});

describe("SLACK_CHANNEL_MODES", () => {
  test("are public, private and off", () => {
    assert.deepEqual([...SLACK_CHANNEL_MODES], ["public", "private", "off"]);
  });
});
