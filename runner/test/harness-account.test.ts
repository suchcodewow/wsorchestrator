/**
 * Which Harness account a run's calls go to.
 *
 * A workshop booked with one of the organizer's saved tokens is built in, and
 * torn down from, that token's account; every other run uses this deployment's
 * own. Every Harness call reads `harnessCfg()`, so this is the one place the
 * choice is made, and a leak between the two — a teardown aimed at the site's
 * account, or two runs in one reaper tick sharing a token — would delete the
 * wrong organization.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { harnessCfg, inOrganizerAccount, withHarnessAccount } from "../src/config.js";

process.env.HARNESS_ACCOUNT_ID = "site-account";
process.env.HARNESS_API_KEY = "site-key";

const theirs = { accountId: "organizer-account", apiKey: "organizer-key" };

describe("withHarnessAccount", () => {
  test("null leaves the deployment's own account", async () => {
    await withHarnessAccount(null, async () => {
      assert.equal(harnessCfg().accountId, "site-account");
      assert.equal(harnessCfg().apiKey, "site-key");
      assert.equal(inOrganizerAccount(), false);
    });
  });

  test("an account holds across awaits inside the work, and ends with it", async () => {
    await withHarnessAccount(theirs, async () => {
      await new Promise((r) => setTimeout(r, 5));
      assert.equal(harnessCfg().accountId, "organizer-account");
      assert.equal(harnessCfg().apiKey, "organizer-key");
      assert.equal(inOrganizerAccount(), true);
    });
    assert.equal(harnessCfg().accountId, "site-account");
    assert.equal(inOrganizerAccount(), false);
  });

  test("two runs at once each keep their own", async () => {
    const seen: string[] = [];
    await Promise.all([
      withHarnessAccount(theirs, async () => {
        await new Promise((r) => setTimeout(r, 10));
        seen.push(`a:${harnessCfg().accountId}`);
      }),
      withHarnessAccount(null, async () => {
        await new Promise((r) => setTimeout(r, 1));
        seen.push(`b:${harnessCfg().accountId}`);
      }),
    ]);
    assert.deepEqual(seen.sort(), ["a:organizer-account", "b:site-account"]);
  });
});
