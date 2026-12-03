/**
 * A bootcamp's classes, from the dialog's dates to what is kept: the bootcamp
 * runs from the earlier class's first day, each class counted from it, and a
 * class it does not hold has no days.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { classesFromDrafts, draftOf, normalClasses } from "@/lib/scheduler/bootcamp-classes";

const on = (start: string, end: string) => ({ on: true, start, end });
const off = { on: false, start: "", end: "" };

describe("classesFromDrafts", () => {
  test("counts each class from the earlier one's first day", () => {
    assert.deepEqual(classesFromDrafts(on("2027-09-06", "2027-09-09"), on("2027-09-08", "2027-09-10")), {
      startDate: "2027-09-06",
      btcDays: 4,
      intDays: 3,
      btcStartDay: 1,
      intStartDay: 3,
    });
    assert.deepEqual(classesFromDrafts(on("2027-09-08", "2027-09-09"), on("2027-09-06", "2027-09-06")), {
      startDate: "2027-09-06",
      btcDays: 2,
      intDays: 1,
      btcStartDay: 3,
      intStartDay: 1,
    });
  });

  test("holds one class alone", () => {
    assert.deepEqual(classesFromDrafts(off, on("2027-10-04", "2027-10-05")), {
      startDate: "2027-10-04",
      btcDays: null,
      intDays: 2,
      btcStartDay: 1,
      intStartDay: 1,
    });
  });

  test("refuses no class, missing dates, a class ending before it starts, and one too long", () => {
    for (const [btc, int] of [
      [off, off],
      [on("2027-10-04", ""), off],
      [on("2027-10-04", "2027-10-03"), off],
      [on("2027-10-01", "2027-11-15"), off],
    ] as const) {
      assert.ok("error" in classesFromDrafts(btc, int), JSON.stringify([btc, int]));
    }
  });

  test("undoes draftOf, for a bootcamp as it was saved", () => {
    const saved = { startDate: "2027-09-06", btcDays: 4, intDays: 3, btcStartDay: 1, intStartDay: 3 };
    const btc = draftOf(saved.startDate, saved.btcDays, saved.btcStartDay, 4);
    const int = draftOf(saved.startDate, saved.intDays, saved.intStartDay, 4);
    assert.deepEqual([btc, int], [on("2027-09-06", "2027-09-09"), on("2027-09-08", "2027-09-10")]);
    assert.deepEqual(classesFromDrafts(btc, int), saved);
  });
});

describe("normalClasses", () => {
  test("moves the first day to the earlier class's", () => {
    assert.deepEqual(normalClasses({ startDate: "2027-10-01", btcDays: null, intDays: 2, btcStartDay: 1, intStartDay: 4 }), {
      startDate: "2027-10-04",
      btcDays: null,
      intDays: 2,
      btcStartDay: 1,
      intStartDay: 1,
    });
    assert.equal(normalClasses({ startDate: "2027-10-01", btcDays: null, intDays: null, btcStartDay: 1, intStartDay: 1 }), null);
  });

  test("leaves a bootcamp of two classes from day 1 as it is", () => {
    const both = { startDate: "2027-10-01", btcDays: 4, intDays: 3, btcStartDay: 1, intStartDay: 1 };
    assert.deepEqual(normalClasses(both), both);
  });
});
