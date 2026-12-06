import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TeamPostPerson } from "../../src/db/schema";
import {
  buildReplyPrompt,
  changedText,
  isPersonReply,
  readChanges,
  replySchema,
  unclearText,
} from "../../src/lib/cohorts/team-replies-values";

const PEOPLE: TeamPostPerson[] = [
  { email: "ada@example.test", fullName: "Ada Lovelace", stage: "intermediate", list: "stalled" },
  { email: "grace@example.test", fullName: "Grace Hopper", stage: "bootcamp", list: "untracked" },
];
const COHORT = "https://example.test/scheduler/active/cohort";

describe("the reply prompt", () => {
  it("numbers the people from 1 and marks the reply as data, escaped", () => {
    const prompt = buildReplyPrompt(PEOPLE, "  Ada -> <engineer> & go  ");
    assert.match(prompt, /<person number="1">Ada Lovelace, Intermediate, has not RSVP'd after several reminders<\/person>/);
    assert.match(prompt, /<person number="2">Grace Hopper, Bootcamp, needs a track<\/person>/);
    assert.match(prompt, /<reply>Ada -&gt; &lt;engineer&gt; &amp; go<\/reply>/);
  });
});

describe("reading Claude's answer", () => {
  it("keeps only people on the list, each once", () => {
    const reading = replySchema.parse({
      request: true,
      changes: [
        { person: 1, track: "engineer" },
        { person: 1, track: "sales" },
        { person: 3, track: "sales" },
        { person: 0, track: "sales" },
        { person: 2, track: "deferred" },
      ],
    });
    assert.deepEqual(
      readChanges(reading, PEOPLE).map((c) => [c.person.email, c.track]),
      [
        ["ada@example.test", "engineer"],
        ["grace@example.test", "deferred"],
      ],
    );
  });

  it("refuses a track it cannot set", () => {
    assert.equal(replySchema.safeParse({ request: true, changes: [{ person: 1, track: "ignored" }] }).success, false);
  });
});

describe("the answer in the thread", () => {
  it("tags the person, names each change and says it is for them alone", () => {
    const text = changedText("U123", [{ person: PEOPLE[0]!, track: "engineer" }], [], COHORT);
    assert.ok(text.startsWith("<@U123> You bet. It's done: Ada Lovelace → Engineer (Intermediate)."));
    assert.match(
      text,
      /Set for them alone, and kept until someone picks Automatic on <https:\/\/example\.test\/scheduler\/active\/cohort\|the Cohort tab>\./,
    );
  });

  it("says which could not be set", () => {
    const text = changedText("U123", [], [{ person: PEOPLE[1]!, track: "sales" }], COHORT);
    assert.doesNotMatch(text, /You bet/);
    assert.match(text, /I couldn't set Grace Hopper → Sales \(Bootcamp\)/);
  });

  it("asks again when it cannot tell", () => {
    assert.match(unclearText("U9", COHORT), /^<@U9> I couldn't tell who or which track\./);
  });
});

describe("which thread messages are replies to read", () => {
  const root = "100.000";
  it("reads a person's reply, and one also sent to the channel", () => {
    assert.equal(isPersonReply({ ts: "101.0", user: "U1", text: "Ada engineer" }, root), true);
    assert.equal(isPersonReply({ ts: "101.0", user: "U1", subtype: "thread_broadcast", text: "Ada engineer" }, root), true);
  });

  it("skips the message itself, the app's answers, edits, joins and empty text", () => {
    assert.equal(isPersonReply({ ts: root, user: "U1", text: "x" }, root), false);
    assert.equal(isPersonReply({ ts: "101.0", user: "U1", bot_id: "B1", text: "You bet" }, root), false);
    assert.equal(isPersonReply({ ts: "101.0", user: "U1", subtype: "message_changed", text: "x" }, root), false);
    assert.equal(isPersonReply({ ts: "101.0", user: "U1", subtype: "channel_join", text: "x" }, root), false);
    assert.equal(isPersonReply({ ts: "101.0", user: "U1", text: "  " }, root), false);
    assert.equal(isPersonReply({ ts: "101.0", text: "no user" }, root), false);
  });
});
