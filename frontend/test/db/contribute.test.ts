/**
 * Contribute: a person captures only their own live workshops, once per
 * workshop; a removal can only be recommended; and only their own switched-on
 * My Content can go into a workshop they book.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

import { db } from "@/db";
import { contributionCaptures, contributionChanges, workshopRuns } from "@/db/schema";
import {
  capturableWorkshops,
  getCapture,
  listChanges,
  listMyContent,
  listRecommendations,
  readCaptureUpdate,
  setChoice,
  startCapture,
  updateCapture,
  usableMyContentIds,
} from "@/lib/contribute/captures";
import { CAPTURE_CHANGE_LIST, MY_CONTENT_LIST, RECOMMENDATION_LIST } from "@/lib/list-specs";
import { PERSONAS } from "../support/access";
import { createRun, testScope } from "../support/seed";

const scope = testScope("contribute");

let alice: { id: string };
let bob: { id: string };
let runId: string;

const page1 = <S extends string>(spec: { sort: S; dir: "asc" | "desc" }) => ({ q: "", sort: spec.sort, dir: spec.dir, page: 1 });

before(async () => {
  await scope.setUp();
  alice = await scope.createUser("alice", PERSONAS.operator);
  bob = await scope.createUser("bob", PERSONAS.operator);
  runId = await createRun(alice.id, "wo-test Contribute workshop");
});
after(async () => {
  await scope.tearDown();
});

async function addChange(captureId: string, key: string, changeType: "added" | "removed", position: number) {
  const [row] = await db
    .insert(contributionChanges)
    .values({ captureId, source: "harness", changeKey: key, changeType, title: `Change ${key}`, fingerprint: key, position })
    .returning();
  return row!;
}

describe("contribute", () => {
  test("a workshop that is not live, or not yours, cannot be captured", async () => {
    assert.deepEqual(await startCapture(alice.id, runId), { ok: false, error: "not_capturable" });
    await db.update(workshopRuns).set({ status: "ready" }).where(eq(workshopRuns.id, runId));
    assert.deepEqual(await startCapture(bob.id, runId), { ok: false, error: "not_found" });
    assert.deepEqual(await startCapture(alice.id, "not-a-uuid"), { ok: false, error: "not_found" });
    assert.deepEqual(
      (await capturableWorkshops(alice.id)).map((w) => w.id),
      [runId],
    );
    assert.deepEqual(await capturableWorkshops(bob.id), []);
  });

  test("capturing again re-queues the one capture, and leaves one under way alone", async () => {
    const first = await startCapture(alice.id, runId);
    assert.ok(first.ok);
    assert.equal(first.created, true);
    assert.equal(first.capture.status, "queued");
    // No runner job here, so it stays queued for the scheduler.
    assert.equal(first.started, false);

    const again = await startCapture(alice.id, runId);
    assert.ok(again.ok);
    assert.equal(again.already, true);
    assert.equal(again.capture.id, first.capture.id);

    await db.update(contributionCaptures).set({ status: "failed", error: "boom" }).where(eq(contributionCaptures.id, first.capture.id));
    const redo = await startCapture(alice.id, runId);
    assert.ok(redo.ok);
    assert.equal(redo.created, false);
    assert.equal(redo.already, false);
    assert.equal(redo.capture.id, first.capture.id);
    assert.equal(redo.capture.status, "queued");
    assert.equal(redo.capture.error, null);

    const rows = await db.select().from(contributionCaptures).where(eq(contributionCaptures.runId, runId));
    assert.equal(rows.length, 1);
  });

  test("a capture, its changes and its choices are only ever its owner's", async () => {
    const [capture] = await db.select().from(contributionCaptures).where(eq(contributionCaptures.runId, runId));
    const added = await addChange(capture!.id, "a", "added", 0);
    const removed = await addChange(capture!.id, "r", "removed", 1);

    assert.equal(await getCapture(bob.id, capture!.id), null);
    assert.equal((await getCapture(alice.id, capture!.id))?.counts.harness, 2);
    assert.equal(await listChanges(bob.id, capture!.id, "harness", page1(CAPTURE_CHANGE_LIST)), null);
    assert.deepEqual(
      (await listChanges(alice.id, capture!.id, "harness", page1(CAPTURE_CHANGE_LIST)))?.rows.map((c) => c.id),
      [added.id, removed.id],
    );
    assert.equal(await listChanges(bob.id, capture!.id, null, page1(CAPTURE_CHANGE_LIST)), null);
    assert.deepEqual(
      (await listChanges(alice.id, capture!.id, null, page1(CAPTURE_CHANGE_LIST)))?.rows.map((c) => c.id),
      [added.id, removed.id],
    );
    assert.deepEqual(await setChoice(bob.id, added.id, "recommend"), { ok: false, error: "not_found" });
    assert.equal(await updateCapture(bob.id, capture!.id, { myContentEnabled: true }), null);
  });

  test("a removal can only be recommended; keeping a change prepares its recipe, and choosing away drops it", async () => {
    const [capture] = await db.select().from(contributionCaptures).where(eq(contributionCaptures.runId, runId));
    const changes = await db.select().from(contributionChanges).where(eq(contributionChanges.captureId, capture!.id));
    const added = changes.find((c) => c.changeType === "added")!;
    const removed = changes.find((c) => c.changeType === "removed")!;

    assert.deepEqual(await setChoice(alice.id, removed.id, "my_content"), { ok: false, error: "removal_only_recommend" });
    const recommended = await setChoice(alice.id, removed.id, "recommend");
    assert.ok(recommended.ok);
    assert.equal(recommended.change.choice, "recommend");

    const kept = await setChoice(alice.id, added.id, "my_content");
    assert.ok(kept.ok);
    assert.equal(kept.change.recipeStatus, "preparing");

    await db.update(contributionChanges).set({ recipe: [], recipeStatus: "ready" }).where(eq(contributionChanges.id, added.id));
    const ignored = await setChoice(alice.id, added.id, "ignore");
    assert.ok(ignored.ok);
    const [row] = await db.select().from(contributionChanges).where(eq(contributionChanges.id, added.id));
    assert.equal(row!.recipe, null);
    assert.equal(row!.recipeStatus, null);
    assert.equal(row!.choiceBy, alice.id);

    const recs = await listRecommendations({ ...page1(RECOMMENDATION_LIST), q: "Change r" });
    assert.deepEqual(
      recs.rows.map((r) => [r.id, r.recommendedBy]),
      [[removed.id, "alice"]],
    );
  });

  test("only your own switched-on My Content holding a kept change can be booked", async () => {
    const [capture] = await db.select().from(contributionCaptures).where(eq(contributionCaptures.runId, runId));
    const added = (await db.select().from(contributionChanges).where(eq(contributionChanges.captureId, capture!.id))).find(
      (c) => c.changeType === "added",
    )!;

    // Nothing kept yet: not My Content at all.
    assert.deepEqual((await listMyContent(alice.id, page1(MY_CONTENT_LIST))).rows, []);
    assert.ok((await setChoice(alice.id, added.id, "my_content")).ok);

    const cards = (await listMyContent(alice.id, page1(MY_CONTENT_LIST))).rows;
    assert.deepEqual(
      cards.map((c) => [c.id, c.name, c.keptCount, c.changes.map((k) => k.id)]),
      [[capture!.id, "wo-test Contribute workshop", 1, [added.id]]],
    );

    // Switched off, it is not offered and cannot be booked.
    assert.deepEqual((await listMyContent(alice.id, page1(MY_CONTENT_LIST), { enabledOnly: true })).rows, []);
    assert.deepEqual(await usableMyContentIds(alice.id, [capture!.id]), []);

    const parsed = readCaptureUpdate({ myContentName: "  Mine  ", myContentEnabled: true });
    assert.ok(parsed.ok);
    await updateCapture(alice.id, capture!.id, parsed.input);
    assert.deepEqual(await usableMyContentIds(alice.id, [capture!.id]), [capture!.id]);
    assert.deepEqual(await usableMyContentIds(bob.id, [capture!.id]), []);
    assert.equal((await listMyContent(alice.id, page1(MY_CONTENT_LIST), { enabledOnly: true })).rows[0]?.name, "Mine");

    assert.deepEqual(readCaptureUpdate({ myContentName: "x".repeat(121) }), { ok: false, error: "invalid_name" });
    assert.deepEqual(readCaptureUpdate({}), { ok: false, error: "invalid_body" });
  });
});
