/**
 * Additional Staff, on a bootcamp and on an event, against a real database.
 *
 * Both are added at View or Edit by whoever administers them: a Training
 * administrator for a bootcamp, an admin on the event for an event. Someone at
 * Edit changes everything there but who is on its staff, which is refused as
 * `admin_only`. An event session's comments tag the event's people, as a
 * bootcamp's tag its own, and each mention reaches the tagged person's inbox
 * saying which event, track and session it is on.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

import { db } from "@/db";
import { bootcamps, additionalStaff, events, mentions } from "@/db/schema";
import { eventStaffNow } from "@/lib/events/access";
import { createEvent, eventInputSchema, eventPatchSchema, eventTracksOf, updateEvent } from "@/lib/events/events";
import { eventInstructorPool } from "@/lib/events/schedule";
import { createSessionOn } from "@/lib/scheduler/schedules";
import { STAFF_LIST, MY_MENTION_LIST } from "@/lib/list-specs";
import { listMyMentions } from "@/lib/mention-store";
import { parseListQuery } from "@/lib/paging";
import { bootcampPatchSchema, updateBootcamp } from "@/lib/scheduler/bootcamps";
import { bootcampStaffNow, onActiveBootcampStaff } from "@/lib/scheduler/staff-access";
import { addComment, addOwnedComment } from "@/lib/scheduler/comments";
import { addStaff, listStaff, setStaffLevel } from "@/lib/scheduler/additional-staff";
import { createSession } from "@/lib/scheduler/schedule";
import { PERSONAS } from "../support/access";
import { TEST_EMAIL_DOMAIN } from "../support/db";
import { testScope, type TestUser } from "../support/seed";

const scope = testScope("addstaff");

let admin: TestUser;
let staffer: string;
let eventId: string;
let trackId: string;
let bootcampId: string;
const outsider = `addstaff_outsider@${TEST_EMAIL_DOMAIN}`;

const myMentions = (email: string) =>
  listMyMentions({ email, access: PERSONAS.nobody }, parseListQuery({}, MY_MENTION_LIST)).then((p) => p.rows);

before(async () => {
  await scope.setUp();
  admin = await scope.createUser("admin", { ...PERSONAS.bothAdmins, events: "administrator" });
  staffer = await scope.createEmployee("staffer");
  const created = await createEvent(
    admin.id,
    eventInputSchema.parse({ name: "Staffed event", tracks: [{ name: "Main", startDate: "2027-05-10", endDate: "2027-05-11" }] }),
  );
  assert.ok(created.ok, JSON.stringify(created));
  eventId = created.id;
  trackId = (await eventTracksOf(eventId))[0]!.id;
  await db.insert(additionalStaff).values({ eventId, email: staffer, level: "edit" });
  const [made] = await db.insert(bootcamps).values({ startDate: "2027-05-03", btcDays: 2, createdBy: admin.id }).returning();
  bootcampId = made!.id;
});
after(() => scope.tearDown());

describe("an event's Additional Staff", () => {
  test("someone at Edit changes the event, but not who is on its staff", async () => {
    assert.deepEqual(await updateEvent(eventId, admin.id, { name: "Staffed event, renamed" }, false, false), { ok: true });
    assert.deepEqual(await updateEvent(eventId, admin.id, { staff: [] }, false, false), { ok: false, error: "admin_only" });
    const still = await db.select().from(additionalStaff).where(eq(additionalStaff.eventId, eventId));
    assert.deepEqual(
      still.map((a) => [a.email, a.level]),
      [[staffer, "edit"]],
    );
  });

  test("an admin on the event adds people at View or Edit, and changes or removes anyone", async () => {
    const other = `addstaff_other@${TEST_EMAIL_DOMAIN}`;
    const access = [
      { email: staffer, level: "view" as const },
      { email: other, level: "edit" as const },
    ];
    assert.deepEqual(await updateEvent(eventId, admin.id, { staff: access }, false, true), { ok: true });
    assert.deepEqual(await updateEvent(eventId, admin.id, { staff: [{ email: staffer, level: "edit" as const }] }, false, true), {
      ok: true,
    });
    const now = await db.select().from(additionalStaff).where(eq(additionalStaff.eventId, eventId));
    assert.deepEqual(
      now.map((a) => [a.email, a.level]),
      [[staffer, "edit"]],
    );
  });

  test("only an Events Administrator makes someone Admin", async () => {
    const admins = [{ email: staffer, level: "admin" as const }];
    assert.deepEqual(await updateEvent(eventId, admin.id, { staff: admins }, false, true), { ok: false, error: "admin_only" });
    assert.deepEqual(await updateEvent(eventId, admin.id, { staff: admins }, true, true), { ok: true });
    assert.deepEqual(await updateEvent(eventId, admin.id, { staff: [{ email: staffer, level: "edit" as const }] }, true, true), {
      ok: true,
    });
  });

  test("everyone on it can run a session and be tagged", async () => {
    const pool = await eventInstructorPool(eventId);
    assert.ok(pool.some((p) => p.email === staffer));
    assert.ok(!pool.some((p) => p.email === outsider));
  });
});

describe("comments on an event's sessions", () => {
  let sessionId: string;

  before(async () => {
    const made = await createSessionOn(
      admin.id,
      { kind: "event", id: eventId },
      {
        track: trackId,
        day: 2,
        kind: "main",
        name: "Keynote",
        minutes: 60,
        emoji: "",
        color: "slate",
        description: "",
        typeId: null,
        roomId: null,
        staff: [],
      },
    );
    assert.ok(made.ok, JSON.stringify(made));
    sessionId = made.session.id;
  });

  const pool = () => eventInstructorPool(eventId);

  test("tag the event's people, and the mention is the event's", async () => {
    const added = await addOwnedComment(admin.id, { kind: "event", id: eventId }, pool, sessionId, {
      body: "@staffer employee bring the slides",
      mentions: [staffer],
    });
    assert.ok(added.ok, JSON.stringify(added));
    const [row] = await db.select().from(mentions).where(eq(mentions.commentId, added.comment.id));
    assert.deepEqual([row!.eventId, row!.bootcampId, row!.email], [eventId, null, staffer]);
  });

  test("cannot tag someone who is not on the event", async () => {
    const added = await addOwnedComment(admin.id, { kind: "event", id: eventId }, pool, sessionId, { body: "hello", mentions: [outsider] });
    assert.deepEqual(added, { ok: false, error: "not_instructor", email: outsider });
  });

  test("reach the inbox of the person tagged, saying which event, track and session", async () => {
    const [mention] = (await myMentions(staffer)).filter((m) => m.eventId === eventId);
    assert.ok(mention, "the mention is in their inbox");
    assert.deepEqual(
      [
        mention.kind,
        mention.sessionId,
        mention.sessionName,
        mention.eventName,
        mention.eventTrackName,
        mention.day,
        mention.track,
        mention.bootcampId,
      ],
      ["comment", sessionId, "Keynote", "Staffed event, renamed", "Main", 2, null, null],
    );
  });
});

describe("a bootcamp's Additional Staff", () => {
  test("someone at Edit changes the bootcamp, but not who is on its staff", async () => {
    assert.deepEqual(await updateBootcamp(admin.id, bootcampId, { btcDays: 3 }, { managesStaff: false }), { ok: true });
    assert.deepEqual(await updateBootcamp(admin.id, bootcampId, { staff: [staffer] }, { managesStaff: false }), {
      ok: false,
      error: "admin_only",
    });
  });

  test("is added at a level, which can be changed later", async () => {
    const added = await addStaff(admin.id, bootcampId, { email: staffer, level: "edit" });
    assert.ok(added.ok, JSON.stringify(added));
    assert.equal(added.member.level, "edit");
    const listed = await listStaff(bootcampId, parseListQuery({}, STAFF_LIST));
    assert.deepEqual(
      listed.rows.map((j) => [j.email, j.level]),
      [[staffer, "edit"]],
    );
    assert.deepEqual(await setStaffLevel(bootcampId, added.member.id, "view"), { ok: true, email: staffer });
    const after = await listStaff(bootcampId, parseListQuery({}, STAFF_LIST));
    assert.equal(after.rows[0]!.level, "view");
  });

  test("a bootcamp session's comment still tags its staff, as the bootcamp's mention", async () => {
    const made = await createSession(admin.id, bootcampId, {
      track: "btc",
      day: 1,
      kind: "main",
      name: "Opening",
      minutes: 60,
      emoji: "",
      color: "slate",
      description: "",
      typeId: null,
      roomId: null,
      assessmentId: null,
      staff: [],
    });
    assert.ok(made.ok, JSON.stringify(made));
    const added = await addComment(admin.id, bootcampId, made.session.id, { body: "@staffer", mentions: [staffer] });
    assert.ok(added.ok, JSON.stringify(added));
    const [row] = await db.select().from(mentions).where(eq(mentions.commentId, added.comment.id));
    assert.deepEqual([row!.bootcampId, row!.eventId], [bootcampId, null]);
    const [mention] = (await myMentions(staffer)).filter((m) => m.bootcampId === bootcampId);
    assert.deepEqual([mention?.bootcampStartDate, mention?.eventId, mention?.track], ["2027-05-03", null, "btc"]);
  });
});

describe("one Additional Staff table for both", () => {
  test("keeps someone's bootcamp and event places apart, each read only where it applies", async () => {
    // By now the staffer is at Edit on the event and on the bootcamp's staff too.
    const rows = await db.select().from(additionalStaff).where(eq(additionalStaff.email, staffer));
    assert.ok(rows.length >= 2);
    assert.ok(rows.every((r) => (r.bootcampId === null) !== (r.eventId === null)));
    assert.equal(await eventStaffNow(staffer), "edit");
    assert.ok(["view", "edit"].includes((await bootcampStaffNow(staffer)) ?? ""));
    const [onlyEvent] = await Promise.all([scope.createEmployee("onlyevent")]);
    await db.insert(additionalStaff).values({ eventId, email: onlyEvent, level: "admin" });
    assert.equal(await bootcampStaffNow(onlyEvent), null);
    assert.equal(await onActiveBootcampStaff(onlyEvent), false);
  });

  test("refuses Admin on a bootcamp, and a row on both or neither", async () => {
    await assert.rejects(db.insert(additionalStaff).values({ bootcampId, email: `addstaff_x@${TEST_EMAIL_DOMAIN}`, level: "admin" }));
    await assert.rejects(db.insert(additionalStaff).values({ bootcampId, eventId, email: `addstaff_y@${TEST_EMAIL_DOMAIN}` }));
    await assert.rejects(db.insert(additionalStaff).values({ email: `addstaff_z@${TEST_EMAIL_DOMAIN}` }));
  });

  test("still takes the old names for the staff field, judges on a bootcamp and access on an event", () => {
    assert.deepEqual((bootcampPatchSchema.parse({ judges: [staffer] }) as { staff?: unknown }).staff, [staffer]);
    assert.deepEqual((eventPatchSchema.parse({ access: [{ email: staffer, level: "view" }] }) as { staff?: unknown }).staff, [
      { email: staffer, level: "view" },
    ]);
  });
});

describe("an Events Manager creating an event", () => {
  const input = (staff: { email: string; level: "view" | "edit" | "admin" }[]) =>
    eventInputSchema.parse({ name: "Managed event", tracks: [{ name: "Main", startDate: "2027-06-07", endDate: "2027-06-08" }], staff });

  test("is made Admin of it, and so may change it and its staff", async () => {
    const manager = await scope.createUser("manager", { ...PERSONAS.nobody, events: "manager" });
    const created = await createEvent(manager.id, input([{ email: staffer, level: "view" }]), { email: manager.email });
    assert.ok(created.ok, JSON.stringify(created));
    const rows = await db.select().from(additionalStaff).where(eq(additionalStaff.eventId, created.id));
    assert.deepEqual(rows.map((a) => [a.email, a.level]).sort(), [
      [manager.email, "admin"],
      [staffer, "view"],
    ]);
    assert.equal(await eventStaffNow(manager.email), "admin");
    await db.delete(events).where(eq(events.id, created.id));
  });

  test("may not name anyone else Admin", async () => {
    const manager = await scope.createUser("manager2", { ...PERSONAS.nobody, events: "manager" });
    const refused = await createEvent(manager.id, input([{ email: staffer, level: "admin" }]), { email: manager.email });
    assert.deepEqual(refused, { ok: false, error: "admin_only" });
  });
});

describe("removing an event", () => {
  test("takes its mentions with it", async () => {
    await db.delete(events).where(eq(events.id, eventId));
    assert.deepEqual(await db.select().from(mentions).where(eq(mentions.eventId, eventId)), []);
  });
});
