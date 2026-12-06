import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { teamNotificationText } from "../../src/lib/cohorts/team-notifications-values";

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
    assert.match(
      text,
      /\n_Want me to change someone's track\? Please tag me in this thread, like @Val Stephen should be on Engineer, and I'll take it from there!_\n</,
    );
  });

  it("asks to be tagged by the app's own mention when it knows it", () => {
    const text = teamNotificationText([{ fullName: "Ada Lovelace", stage: "bootcamp" }], [], LINK, "UVAL")!;
    assert.match(text, /Please tag me in this thread, like <@UVAL> Stephen should be on Engineer/);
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
