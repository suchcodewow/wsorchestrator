import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { wrapupReminderText } from "@/lib/events/wrapup-reminder-values";

describe("wrapupReminderText", () => {
  test("links the event title and asks for it to be marked inactive", () => {
    assert.equal(
      wrapupReminderText("Spring Kickoff", "https://x.test/events/1"),
      "It looks like all tracks in <https://x.test/events/1|Spring Kickoff> have wrapped up, but the event is still active. If I should stop managing this event, please edit your event and mark it 'inactive'.",
    );
  });
  test("escapes Slack markup in the title", () => {
    assert.ok(wrapupReminderText("A <b> & C", "https://x.test/e").includes("|A &lt;b&gt; &amp; C>"));
  });
});
