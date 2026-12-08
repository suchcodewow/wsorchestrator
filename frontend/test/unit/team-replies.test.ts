import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { TeamPostPerson } from "../../src/db/schema";
import {
  FALLBACK_LINES,
  REPLY_TRACKS,
  buildReplyPrompt,
  buildVoicePrompt,
  changedText,
  cleanVoice,
  fallbackLine,
  isPersonReply,
  mentionsBot,
  notAdminText,
  readChanges,
  replySchema,
  unclearText,
  withoutBotMention,
} from "../../src/lib/cohorts/team-replies-values";
import { TRACK_CHOICES } from "../../src/lib/evals/tracks";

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

  it("accepts every track the Cohort tab offers, and refuses any other", () => {
    for (const track of TRACK_CHOICES) {
      assert.equal(replySchema.safeParse({ request: true, changes: [{ person: 1, track }] }).success, true, track);
    }
    assert.deepEqual([...REPLY_TRACKS], [...TRACK_CHOICES]);
    assert.equal(replySchema.safeParse({ request: true, changes: [{ person: 1, track: "vip" }] }).success, false);
  });
});

describe("the answer in the thread", () => {
  const TAB = "<https://example.test/scheduler/active/cohort|the Cohort tab>";

  it("opens with Val's line, then lists each change exactly, and asks to be tagged", () => {
    const text = changedText("U123", "All sorted!", [{ person: PEOPLE[0]!, track: "engineer" }], [], COHORT);
    assert.equal(
      text,
      `<@U123> All sorted!\n• Ada Lovelace → Engineer (Intermediate)\n_I set that for them alone, and it stays put until someone picks Automatic on ${TAB}. Need anything else? Please tag me!_`,
    );
  });

  it("names the title an Ignored change put on the list, and claims no one-person pin", () => {
    const text = changedText(
      "U123",
      "Done!",
      [{ person: PEOPLE[0]!, track: "ignored", ignoredTitle: "Senior Field Marketing Manager" }],
      [],
      COHORT,
    );
    assert.equal(
      text,
      "<@U123> Done!\n• Ada Lovelace → Ignored (Intermediate)\n   “Senior Field Marketing Manager” is now on the Ignored titles list, so everyone with that title is left out.\n_Need anything else? Please tag me!_",
    );
  });

  it("says which could not be set", () => {
    const text = changedText("U123", "One snag.", [], [{ person: PEOPLE[1]!, track: "sales" }], COHORT);
    assert.match(text, /• I couldn't set Grace Hopper → Sales \(Bootcamp\), so that one needs/);
    assert.match(text, /_Need anything else\? Please tag me!_$/);
  });

  it("asks again in Val's own words when it cannot tell", () => {
    assert.equal(
      unclearText("U9", "Hmm, help me out?", COHORT),
      `<@U9> Hmm, help me out?\n_Give me a name from the list and a track, such as Sales, Engineer or Deferred, or use ${TAB}. Please tag me when you do!_`,
    );
  });

  it("still says only administrators can, whatever Val's line says", () => {
    assert.equal(
      notAdminText("U5", "I wish I could!"),
      "<@U5> I wish I could!\n_Only Training administrators can change tracks through me._",
    );
  });
});

describe("Val's voice", () => {
  it("tells Val the situation and the facts, and marks the reply as data", () => {
    const prompt = buildVoicePrompt("changed", ["set Ada Lovelace → Engineer (Intermediate)"], "Ada <engineer>");
    assert.match(prompt, /<situation>You made every change they asked for\.<\/situation>/);
    assert.match(prompt, /<fact>set Ada Lovelace → Engineer \(Intermediate\)<\/fact>/);
    assert.match(prompt, /<reply>Ada &lt;engineer&gt;<\/reply>/);
  });

  it("keeps Val's line to one plain line Slack cannot turn into a link, tag or format", () => {
    assert.equal(cleanVoice('  "All *done* <@U1>\n_yay_!"  '), "All done @U1 yay!");
    assert.equal(cleanVoice("   "), null);
    assert.equal(cleanVoice("x".repeat(300))!.length, 218);
  });

  it("falls back on varied lines, never one stock phrase", () => {
    for (const lines of Object.values(FALLBACK_LINES)) assert.ok(lines.length >= 2);
    assert.notEqual(
      fallbackLine("changed", () => 0),
      fallbackLine("changed", () => 0.99),
    );
    assert.ok(
      !Object.values(FALLBACK_LINES)
        .flat()
        .some((l) => l.startsWith("You bet")),
    );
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

describe("tagging the app", () => {
  it("finds the app's mention, with or without a name, and no one else's", () => {
    assert.equal(mentionsBot("<@UVAL> Ada engineer", "UVAL"), true);
    assert.equal(mentionsBot("Ada engineer <@UVAL|val>", "UVAL"), true);
    assert.equal(mentionsBot("<@UVALX> Ada engineer", "UVAL"), false);
    assert.equal(mentionsBot("@Val Ada engineer", "UVAL"), false);
  });

  it("takes the app's mention out of what Claude reads, and leaves others", () => {
    assert.equal(withoutBotMention("<@UVAL>  Ada engineer, thanks <@U2>", "UVAL"), "Ada engineer, thanks <@U2>");
  });
});
