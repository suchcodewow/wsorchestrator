/**
 * What of the Scheduler a bootcamp's Additional Staff reach, against a real
 * database.
 *
 * Someone on a bootcamp's Additional Staff, with no Training role, reads the
 * bootcamps they are on, whatever their status, and no other: not one they are
 * not on, and not an id that names nothing. While a bootcamp they are on is
 * active they are judging, which is what lets them score. At Edit they change
 * that bootcamp, and only that one; at View they change nothing. A Training
 * Viewer reads every bootcamp and changes none; a Training Administrator
 * changes every one. The pages and routes all ask `mayReadBootcamp` and
 * `mayEditBootcamp`, and the Scheduler's list narrows with
 * `listBootcamps(…, staffOf)`.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";

import { db } from "@/db";
import { additionalStaff, bootcamps } from "@/db/schema";
import { BOOTCAMP_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { listBootcamps, updateBootcamp } from "@/lib/scheduler/bootcamps";
import { bootcampStaffNow, onActiveBootcampStaff, mayEditBootcamp, mayReadBootcamp } from "@/lib/scheduler/staff-access";
import { PERSONAS } from "../support/access";
import { testScope, type TestUser } from "../support/seed";

const scope = testScope("schedjudge");

let alice: TestUser;
let judge: TestUser;
let editor: TestUser;
let activeId: string;
let scheduledId: string;
let otherId: string;

const as = (user: TestUser, access = user.access) => ({ access, email: user.email });

async function bootcamp(startDate: string): Promise<string> {
  const [made] = await db
    .insert(bootcamps)
    .values({ startDate, btcDays: 4, intDays: 3, status: "scheduled", createdBy: alice.id })
    .returning({ id: bootcamps.id });
  return made!.id;
}

before(async () => {
  await scope.setUp();
  alice = await scope.createUser("alice", PERSONAS.operator);
  judge = await scope.createUser("judge", PERSONAS.activeBootcampStaff);
  activeId = await scope.activeBootcamp(alice.id);
  scheduledId = await bootcamp("2027-02-01");
  otherId = await bootcamp("2027-03-01");
  // On a later bootcamp as well, which they now read before it is active.
  await db.insert(additionalStaff).values({ bootcampId: scheduledId, email: judge.email }).onConflictDoNothing();
  // Someone at Edit on the scheduled bootcamp only, with no role of any kind.
  editor = await scope.createUser("editor", { ...PERSONAS.nobody, bootcampStaff: "edit" });
  await scope.createEmployee("editor", editor.email);
  await db.insert(additionalStaff).values({ bootcampId: scheduledId, email: editor.email, level: "edit" });
});
after(() => scope.tearDown());

describe("judging", () => {
  test("someone on the active bootcamp's staff is judging", async () => {
    assert.equal(await onActiveBootcampStaff(judge.email), true);
  });

  test("someone on only a scheduled bootcamp's staff is not, whatever their level", async () => {
    assert.equal(await onActiveBootcampStaff(editor.email), false);
  });
});

describe("bootcampStaffNow", () => {
  test("is the most someone may do on any bootcamp's staff", async () => {
    assert.equal(await bootcampStaffNow(judge.email), "view");
    assert.equal(await bootcampStaffNow(editor.email), "edit");
    assert.equal(await bootcampStaffNow(alice.email), null);
    assert.equal(await bootcampStaffNow(null), null);
  });
});

describe("mayReadBootcamp", () => {
  test("someone on a bootcamp's staff reads the bootcamps they are on, whatever their status", async () => {
    assert.equal(await mayReadBootcamp(as(judge), activeId), true);
    assert.equal(await mayReadBootcamp(as(judge), scheduledId), true);
    assert.equal(await mayReadBootcamp(as(editor), scheduledId), true);
  });

  test("and none they are not on, nor an id that names nothing", async () => {
    assert.equal(await mayReadBootcamp(as(judge), otherId), false);
    assert.equal(await mayReadBootcamp(as(editor), activeId), false);
    assert.equal(await mayReadBootcamp(as(judge), randomUUID()), false);
    assert.equal(await mayReadBootcamp(as(judge), "not-an-id"), false);
  });

  test("a Training Viewer reads every bootcamp", async () => {
    for (const id of [activeId, scheduledId, otherId]) {
      assert.equal(await mayReadBootcamp(as(alice, PERSONAS.trainingViewer), id), true);
    }
  });

  test("someone with neither reads none, the active one included", async () => {
    for (const p of ["nobody", "assessmentsViewer", "peopleManager"] as const) {
      assert.equal(await mayReadBootcamp(as(alice, PERSONAS[p]), activeId), false, p);
    }
  });
});

describe("mayEditBootcamp", () => {
  test("Edit on a bootcamp's staff changes that bootcamp and no other", async () => {
    assert.equal(await mayEditBootcamp(as(editor), scheduledId), true);
    assert.equal(await mayEditBootcamp(as(editor), activeId), false);
    assert.equal(await mayEditBootcamp(as(editor), otherId), false);
  });

  test("View on a bootcamp's staff changes nothing of it", async () => {
    assert.equal(await mayEditBootcamp(as(judge), activeId), false);
    assert.equal(await mayEditBootcamp(as(judge), scheduledId), false);
  });

  test("a Training Administrator changes every bootcamp, and a Training Viewer none", async () => {
    for (const id of [activeId, scheduledId, otherId]) {
      assert.equal(await mayEditBootcamp(as(alice, PERSONAS.trainingAdmin), id), true);
      assert.equal(await mayEditBootcamp(as(alice, PERSONAS.trainingViewer), id), false);
    }
  });
});

describe("listBootcamps for someone on a bootcamp's staff", () => {
  test("lists the bootcamps they are on, and nothing else", async () => {
    const query = parseListQuery({}, BOOTCAMP_LIST);
    assert.deepEqual((await listBootcamps(query, true, judge.email)).rows.map((r) => r.id).sort(), [activeId, scheduledId].sort());
    assert.deepEqual(
      (await listBootcamps(query, true, editor.email)).rows.map((r) => r.id),
      [scheduledId],
    );
  });
});

describe("saving a bootcamp's staff", () => {
  const levelOf = async (email: string) =>
    (
      await db
        .select({ level: additionalStaff.level })
        .from(additionalStaff)
        .where(and(eq(additionalStaff.bootcampId, scheduledId), eq(additionalStaff.email, email)))
    )[0]?.level;

  test("someone named by email keeps their level; given one, they take it", async () => {
    const kept = await updateBootcamp(alice.id, scheduledId, { staff: [editor.email, { email: judge.email, level: "edit" }] });
    assert.ok(kept.ok, JSON.stringify(kept));
    assert.equal(await levelOf(editor.email), "edit");
    assert.equal(await levelOf(judge.email), "edit");
    const lowered = await updateBootcamp(alice.id, scheduledId, { staff: [{ email: editor.email, level: "view" }, judge.email] });
    assert.ok(lowered.ok, JSON.stringify(lowered));
    assert.equal(await levelOf(editor.email), "view");
    assert.equal(await levelOf(judge.email), "edit");
  });

  test("anyone left out comes off it", async () => {
    const saved = await updateBootcamp(alice.id, scheduledId, { staff: [judge.email] });
    assert.ok(saved.ok, JSON.stringify(saved));
    assert.equal(await levelOf(editor.email), undefined);
    assert.equal(await mayReadBootcamp(as(editor), scheduledId), false);
  });
});
