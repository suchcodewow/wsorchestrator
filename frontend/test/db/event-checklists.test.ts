/**
 * An event's checklists, against a real database: the same as a bootcamp's,
 * on the event's own tracks by id. Each track-day has a Day and an Evening
 * half; an item's owner and anyone it tags is on the event's staff, and the
 * owner finds it in their inbox and ticks it there. An event has no Prep Day.
 *
 * Here an event has two tracks, Main from Jun 7 and Partners from Jun 9, and
 * a View member of its staff who owns an item.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

import { db } from "@/db";
import { additionalStaff, mentions, scheduleChecklistItems } from "@/db/schema";
import { createEvent, eventInputSchema, eventTracksOf } from "@/lib/events/events";
import {
  addChecklistItem,
  checklistCounts,
  deleteChecklistItem,
  listDayItems,
  listMyChecklist,
  moveChecklistItem,
  setChecklistItemDone,
} from "@/lib/scheduler/checklist";
import { MY_CHECKLIST_LIST, MY_MENTION_LIST } from "@/lib/list-specs";
import { listMyMentions } from "@/lib/mention-store";
import { parseListQuery } from "@/lib/paging";
import { PERSONAS } from "../support/access";
import { testScope, type TestUser } from "../support/seed";

const scope = testScope("evcheck");

let admin: TestUser;
let staff: TestUser;
let eventId: string;
let main: string;
let partners: string;
const ref = () => ({ kind: "event", id: eventId }) as const;

before(async () => {
  await scope.setUp();
  admin = await scope.createUser("admin", PERSONAS.eventsAdmin);
  staff = await scope.createUser("staff", PERSONAS.nobody);
  const created = await createEvent(
    admin.id,
    eventInputSchema.parse({
      name: "evcheck Summit",
      tracks: [
        { name: "Main", startDate: "2027-06-07", endDate: "2027-06-08" },
        { name: "Partners", startDate: "2027-06-09", endDate: "2027-06-09" },
      ],
    }),
  );
  assert.ok(created.ok, JSON.stringify(created));
  eventId = created.id;
  const tracks = await eventTracksOf(eventId);
  main = tracks.find((t) => t.name === "Main")!.id;
  partners = tracks.find((t) => t.name === "Partners")!.id;
  await db.insert(additionalStaff).values({ eventId, email: staff.email.toLowerCase(), level: "view" });
});
after(() => scope.tearDown());

describe("an event's checklist", () => {
  let itemId: string;

  test("holds items on each half of a track's day, owned and tagged by its staff", async () => {
    const added = await addChecklistItem(admin.id, ref(), main, 1, {
      name: "Print badges @staff",
      period: "pm",
      ownerEmail: staff.email,
      mentions: [staff.email],
    });
    assert.ok(added.ok, JSON.stringify(added));
    itemId = added.value.id;
    assert.deepEqual(
      [added.value.track, added.value.day, added.value.period, added.value.ownerEmail],
      [main, 1, "pm", staff.email.toLowerCase()],
    );
    const [row] = await db.select().from(scheduleChecklistItems).where(eq(scheduleChecklistItems.id, itemId));
    assert.deepEqual([row!.bootcampId, row!.eventId, row!.eventTrackId], [null, eventId, main]);
    const [tag] = await db.select().from(mentions).where(eq(mentions.checklistItemId, itemId));
    assert.deepEqual([tag!.eventId, tag!.bootcampId], [eventId, null]);
    assert.deepEqual(
      (await checklistCounts(ref())).map(({ track, day, period, total }) => [track, day, period, total]),
      [[main, 1, "pm", 1]],
    );
  });

  test("refuses a day the track does not run, Prep Day, and an owner off its staff", async () => {
    assert.deepEqual(await addChecklistItem(admin.id, ref(), partners, 2, { name: "Too late" }), { ok: false, error: "no_day" });
    assert.deepEqual(await addChecklistItem(admin.id, ref(), main, 0, { name: "Prep" }), { ok: false, error: "no_day" });
    const stranger = await scope.createEmployee("stranger");
    assert.deepEqual(await addChecklistItem(admin.id, ref(), main, 1, { name: "Theirs", ownerEmail: stranger }), {
      ok: false,
      error: "not_instructor",
      email: stranger,
    });
  });

  test("its owner finds it in their inbox, on its track's date, and finds the tag", async () => {
    const mine = await listMyChecklist(staff.email, "open", parseListQuery({}, MY_CHECKLIST_LIST));
    const row = mine.rows.find((r) => r.id === itemId)!;
    assert.deepEqual(
      [row.eventId, row.eventName, row.trackName, row.bootcampId, row.date],
      [eventId, "evcheck Summit", "Main", null, "2027-06-07"],
    );
    const tags = await listMyMentions({ email: staff.email, access: staff.access }, parseListQuery({}, MY_MENTION_LIST));
    const tag = tags.rows.find((m) => m.kind === "checklist" && m.eventId === eventId);
    assert.ok(tag, "the tag is in their inbox");
    assert.equal(tag.eventTrackName, "Main");
  });

  test("moves to another track, taking the track with it, and is ticked by its owner", async () => {
    const moved = await moveChecklistItem(ref(), itemId, { track: partners, day: 1, period: "am" });
    assert.ok(moved.ok, JSON.stringify(moved));
    const [row] = await db
      .select({ eventTrackId: scheduleChecklistItems.eventTrackId })
      .from(scheduleChecklistItems)
      .where(eq(scheduleChecklistItems.id, itemId));
    assert.equal(row!.eventTrackId, partners);
    assert.deepEqual(
      (await listDayItems(ref(), partners, 1)).map((i) => i.id),
      [itemId],
    );
    const ticked = await setChecklistItemDone({ id: staff.id, email: staff.email, canManage: false }, ref(), itemId, true);
    assert.ok(ticked.ok && ticked.value.done);
  });

  test("is the event's alone: a bootcamp's id does not reach it, and removing it removes it", async () => {
    assert.deepEqual(await deleteChecklistItem({ kind: "bootcamp", id: eventId }, itemId), { ok: false, error: "not_found" });
    assert.deepEqual(await deleteChecklistItem(ref(), itemId), { ok: true, value: null });
    assert.deepEqual(await listDayItems(ref(), partners, 1), []);
  });
});
