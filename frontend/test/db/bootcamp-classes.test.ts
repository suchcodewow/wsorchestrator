/**
 * A bootcamp's two classes, each optional and on dates of its own, against a
 * real database.
 *
 * A bootcamp holds a Bootcamp class, an Intermediate, or both, each with its
 * SE track. Each starts on its own day of the bootcamp, which runs from the
 * earlier class's first day: an intermediate starting two days in has its
 * day 1 on the bootcamp's day 3, and a person in a Bootcamp session that day
 * and an Intermediate one at the same time is busy in both, as on an event.
 * Every bootcamp made before this has both classes starting on day 1.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

import { db } from "@/db";
import { bootcamps } from "@/db/schema";
import { bootcampInputSchema, createBootcamp, getBootcamp, updateBootcamp } from "@/lib/scheduler/bootcamps";
import { createSession, loadSchedule, scheduleBootcamp, sessionInputSchema } from "@/lib/scheduler/schedule";
import { availabilityOn, sessionWithClashesOn } from "@/lib/scheduler/schedules";
import { assignDaySurveys, getSurveyResult } from "@/lib/surveys/surveys";
import { PERSONAS } from "../support/access";
import { testScope, type TestUser } from "../support/seed";

const scope = testScope("bcclass");

let admin: TestUser;
let judge: string;

before(async () => {
  await scope.setUp();
  admin = await scope.createUser("admin", PERSONAS.trainingAdmin);
  judge = admin.email.toLowerCase();
});
after(async () => {
  await db.delete(bootcamps).where(eq(bootcamps.createdBy, admin.id));
  await scope.tearDown();
});

async function made(input: Record<string, unknown>): Promise<string> {
  const created = await createBootcamp(admin.id, bootcampInputSchema.parse({ status: "scheduled", ...input }));
  assert.ok(created.ok, JSON.stringify(created));
  return created.id;
}

describe("a bootcamp whose intermediate starts later", () => {
  let id: string;

  before(async () => {
    id = await made({ startDate: "2027-09-06", btcDays: 4, intDays: 3, intStartDay: 3 });
  });

  test("starts each class's tracks on its own day, and runs to the later-ending one", async () => {
    const bootcamp = (await getBootcamp(id))!;
    assert.deepEqual(
      [bootcamp.startDate, bootcamp.btcDays, bootcamp.btcStartDay, bootcamp.intDays, bootcamp.intStartDay],
      ["2027-09-06", 4, 1, 3, 3],
    );
    const schedule = (await loadSchedule(id))!;
    assert.deepEqual(Object.fromEntries(Object.entries(schedule.days).map(([t, d]) => [t, d.length])), {
      btc: 4,
      int: 3,
      btc_se: 4,
      int_se: 3,
    });
  });

  test("finds a person busy across classes by the date they share, not by the day number", async () => {
    const lead = (track: "btc" | "int", day: number, name: string) =>
      createSession(
        admin.id,
        id,
        sessionInputSchema.parse({ track, day, start: 600, kind: "main", name, minutes: 60, staff: [{ email: judge, leader: true }] }),
      );
    // Bootcamp day 3 and Intermediate day 1 are both Sep 8.
    const bootcampDay3 = await lead("btc", 3, "Bootcamp day three");
    assert.ok(bootcampDay3.ok, JSON.stringify(bootcampDay3));
    const intermediateDay1 = await lead("int", 1, "Intermediate day one");
    assert.ok(intermediateDay1.ok, JSON.stringify(intermediateDay1));

    const read = (await sessionWithClashesOn({ kind: "bootcamp", id }, intermediateDay1.session.id))!;
    assert.deepEqual(
      read.clashes.map((c) => [c.name, c.what.kind]),
      [["Bootcamp day three", "person"]],
    );
    // Bootcamp day 1, a different date, is free at that time.
    const free = await availabilityOn({ kind: "bootcamp", id }, { day: 1, start: 600, minutes: 60 });
    assert.equal(free!.people[judge], undefined);
    const busy = await availabilityOn({ kind: "bootcamp", id }, { track: "int", day: 1, start: 600, minutes: 60 });
    assert.ok(busy!.people[judge]?.some((c) => c.name === "Bootcamp day three"));
  });

  test("dates an intermediate survey by its own class's day", async () => {
    const sent = await assignDaySurveys(admin.id, id, "int", 1);
    assert.ok(sent.ok, JSON.stringify(sent));
    assert.equal((await getSurveyResult(sent.value[0]!.id))!.date, "2027-09-08");
  });

  test("moving the intermediate earlier than the Bootcamp class moves the bootcamp's first day to it", async () => {
    assert.deepEqual(await updateBootcamp(admin.id, id, { startDate: "2027-09-04", btcStartDay: 3, intStartDay: 1 }), { ok: true });
    const b = (await scheduleBootcamp(id))!;
    assert.deepEqual([b.startDate, b.btcStartDay, b.intStartDay], ["2027-09-04", 3, 1]);
  });
});

describe("a bootcamp of one class", () => {
  test("can run its intermediate alone, starting on that class's first day", async () => {
    const id = await made({ startDate: "2027-10-01", btcDays: null, intDays: 2, intStartDay: 4 });
    const b = (await scheduleBootcamp(id))!;
    assert.deepEqual([b.startDate, b.btcDays, b.intDays, b.intStartDay], ["2027-10-04", null, 2, 1]);
    const schedule = (await loadSchedule(id))!;
    assert.deepEqual([schedule.days.btc.length, schedule.days.int.length], [0, 2]);
  });

  test("can drop its intermediate, and must keep a class", async () => {
    const id = await made({ startDate: "2027-11-01", btcDays: 3, intDays: 2 });
    assert.deepEqual(await updateBootcamp(admin.id, id, { intDays: null }), { ok: true });
    assert.equal((await scheduleBootcamp(id))!.intDays, null);
    assert.deepEqual(await updateBootcamp(admin.id, id, { btcDays: null }), { ok: false, error: "invalid" });
    assert.equal(
      bootcampInputSchema.safeParse({ startDate: "2027-11-01", btcDays: null, intDays: null, status: "scheduled" }).success,
      false,
    );
  });
});
