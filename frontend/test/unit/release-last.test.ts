/**
 * Which release is a bootcamp's last: the one that completes the active
 * bootcamp and makes the next scheduled one active. Every class the bootcamp
 * holds must be out once it is, and a class it does not hold never waits.
 */

import { test } from "node:test";
import assert from "node:assert/strict";

import { releasesLast } from "@/lib/reporting/bootcamp-values";

const at = { at: new Date("2026-11-20T19:09:36Z") };
const both = { holdsBootcamp: true, intermediate: true };

test("with both classes held, the first release is not the last, whichever it is", () => {
  const none = { ...both, released: { bootcamp: null, intermediate: null } };
  assert.equal(releasesLast(none, "bootcamp"), false);
  assert.equal(releasesLast(none, "intermediate"), false);
});

test("with both classes held, releasing the other is the last, in either order", () => {
  // November 2026: Intermediate went out first, then Bootcamp.
  assert.equal(releasesLast({ ...both, released: { bootcamp: null, intermediate: at } }, "bootcamp"), true);
  assert.equal(releasesLast({ ...both, released: { bootcamp: at, intermediate: null } }, "intermediate"), true);
});

test("a bootcamp holding one class has its only release as its last", () => {
  const btcOnly = { holdsBootcamp: true, intermediate: false, released: { bootcamp: null, intermediate: null } };
  const intOnly = { holdsBootcamp: false, intermediate: true, released: { bootcamp: null, intermediate: null } };
  assert.equal(releasesLast(btcOnly, "bootcamp"), true);
  assert.equal(releasesLast(intOnly, "intermediate"), true);
});
