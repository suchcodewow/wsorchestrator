/**
 * The budget half of the apply retry decision, and the thing that decision is
 * also used for: whether an attempt's stderr was a failure.
 *
 * `classify.test.ts` pins what a message *means*. This pins what is done about
 * it on the Nth attempt — including that a message the runner is about to
 * retry is not treated as a fault, which is the whole reason a healthy AWS run
 * used to fill its log with red `OptInRequired` blocks.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { APPLY_RETRY_DELAYS_MS, applyAttemptOutcome, freshRetryBudget } from "../src/classify.js";
import { expecting, failure } from "./fixtures/production-failures.js";

describe("applyAttemptOutcome", () => {
  test("retries the warm-up every AWS run actually hits", () => {
    // The pair from run fe1c540a (2026-09-12), which recovered on the first
    // retry and built its cluster — the run that prompted this.
    const stderr = [failure("aws-ec2-optin-describe-azs").message, failure("aws-ec2-optin-createvpc").message].join("\n");

    assert.deepEqual(applyAttemptOutcome(stderr, freshRetryBudget()), {
      action: "retry",
      kind: "warmup",
      delayMs: 60_000,
    });
  });

  test("waits out the AssumeRole race that failed vaevent", () => {
    assert.deepEqual(applyAttemptOutcome(failure("aws-assume-role-into-new-account").message, freshRetryBudget()), {
      action: "retry",
      kind: "warmup",
      delayMs: 60_000,
    });
  });

  test("spends each reason's budget in order, then gives up", () => {
    const stderr = failure("aws-ec2-optin-createvpc").message;
    const spent = freshRetryBudget();

    for (const delayMs of APPLY_RETRY_DELAYS_MS.warmup) {
      assert.deepEqual(applyAttemptOutcome(stderr, spent), {
        action: "retry",
        kind: "warmup",
        delayMs,
      });
      spent.warmup++;
    }

    assert.deepEqual(applyAttemptOutcome(stderr, spent), { action: "fail", kind: "warmup" });
  });

  test("keeps a budget per reason, so one does not consume the other", () => {
    // A run that spent every warm-up attempt can still wait out another run
    // holding Organizations, and vice versa.
    const spent = { ...freshRetryBudget(), warmup: APPLY_RETRY_DELAYS_MS.warmup.length };

    assert.deepEqual(applyAttemptOutcome(failure("aws-org-concurrent-modification").message, spent), {
      action: "retry",
      kind: "contention",
      delayMs: 60_000,
    });
  });

  test("hands back the id of a stale lock, to be released before the retry", () => {
    assert.deepEqual(applyAttemptOutcome(failure("tofu-state-lock-held").message, freshRetryBudget()), {
      action: "retry",
      kind: "stale-lock",
      delayMs: 0,
      lockId: "1786234898762790",
    });
  });

  test("does not wait on a lock it cannot name", () => {
    assert.deepEqual(applyAttemptOutcome("Error: Error acquiring the state lock", freshRetryBudget()), {
      action: "fail",
      kind: "stale-lock",
    });
  });

  test("gives an unrecognised failure exactly one more attempt", () => {
    const stderr = "Error: something no provider has said before";
    const spent = freshRetryBudget();
    assert.deepEqual(applyAttemptOutcome(stderr, spent), { action: "retry", kind: "unrecognised", delayMs: 60_000 });
    spent.unrecognised++;
    assert.deepEqual(applyAttemptOutcome(stderr, spent), { action: "fail", kind: "unrecognised" });
  });

  test("fails on a message no retry can fix, whatever the budget", () => {
    // Destroy-time messages are excluded: they never reach an apply, and the
    // teardown policy decides what they mean.
    for (const f of expecting("fail").filter((f) => !f.selfClearingDestroy)) {
      assert.deepEqual(
        applyAttemptOutcome(f.message, freshRetryBudget()),
        { action: "fail", kind: "permanent" },
        `${f.id} should not be retried`,
      );
    }
  });
});
