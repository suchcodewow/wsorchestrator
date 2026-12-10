/**
 * Post-Intermediate Auto-Enroll and the retake (Form C), against a real database.
 *
 * 1. Off, nobody may sit Form C.
 * 2. On, someone who graduated Intermediate (scored in an Intermediate class
 *    that is released) and finished a Form A sitting may; either alone is not enough.
 * 3. Someone not covered is refused with `not_enrolled`, whatever else holds.
 * 4. They are Participants while it is on, and counted apart from the Bootcamp's.
 * 5. They are reminded about the retake, not the first sitting, and finishing
 *    the retake takes them off the list.
 * 6. Form C asks Form A's questions.
 *
 * Both enrolment switches are database-wide, so the suite saves them first and puts them back.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { eq, inArray } from "drizzle-orm";

import { db } from "@/db";
import { IRIS_SETTINGS_KEYS, irisAttempts, irisItemReviews, irisSettings } from "@/db/schema";
import { setTrack, startSitting } from "@/lib/iris/attempts";
import { ENGINE, questionFormOf } from "@/lib/iris/engine";
import { canSitPostIntermediate, isParticipantNow, participantCounts, setPostIntermediateEnroll } from "@/lib/iris/participants";
import { dueParticipants } from "@/lib/iris/reminders";
import { approveDrafts, itemsOf } from "@/lib/iris/reviews";
import { PERSONAS } from "../support/access";
import { testScope, type TestUser } from "../support/seed";

const scope = testScope("irispi");
const KEYS = [IRIS_SETTINGS_KEYS.postIntermediateAutoEnroll, IRIS_SETTINGS_KEYS.bootcampAutoEnroll];
let saved: (typeof irisSettings.$inferSelect)[] = [];
let savedReviews: (typeof irisItemReviews.$inferSelect)[] = [];
let admin: TestUser;
let graduate: TestUser;
let onlyGraduated: TestUser;
let onlySat: TestUser;

async function finishedOnA(userId: string, subject = "sdlc") {
  await db.insert(irisAttempts).values({
    userId,
    subject,
    form: "A",
    mode: "live",
    level: ENGINE.START,
    startedAt: new Date(),
    finishedAt: new Date(),
    placement: 1,
    confidence: "high",
    questions: 9,
  });
}

before(async () => {
  await scope.setUp();
  saved = await db.select().from(irisSettings).where(inArray(irisSettings.key, KEYS));
  await db.delete(irisSettings).where(inArray(irisSettings.key, KEYS));
  savedReviews = await db.select().from(irisItemReviews);
  await db.delete(irisItemReviews);
  admin = await scope.createUser("admin", PERSONAS.assessmentsAdmin);
  graduate = await scope.createUser("graduate", PERSONAS.nobody);
  onlyGraduated = await scope.createUser("onlygrad", PERSONAS.nobody);
  onlySat = await scope.createUser("onlysat", PERSONAS.nobody);

  await scope.createAttendance(admin.id, graduate.email, "intermediate", "2026-04-06");
  await scope.createAttendance(admin.id, onlyGraduated.email, "intermediate", "2026-04-06");
  await finishedOnA(graduate.id);
  await finishedOnA(onlySat.id);
  await approveDrafts(admin.id, "sdlc", "A");
});

after(async () => {
  await db.delete(irisItemReviews);
  if (savedReviews.length) await db.insert(irisItemReviews).values(savedReviews);
  await db.delete(irisSettings).where(inArray(irisSettings.key, KEYS));
  if (saved.length) await db.insert(irisSettings).values(saved);
  await scope.tearDown();
});

describe("Post-Intermediate Auto-Enroll", () => {
  test("off, nobody may sit Form C", async () => {
    assert.equal(await canSitPostIntermediate(graduate.id), false);
    assert.equal(await isParticipantNow(graduate.email), false);
  });

  test("on, a graduate who sat before the Bootcamp may, and either alone is not enough", async () => {
    await setPostIntermediateEnroll(admin.id, true);
    assert.equal(await canSitPostIntermediate(graduate.id), true);
    assert.equal(await canSitPostIntermediate(onlyGraduated.id), false, "graduated, never sat");
    assert.equal(await canSitPostIntermediate(onlySat.id), false, "sat, never graduated");
  });

  test("they are Participants while it is on, and counted apart", async () => {
    assert.equal(await isParticipantNow(graduate.email), true);
    assert.equal(await isParticipantNow(onlySat.email), false);
    const counts = await participantCounts();
    assert.ok(counts.postIntermediate >= 1);
    assert.equal(counts.total, counts.manual + counts.auto + counts.postIntermediate);
    await setPostIntermediateEnroll(admin.id, false);
    assert.equal(await isParticipantNow(graduate.email), false);
    await setPostIntermediateEnroll(admin.id, true);
  });

  test("someone not covered is refused Form C, however far along they are", async () => {
    await setTrack(onlySat.id, "AE");
    assert.deepEqual(await startSitting(onlySat.id, "sdlc", "C", "live"), { ok: false, error: "not_enrolled" });
    await setTrack(graduate.id, "AE");
    const started = await startSitting(graduate.id, "sdlc", "C", "live");
    assert.ok(started.ok, "a covered graduate starts it");
    await db.delete(irisAttempts).where(eq(irisAttempts.id, started.ok ? started.sitting.attemptId : ""));
  });

  test("Form C asks Form A's questions", () => {
    assert.equal(questionFormOf("C"), "A");
    assert.deepEqual(
      itemsOf("sdlc", "C").map((i) => i.id),
      itemsOf("sdlc", "A").map((i) => i.id),
    );
  });

  test("they are reminded about the retake, and finishing it takes them off the list", async () => {
    const mine = async () => (await dueParticipants(graduate.email)).due.filter((d) => d.form === "C");
    const before = await mine();
    assert.equal(before.length, 1);
    assert.deepEqual(before[0]!.status.done, []);
    // The first sitting is not asked of them again.
    assert.equal((await dueParticipants(graduate.email)).due.filter((d) => d.form === "A").length, 0);

    for (const subject of before[0]!.status.notStarted) {
      await db.insert(irisAttempts).values({
        userId: graduate.id,
        subject,
        form: "C",
        mode: "live",
        level: ENGINE.START,
        startedAt: new Date(),
        finishedAt: new Date(),
        placement: 2,
        confidence: "high",
        questions: 9,
      });
    }
    assert.equal((await mine()).length, 0);
    await db.delete(irisAttempts).where(eq(irisAttempts.userId, graduate.id));
  });
});
