/**
 * The handover a bootcamp's last release makes, against a real database: the
 * active bootcamp is completed and the scheduled one starting soonest, today
 * or later, is made active in the same write; one already complete is left
 * as it is. It needs the database to have no active bootcamp of its own, so
 * it skips when another is already active.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { eq, inArray } from "drizzle-orm";

import { db } from "@/db";
import { bootcamps } from "@/db/schema";
import { activeBootcamp, handOverActive, nextScheduledBootcamp } from "@/lib/scheduler/bootcamps";
import { PERSONAS } from "../support/access";
import { testScope, type TestUser } from "../support/seed";

const scope = testScope("handover");
const made: string[] = [];
let admin: TestUser;

async function bootcamp(startDate: string, status: "scheduled" | "active" | "complete"): Promise<string> {
  const [row] = await db
    .insert(bootcamps)
    .values({ startDate, btcDays: 4, intDays: 3, status, createdBy: admin.id })
    .returning({ id: bootcamps.id });
  made.push(row!.id);
  return row!.id;
}

async function statusOf(id: string) {
  const [row] = await db.select({ status: bootcamps.status }).from(bootcamps).where(eq(bootcamps.id, id));
  return row?.status;
}

before(async () => {
  await scope.setUp();
  admin = await scope.createUser("admin", PERSONAS.trainingAdmin);
});

after(async () => {
  if (made.length > 0) await db.delete(bootcamps).where(inArray(bootcamps.id, made));
  await scope.tearDown();
});

describe("handing over the active bootcamp", () => {
  test("completes it and makes the soonest scheduled one to come active, passing over one already past", async (t) => {
    if (await activeBootcamp()) return t.skip("another bootcamp is already active in this database");
    const current = await bootcamp("2026-11-17", "active");
    await bootcamp("2020-01-07", "scheduled");
    const later = await bootcamp("2099-03-02", "scheduled");
    const soonest = await bootcamp("2099-01-05", "scheduled");
    const next = await nextScheduledBootcamp();
    // Another test's bootcamp may start sooner still; then this one cannot tell which won.
    if (next?.id !== soonest) return t.skip("a scheduled bootcamp from elsewhere starts sooner");

    const handover = await handOverActive(current);
    assert.deepEqual(handover, { completed: true, activated: { id: soonest, startDate: "2099-01-05" } });
    assert.equal(await statusOf(current), "complete");
    assert.equal(await statusOf(soonest), "active");
    assert.equal(await statusOf(later), "scheduled");

    // Handing over one no longer active changes nothing.
    assert.deepEqual(await handOverActive(current), { completed: false, activated: null });
    assert.equal(await statusOf(soonest), "active");
    await db.update(bootcamps).set({ status: "complete" }).where(eq(bootcamps.id, soonest));
  });

  test("with none scheduled, only completes it", async (t) => {
    if (await activeBootcamp()) return t.skip("another bootcamp is already active in this database");
    await db.delete(bootcamps).where(inArray(bootcamps.id, made));
    made.length = 0;
    if (await nextScheduledBootcamp()) return t.skip("a scheduled bootcamp from elsewhere is in this database");
    const current = await bootcamp("2026-11-17", "active");
    assert.deepEqual(await handOverActive(current), { completed: true, activated: null });
    assert.equal(await statusOf(current), "complete");
    assert.equal(await activeBootcamp(), null);
  });
});
