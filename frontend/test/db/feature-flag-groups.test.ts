/**
 * Feature flag groups: the site's and each user's, kept apart, and a workshop
 * may only be booked with the site's or its organizer's own.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { inArray } from "drizzle-orm";

import { db } from "@/db";
import { featureFlagGroups } from "@/db/schema";
import {
  createFlagGroup,
  deleteFlagGroup,
  flagGroupChoices,
  listFlagGroups,
  readFlagGroupBody,
  updateFlagGroup,
  usableFlagGroupIds,
} from "@/lib/feature-flag-groups";
import { FLAG_GROUP_LIST } from "@/lib/list-specs";
import { PERSONAS } from "../support/access";
import { testScope } from "../support/seed";

const scope = testScope("flaggroups");
const SITE = "wo-test-flags site";
const created: string[] = [];

let alice: { id: string };
let bob: { id: string };

before(async () => {
  await scope.setUp();
  alice = await scope.createUser("alice", PERSONAS.operator);
  bob = await scope.createUser("bob", PERSONAS.operator);
});
after(async () => {
  // The site's group has no owner to cascade from, so clear this suite's by id.
  if (created.length > 0) await db.delete(featureFlagGroups).where(inArray(featureFlagGroups.id, created));
  await scope.tearDown();
});

async function make(owner: string | null, name: string, flags: string[]) {
  const result = await createFlagGroup(owner, { name, description: "", flags }, alice.id);
  assert.ok(result.ok);
  created.push(result.group.id);
  return result.group;
}

const query = (q: string) => ({ q, sort: FLAG_GROUP_LIST.sort, dir: FLAG_GROUP_LIST.dir, page: 1 });

describe("feature flag groups", () => {
  test("a body is trimmed, blanks and repeats dropped, and a bad identifier refused", () => {
    assert.deepEqual(readFlagGroupBody({ name: " GitOps ", description: " d ", flags: [" A_1 ", "", "A_1", "b.c"] }), {
      ok: true,
      input: { name: "GitOps", description: "d", flags: ["A_1", "b.c"] },
    });
    assert.deepEqual(readFlagGroupBody({ name: "x", flags: ["has space"] }), { ok: false, error: "invalid_flag" });
    assert.deepEqual(readFlagGroupBody({ name: " ", flags: [] }), { ok: false, error: "invalid_name" });
    assert.deepEqual(readFlagGroupBody({ name: "x" }), { ok: false, error: "malformed" });
  });

  test("the site's groups and a user's are listed apart, and a name is unique per owner", async () => {
    const site = await make(null, SITE, ["SITE_FLAG"]);
    const mine = await make(alice.id, SITE, ["MINE_FLAG"]);

    assert.deepEqual(
      (await listFlagGroups(null, query("wo-test-flags"))).rows.map((r) => r.id),
      [site.id],
    );
    assert.deepEqual(
      (await listFlagGroups(alice.id, query("wo-test-flags"))).rows.map((r) => r.id),
      [mine.id],
    );
    assert.deepEqual(await createFlagGroup(null, { name: SITE.toUpperCase(), description: "", flags: [] }, alice.id), {
      ok: false,
      error: "duplicate",
    });
  });

  test("a workshop may name the site's groups and its organizer's own, never someone else's", async () => {
    const site = (await listFlagGroups(null, query("wo-test-flags"))).rows[0]!;
    const alices = (await listFlagGroups(alice.id, query("wo-test-flags"))).rows[0]!;
    const bobs = await make(bob.id, "wo-test-flags bob", ["BOB_FLAG"]);

    assert.deepEqual(await usableFlagGroupIds(alice.id, [site.id, alices.id, bobs.id, "not-a-uuid"]), [site.id, alices.id]);
    assert.deepEqual(await usableFlagGroupIds(bob.id, [alices.id]), []);

    const choices = await flagGroupChoices(alice.id);
    assert.ok(choices.some((c) => c.id === site.id && !c.mine));
    assert.ok(choices.some((c) => c.id === alices.id && c.mine));
    assert.ok(!choices.some((c) => c.id === bobs.id));
  });

  test("one owner cannot edit or delete another's group", async () => {
    const bobs = (await listFlagGroups(bob.id, query("wo-test-flags"))).rows[0]!;
    assert.deepEqual(await updateFlagGroup(alice.id, bobs.id, { name: "taken", description: "", flags: [] }, alice.id), {
      ok: false,
      error: "not_found",
    });
    assert.equal(await deleteFlagGroup(null, bobs.id), null);
    assert.equal(await deleteFlagGroup(bob.id, bobs.id), "wo-test-flags bob");
  });
});
