/**
 * The Enterprise Developer experience's calendar and forms. The sprint
 * timeline counts business days, so a Friday has to roll over to a Monday;
 * the story's days have to land past the sprint's end; and each form has to
 * refuse to go until it says what the guide asks of it.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { TASKS as GREENLEAF_TASKS } from "@/lib/mimir/code-lab/scenario";
import {
  DAYS,
  DAYS_BEHIND,
  ERROR_CODE,
  NEXT_CYCLE_DAY,
  RIGHT_GROUP,
  SPRINT_DAYS,
  START_CODE,
  TASKS,
  WIKI,
  businessDate,
  fieldOk,
  firstTicketFields,
  formComplete,
  jiraFields,
  secondTicketFields,
  sprintHealth,
  sprintOf,
  weekdayOf,
} from "@/lib/mimir/enterprise-dev/scenario";

/** The values each field's guide says to enter, with something for a field it gives up on. */
const asGuided = (fields: ReturnType<typeof firstTicketFields>) =>
  Object.fromEntries(fields.filter((f) => f.fixed === undefined).map((f) => [f.id, f.guide ?? f.options?.[0] ?? "anything"]));

describe("the sprint calendar", () => {
  test("skips weekends: day 5 is a Friday and day 6 the Monday after", () => {
    assert.equal(weekdayOf(1), "Mon");
    assert.equal(weekdayOf(5), "Fri");
    assert.equal(weekdayOf(6), "Mon");
    assert.equal(businessDate(6).getTime() - businessDate(5).getTime(), 3 * 86_400_000);
  });

  test("a sprint is ten business days", () => {
    assert.equal(sprintOf(SPRINT_DAYS), 1);
    assert.equal(sprintOf(SPRINT_DAYS + 1), 2);
  });

  test("starts green and ends red", () => {
    assert.equal(sprintHealth(DAYS.code), "on-track");
    assert.equal(sprintHealth(DAYS.deployed), "late");
  });

  test("the deployment lands after the sprint, and the next one starts behind", () => {
    assert.ok(DAYS.deployed > SPRINT_DAYS);
    assert.equal(sprintOf(NEXT_CYCLE_DAY), 2);
    assert.ok(DAYS_BEHIND > 0);
    assert.equal(weekdayOf(NEXT_CYCLE_DAY), "Mon");
  });

  test("the story's days only move forward", () => {
    const days = Object.values(DAYS);
    assert.deepEqual(
      days,
      [...days].sort((a, b) => a - b),
    );
  });
});

describe("the change", () => {
  test("isn't done until the banner says $50", () => {
    assert.equal(TASKS[0]!.done(START_CODE), false);
    assert.equal(TASKS[0]!.done(START_CODE.replace("$75", "$50")), true);
  });

  test("uses the same kind of task as the Developer experience", () => {
    assert.deepEqual(Object.keys(TASKS[0]!).sort(), Object.keys(GREENLEAF_TASKS[0]!).sort());
  });
});

describe("the troubleshooting wiki", () => {
  test("has dozens of codes, and none is the one that failed", () => {
    assert.ok(WIKI.length >= 24);
    assert.ok(WIKI.every((w) => w.code !== ERROR_CODE));
  });

  test("lists each code once", () => {
    assert.equal(new Set(WIKI.map((w) => w.code)).size, WIKI.length);
  });
});

describe("the forms", () => {
  test("the first ticket goes with any group the player guesses", () => {
    const fields = firstTicketFields("Sam");
    assert.equal(formComplete(fields, asGuided(fields)), true);
    assert.equal(formComplete(fields, { ...asGuided(fields), group: "MAINFRAME-BATCH-OPS" }), true);
    assert.equal(formComplete(fields, { ...asGuided(fields), group: "" }), false);
  });

  test("the second ticket needs the right group, the error code and the build stack", () => {
    const fields = secondTicketFields("Sam");
    const guided = asGuided(fields);
    assert.equal(guided.group, RIGHT_GROUP);
    assert.equal(formComplete(fields, guided), true);
    assert.equal(formComplete(fields, { ...guided, group: "PLAT-ENG-BLD-OPS-T1" }), false);
    assert.equal(formComplete(fields, { ...guided, description: "My build is failing on Node.js 20." }), false);
    assert.equal(formComplete(fields, { ...guided, description: `Fails with ${ERROR_CODE}.` }), false);
  });

  test("the deployment request goes once every field says what the guide says", () => {
    const fields = jiraFields("Sam");
    const guided = asGuided(fields);
    assert.equal(formComplete(fields, guided), true);
    assert.equal(formComplete(fields, { ...guided, buildType: "Container (OCI), non-golden, Node (v1 attestation)" }), false);
  });

  test("a fixed field counts as filled in", () => {
    const caller = firstTicketFields("Sam").find((f) => f.id === "caller")!;
    assert.equal(fieldOk(caller, ""), true);
  });

  test("every field the guide answers accepts its own answer", () => {
    for (const f of [...firstTicketFields("Sam"), ...secondTicketFields("Sam"), ...jiraFields("Sam")]) {
      if (f.guide) assert.equal(fieldOk(f, f.guide), true, f.label);
      if (f.guide && f.kind === "select") assert.ok(f.options?.includes(f.guide), f.label);
    }
  });
});
