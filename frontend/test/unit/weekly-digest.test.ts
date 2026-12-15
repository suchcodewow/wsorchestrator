/**
 * Val's weekly digest message: one sentence for each area, nothing for an
 * area with nothing to say, and it goes only to the people it is set up for.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { digestSections, digestText, type DigestStats } from "@/lib/weekly-digest-values";

const quiet: DigestStats = {
  from: "Dec 8",
  to: "Dec 15",
  hibob: { syncs: 0, headcountBefore: null, headcountNow: null, starters: 0, leavers: 0 },
  slack: { channelSyncs: 0, invited: 0, removed: 0, messages: 0 },
  meetings: {
    cohortSyncs: 0,
    cohortInvited: 0,
    cohortRemoved: 0,
    bootcampSyncs: 0,
    bootcampCreated: 0,
    bootcampInvited: 0,
    bootcampRemoved: 0,
    eventCreated: 0,
    eventInvited: 0,
    eventRemoved: 0,
  },
  events: { rosterChanges: 0, leaderChoiceSaves: 0 },
  failures: { count: 0, topReason: null },
};

const busy: DigestStats = {
  from: "Dec 8",
  to: "Dec 15",
  hibob: { syncs: 29, headcountBefore: 1480, headcountNow: 1471, starters: 6, leavers: 5 },
  slack: { channelSyncs: 28, invited: 13, removed: 7, messages: 53 },
  meetings: {
    cohortSyncs: 170,
    cohortInvited: 14,
    cohortRemoved: 7,
    bootcampSyncs: 88,
    bootcampCreated: 8,
    bootcampInvited: 112,
    bootcampRemoved: 12,
    eventCreated: 0,
    eventInvited: 0,
    eventRemoved: 0,
  },
  events: { rosterChanges: 51, leaderChoiceSaves: 4 },
  failures: {
    count: 462,
    topReason: "Zoom GET /meetings/96875195519 answered 400: Invalid access token, does not contain permissions:[User:Read].",
  },
};

describe("weekly digest text", () => {
  test("is one sentence for each area, with Needs attention only when something failed", () => {
    const sections = digestSections(busy);
    assert.deepEqual(
      sections.map((s) => s.heading),
      ["People and HiBob", "Slack", "Meetings", "Events", "Needs attention"],
    );
    for (const s of sections) assert.equal((s.text.match(/\.(\s|$)/g) ?? []).length, 1, s.text);
    assert.match(
      sections[0]!.text,
      /synced with HiBob 29 times, and active headcount moved from 1,480 to 1,471 \(6 people started, 5 people who left came off event rosters\)\.$/,
    );
    assert.match(
      sections[4]!.text,
      /^462 meeting changes failed, most often with: Zoom answered 400: Invalid access token, does not contain permissions:\[User:Read\]\.$/,
    );
    assert.match(sections[1]!.text, /sent 53 messages.*moved 20 people/);
    assert.match(sections[2]!.text, /creating 8 meetings and making 145 invite changes/);
    assert.deepEqual(
      digestSections({ ...busy, failures: { count: 0, topReason: null } }).map((s) => s.heading),
      ["People and HiBob", "Slack", "Meetings", "Events"],
    );
  });

  test("leaves out areas with nothing to say, and says so when the week was quiet", () => {
    assert.deepEqual(digestSections(quiet), []);
    assert.match(digestText(quiet), /quiet week/);
    assert.deepEqual(
      digestSections({ ...quiet, hibob: { ...quiet.hibob, syncs: 1, headcountBefore: 10, headcountNow: 10 } }).map((s) => s.text),
      ["I synced with HiBob 1 time, and active headcount held at 10."],
    );
  });

  test("names the week and opens as Val", () => {
    const text = digestText(busy);
    assert.match(text, /^\*Val's week in review\* \(Dec 8 – Dec 15\)\n\nHi, here's what I got up to last week\./);
    assert.match(text, /\*Needs attention:\*/);
  });
});

describe("weekly digest delivery", () => {
  const source = readFileSync(new URL("../../src/lib/weekly-digest.ts", import.meta.url), "utf8");

  test("goes only to the person it was set up for, and counts no dry runs", () => {
    assert.match(source, /DIGEST_RECIPIENTS: readonly string\[\] = \["shawn\.pearson@harness\.io"\]/);
    assert.equal(source.match(/chat\.postMessage/g)?.length, 1);
    assert.match(source, /for \(const email of DIGEST_RECIPIENTS\)/);
    for (const table of ["slack_sync_runs", "iris_reminder_runs", "meeting_sync_runs", "bootcamp_meeting_runs", "event_meeting_runs"])
      assert.match(source, new RegExp(`from ${table} where not dry_run|from ${table}\\s*\\n?\\s*where not dry_run`), table);
  });
});
