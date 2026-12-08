import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isStalledMilestone, teamNotificationText } from "../../src/lib/cohorts/team-notifications-values";

const LINK = "https://example.test/scheduler/active/cohort";

describe("teamNotificationText", () => {
  it("posts nothing when no one needs a track and no one is stalled", () => {
    assert.equal(teamNotificationText([], [], LINK), null);
  });

  it("lists who needs a track", () => {
    const text = teamNotificationText([{ fullName: "Ada Lovelace", stage: "bootcamp" }], [], LINK)!;
    assert.match(text, /Need a track, and have none \(1\)/);
    assert.match(text, /• Ada Lovelace \(Bootcamp\)/);
    assert.doesNotMatch(text, /RSVP/);
    assert.ok(text.endsWith(`<${LINK}|Open the Cohort tab>`));
    assert.match(text, /\n_If I can make a change, tag me in a reply on this thread!_\n</);
    assert.doesNotMatch(text, /Stephen/);
  });

  it("names someone only as their 5th, 10th, ... reminder goes out", () => {
    assert.deepEqual([1, 3, 4, 5, 6, 9, 10, 15].filter(isStalledMilestone), [5, 10, 15]);
  });

  it("lists who ignored the reminders, with how many", () => {
    const text = teamNotificationText([], [{ fullName: "Grace Hopper", stage: "intermediate", reminders: 5 }], LINK)!;
    assert.ok(text.startsWith("I've reminded the people below to RSVP to bootcamp several times without luck."));
    assert.match(text, /Could a non-digital team member reach out\?\n• Grace Hopper/);
    assert.match(text, /• Grace Hopper \(Intermediate, 5 reminders\)/);
    assert.doesNotMatch(text, /Need a track/);
  });

  it("escapes names for Slack and caps a long list", () => {
    const people = Array.from({ length: 45 }, (_, i) => ({ fullName: i === 0 ? "A <b> & C" : `P${i}`, stage: "bootcamp" as const }));
    const text = teamNotificationText(people, [], LINK)!;
    assert.match(text, /A &lt;b&gt; &amp; C/);
    assert.match(text, /…and 5 more/);
  });
});
