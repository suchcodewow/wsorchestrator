/**
 * Live Sessions' class score: assessments (each at its own weight), the
 * exams, and for Bootcamp Sales PG, at 60 / 10 / 10 / 20 or 60 / 20 / 20;
 * and the unweighted score that counts every item the same.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { countsPg, formatRanked, isScoreMode, pgOnScale, pgPending, unweightedScore, weightedScore } from "@/lib/reporting/bootcamp-values";

const none = { assessments: [], entrance: null, exit: null, pgPoints: null, topPg: null, withPg: false, final: false };
const a = (score: number, weight = 1) => ({ score, weight });

describe("weightedScore", () => {
  test("is null with nothing in", () => {
    assert.equal(weightedScore(none), null);
  });

  test("without PG: assessments 60%, each exam 20%", () => {
    // Exams as shares of 4: 90% is 3.6, 70% is 2.8. 0.6 × 3.2 + 0.2 × 3.6 + 0.2 × 2.8 = 3.2.
    assert.equal(weightedScore({ ...none, assessments: [a(3), a(3.4)], entrance: 90, exit: 70 }), 3.2);
  });

  test("with PG: assessments 60%, each exam 10%, PG 20% of the class's top", () => {
    // 0.6 × 3 + 0.1 × 3.2 + 0.1 × 3.84 + 0.2 × (30 / 40 × 4 = 3) = 3.104.
    assert.equal(weightedScore({ assessments: [a(3)], entrance: 80, exit: 96, pgPoints: 30, topPg: 40, withPg: true, final: false }), 3.1);
  });

  test("each assessment's weight decides how they average", () => {
    // Demo counts double: (2 × 4 + 1 × 2) / 3 = 3.33; alone in the score.
    assert.equal(weightedScore({ ...none, assessments: [a(4, 2), a(2, 1)] }), 3.33);
    assert.equal(weightedScore({ ...none, assessments: [a(4, 1), a(2, 1)] }), 3);
  });

  test("to two decimal places", () => {
    assert.equal(weightedScore({ ...none, assessments: [a(3.1), a(2.9), a(3.3)] }), 3.1);
    assert.equal(weightedScore({ ...none, assessments: [a(3)], entrance: 91.3, exit: 88.8 }), 3.24);
  });

  test("leaves out a part not in yet, weighing the rest up to fill its place", () => {
    assert.equal(weightedScore({ ...none, assessments: [a(4)] }), 4);
    // Exit exam missing: (0.6 × 3 + 0.2 × 3.6) / 0.8 = 3.15.
    assert.equal(weightedScore({ ...none, assessments: [a(3)], entrance: 90 }), 3.15);
  });

  test("PG points without PG counting are ignored", () => {
    assert.equal(weightedScore({ ...none, assessments: [a(3)], pgPoints: 40, topPg: 40 }), 3);
  });
});

describe("unweightedScore", () => {
  test("every assessment, each exam and PG count the same", () => {
    // Items: 3, 3.4, 3.6 (entrance), 2.8 (exit) → 12.8 / 4.
    assert.equal(unweightedScore({ ...none, assessments: [a(3), a(3.4)], entrance: 90, exit: 70 }), 3.2);
    // With PG: 3, 3.2, 3.84, 3 → 13.04 / 4.
    assert.equal(unweightedScore({ assessments: [a(3)], entrance: 80, exit: 96, pgPoints: 30, topPg: 40, withPg: true, final: false }), 3.26);
  });

  test("ignores the assessments' weights", () => {
    assert.equal(unweightedScore({ ...none, assessments: [a(4, 2), a(2, 1)] }), 3);
  });

  test("is null with nothing in", () => {
    assert.equal(unweightedScore(none), null);
  });

  test("differs from the weighted score only by the weights", () => {
    const parts = { ...none, assessments: [a(3), a(3)], entrance: 75, exit: 75 };
    // Weighted: 0.6 × 3 + 0.2 × 3 + 0.2 × 3 = 3; unweighted: all four items are 3.
    assert.equal(weightedScore(parts), unweightedScore(parts));
  });
});

describe("PG still blank", () => {
  const rep = { ...none, assessments: [a(3)], entrance: 80, exit: 80, withPg: true, topPg: 40 };

  test("is pending until the class is final, counted without PG", () => {
    assert.equal(pgPending(rep), true);
    // (0.6 × 3 + 0.1 × 3.2 + 0.1 × 3.2) / 0.8 = 3.05.
    assert.equal(weightedScore(rep), 3.05);
  });

  test("counts as 0 once the class is final", () => {
    const final = { ...rep, final: true };
    assert.equal(pgPending(final), false);
    // 0.6 × 3 + 0.1 × 3.2 + 0.1 × 3.2 + 0.2 × 0 = 2.44.
    assert.equal(weightedScore(final), 2.44);
    assert.equal(unweightedScore(final), 2.35, "(3 + 3.2 + 3.2 + 0) / 4: PG a fourth item");
  });

  test("is no business of someone PG does not count for", () => {
    assert.equal(pgPending({ ...rep, withPg: false }), false);
    assert.equal(weightedScore({ ...rep, withPg: false, final: true }), weightedScore({ ...rep, withPg: false }));
  });

  test("points entered are never pending", () => {
    assert.equal(pgPending({ ...rep, pgPoints: 20 }), false);
    // PG 20 of 40 is 2 on the scale: 0.6 × 3 + 0.1 × 3.2 + 0.1 × 3.2 + 0.2 × 2 = 2.84.
    assert.equal(weightedScore({ ...rep, pgPoints: 20 }), 2.84);
  });
});

describe("countsPg and pgOnScale", () => {
  test("PG is for a Bootcamp sales rep, or anyone given points there", () => {
    assert.equal(countsPg("bootcamp", "sales", null), true);
    assert.equal(countsPg("bootcamp", "engineer", null), false);
    assert.equal(countsPg("bootcamp", null, 12), true);
    assert.equal(countsPg("intermediate", "sales", 12), false);
  });

  test("points are a share of the top, on the 1 to 4 scale", () => {
    assert.equal(pgOnScale(30, 40), 3);
    assert.equal(pgOnScale(40, 40), 4);
    assert.equal(pgOnScale(0, 40), 0);
    assert.equal(pgOnScale(null, 40), null);
    assert.equal(pgOnScale(10, null), null);
    assert.equal(pgOnScale(10, 0), null);
  });
});

describe("formatting and modes", () => {
  test("a ranked score to two places", () => {
    assert.equal(formatRanked(3.2), "3.20");
    assert.equal(formatRanked(null), "—");
  });

  test("the two score modes", () => {
    assert.equal(isScoreMode("weighted"), true);
    assert.equal(isScoreMode("unweighted"), true);
    assert.equal(isScoreMode("raw"), false);
  });
});
