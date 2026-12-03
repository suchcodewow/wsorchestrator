/**
 * What is to be done before each day of each of a bootcamp's tracks starts,
 * the SE tracks included, and on Prep Day, before the bootcamp does (day 0
 * of Bootcamp, `CHECKLIST_PREP_DAY`). Each day is in two halves, Day and
 * Evening. A Day item of a class-day can be given a time it is due, which
 * marks it on the schedule until it is ticked.
 * A track-day's list, both halves together, holds at most
 * `CHECKLIST_LIMITS.itemsPerDay`, so it is read whole; what one person owns
 * across every bootcamp is read a page at a time.
 *
 * Any Training administrator adds, edits, moves, ticks and removes items. An item's owner,
 * an administrator or on the schedule's Additional Staff, can tick their own as well,
 * from their inbox, whatever other access they hold.
 *
 * An event's tracks have checklists too, in the same table, with no Prep Day;
 * Edit on the event manages them, and anyone on its staff can own an item.
 * Every function takes the schedule as a `ScheduleRef`, or a bare id for a
 * bootcamp.
 */

import "server-only";

import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  CHECKLIST_LIMITS,
  CHECKLIST_PERIODS,
  CHECKLIST_TRACKS,
  SCHEDULE_LIMITS,
  CHECKLIST_PREP_DAY,
  EVENT_LIMITS,
  bootcamps,
  eventTracks,
  events,
  mentions,
  scheduleChecklistItems,
  users,
  type ChecklistPeriod,
  type ChecklistTrack,
} from "@/db/schema";
import { noteAudit } from "@/lib/audit-context";
import type { ChecklistStatus, MyChecklistSort } from "@/lib/list-specs";
import { pickMentions, taggerOf } from "@/lib/mention-store";
import type { MentionPick } from "@/lib/mentions";
import { pageWindow, toPage, type ListQuery, type Page } from "@/lib/paging";
import { orderFor, searchAny } from "@/lib/paging-sql";
import { daysOn } from "@/lib/scheduler/schedule";
import { openOwner, refOf, type OpenSchedule, type ScheduleRef } from "@/lib/scheduler/schedules";
import { CHECKLIST_PERIOD_LABELS, checklistDayLabel } from "@/lib/scheduler/timeline";

/** A bootcamp or an event, or a bootcamp's bare id. */
type Ref = ScheduleRef | string;

/** The items of schedule `ref`, as a condition. */
const ownedBy = (ref: ScheduleRef) => (ref.kind === "bootcamp" ? eq(t.bootcampId, ref.id) : eq(t.eventId, ref.id));

/** Which schedule an item is written to: a bootcamp's, or an event's track. */
const ownerColumns = (ref: ScheduleRef, track: string) =>
  ref.kind === "bootcamp" ? { bootcampId: ref.id } : { eventId: ref.id, eventTrackId: track };

/** Holds the schedule's row until commit, so two adds at once cannot both take a day's last place. */
async function lockSchedule(tx: Pick<typeof db, "select">, ref: ScheduleRef) {
  if (ref.kind === "bootcamp") await tx.select({ id: bootcamps.id }).from(bootcamps).where(eq(bootcamps.id, ref.id)).for("update");
  else await tx.select({ id: events.id }).from(events).where(eq(events.id, ref.id)).for("update");
}

/** Whether a track-day of the schedule can hold items: one its track runs, or a bootcamp's Prep Day. */
function dayExists(open: OpenSchedule, track: string, day: number): boolean {
  if (day === CHECKLIST_PREP_DAY.day) return open.ref.kind === "bootcamp" && track === CHECKLIST_PREP_DAY.track;
  return day >= 1 && day <= daysOn(open.owner, track);
}

/** "Bootcamp, Day 2 · Evening", or an event track's "Partners, Day 2 · Evening". */
function dayLabel(open: Pick<OpenSchedule, "ref" | "trackLabel">, track: string, day: number, period?: ChecklistPeriod): string {
  if (open.ref.kind === "bootcamp") return checklistDayLabel(track as ChecklistTrack, day, period);
  const label = `${open.trackLabel(track)}, Day ${day}`;
  return period ? `${label} · ${CHECKLIST_PERIOD_LABELS[period]}` : label;
}

export type ChecklistItemRow = {
  id: string;
  track: ChecklistTrack;
  day: number;
  period: ChecklistPeriod;
  /** Its place in its half-day, first at 0. */
  position: number;
  name: string;
  /** When it is due, in minutes after midnight; null for no time. */
  alarm: number | null;
  /** Null when nobody owns it. */
  ownerEmail: string | null;
  ownerName: string;
  done: boolean;
  doneAt: Date | null;
  doneByName: string;
  createdBy: string | null;
  createdByName: string;
  createdByEmail: string;
  createdAt: Date;
  /** Whom its name tags with "@". */
  mentions: MentionPick[];
};

/** One half of one track-day's items, done and to do. */
export type ChecklistDayCount = { track: ChecklistTrack; day: number; period: ChecklistPeriod; total: number; done: number };

const t = scheduleChecklistItems;

const COLUMNS = {
  id: t.id,
  track: t.track,
  day: t.day,
  period: t.period,
  position: t.position,
  name: t.name,
  alarm: t.alarm,
  ownerEmail: t.ownerEmail,
  ownerName: t.ownerName,
  done: sql<boolean>`${t.doneAt} is not null`,
  doneAt: t.doneAt,
  doneByName: t.doneByName,
  createdBy: t.createdBy,
  createdByName: t.createdByName,
  createdByEmail: t.createdByEmail,
  createdAt: t.createdAt,
  mentions: sql<MentionPick[]>`coalesce((
    select json_agg(json_build_object('email', m.email, 'fullName', m.full_name) order by m.full_name, m.email)
    from ${mentions} m where m.checklist_item_id = ${t}.id
  ), '[]'::json)`,
};

export const checklistTrackSchema = z.enum(CHECKLIST_TRACKS);
/** An event's track, by id. */
export const eventChecklistTrackSchema = z.string().uuid();
/** 1-based; 0 is Bootcamp's Prep Day. */
export const checklistDaySchema = z.coerce.number().int().min(0).max(30);
export const checklistPeriodSchema = z.enum(CHECKLIST_PERIODS);

/** How many items each half of each track-day has, and how many are done; halves with none are absent. */
export async function checklistCounts(schedule: Ref): Promise<ChecklistDayCount[]> {
  // At most every track of thirty days, in two halves, all of them needed to label the board.
  return db
    .select({
      track: t.track,
      day: t.day,
      period: t.period,
      total: sql<number>`count(*)::int`,
      done: sql<number>`(count(*) filter (where ${t.doneAt} is not null))::int`,
    })
    .from(t)
    .where(ownedBy(refOf(schedule)))
    .groupBy(t.track, t.day, t.period)
    .orderBy(t.track, t.day, t.period);
}

/** An item the schedule marks at its time: a Day item of a class-day, with a time, still to do. */
export type ChecklistMark = Pick<ChecklistItemRow, "id" | "track" | "day" | "name" | "ownerEmail" | "ownerName" | "mentions"> & {
  alarm: number;
};

/**
 * Every item the schedule marks, by day and time; `checklistMarked` is the
 * same rule, for the board's own copy. A day's Day half is within its limit of
 * `itemsPerDay`, so four tracks of thirty days bound it; the cap is that.
 */
export async function checklistMarks(schedule: Ref): Promise<ChecklistMark[]> {
  const rows = await db
    .select({
      id: t.id,
      track: t.track,
      day: t.day,
      alarm: t.alarm,
      name: t.name,
      ownerEmail: t.ownerEmail,
      ownerName: t.ownerName,
      mentions: COLUMNS.mentions,
    })
    .from(t)
    .where(and(ownedBy(refOf(schedule)), eq(t.period, "am"), sql`${t.day} > 0`, isNotNull(t.alarm), isNull(t.doneAt)))
    .orderBy(t.track, t.day, t.alarm, t.position, t.id)
    .limit(Math.max(CHECKLIST_TRACKS.length, EVENT_LIMITS.tracks) * 30 * CHECKLIST_LIMITS.itemsPerDay);
  return rows as ChecklistMark[];
}

/** One track-day's items, both halves, each half in its order on the board. */
export async function listDayItems(schedule: Ref, track: string, day: number): Promise<ChecklistItemRow[]> {
  return db
    .select(COLUMNS)
    .from(t)
    .where(and(ownedBy(refOf(schedule)), eq(t.track, track as ChecklistTrack), eq(t.day, day)))
    .orderBy(t.period, t.position, t.createdAt, t.id)
    .limit(CHECKLIST_LIMITS.itemsPerDay);
}

/** Where a new item goes in a half-day: after the last one there. */
export function nextPosition(schedule: Ref, track: string, day: number, period: ChecklistPeriod) {
  const ref = refOf(schedule);
  const owner = ref.kind === "bootcamp" ? sql`${t.bootcampId} = ${ref.id}` : sql`${t.eventId} = ${ref.id}`;
  return sql<number>`(select coalesce(max(${t.position}) + 1, 0) from ${t}
    where ${owner} and ${t.track} = ${track} and ${t.day} = ${day} and ${t.period} = ${period})`;
}

export const checklistItemSchema = z.object({
  name: z.string().trim().min(1).max(CHECKLIST_LIMITS.name),
  /** Which half of the day; Day (`am`) when left out. */
  period: checklistPeriodSchema.optional(),
  /** When it is due, in minutes after midnight; null or absent for no time. */
  alarm: z
    .number()
    .int()
    .min(0)
    .max(24 * 60 - 1)
    .nullish(),
  /** An administrator, or someone on the schedule's Additional Staff; blank or absent for nobody. */
  ownerEmail: z.string().trim().toLowerCase().max(320).nullish(),
  /** The emails of the people its name tags. */
  mentions: z.array(z.string().trim().toLowerCase().max(320)).max(SCHEDULE_LIMITS.mentions).optional(),
});

export type ChecklistError = "not_found" | "no_day" | "full" | "not_instructor" | "not_owner";

export const CHECKLIST_STATUS_FOR: Record<ChecklistError, number> = {
  not_found: 404,
  no_day: 400,
  full: 409,
  not_instructor: 400,
  not_owner: 403,
};

type Result<T> = { ok: true; value: T } | { ok: false; error: ChecklistError; email?: string };

/** Adds an item to one half of one track-day, recording who wrote it and whom it tags. */
export async function addChecklistItem(
  actorId: string,
  schedule: Ref,
  track: string,
  day: number,
  input: z.infer<typeof checklistItemSchema>,
): Promise<Result<ChecklistItemRow>> {
  const ref = refOf(schedule);
  const open = await openOwner(ref);
  if (!open) return { ok: false, error: "not_found" };
  const period = input.period ?? "am";
  noteAudit({ target: ref.id, targetLabel: `${dayLabel(open, track, day, period)}: ${input.name.slice(0, 80)}` });
  if (!dayExists(open, track, day)) return { ok: false, error: "no_day" };

  const pool = input.ownerEmail || input.mentions?.length ? await open.pool() : [];
  let owner: { email: string; fullName: string } | null = null;
  if (input.ownerEmail) {
    owner = pool.find((i) => i.email === input.ownerEmail) ?? null;
    if (!owner) return { ok: false, error: "not_instructor", email: input.ownerEmail };
  }
  const picked = pickMentions(pool, input.mentions);
  if (!picked.ok) return { ok: false, error: "not_instructor", email: picked.email };

  const tagger = await taggerOf(actorId);
  return db.transaction(async (tx) => {
    // Held until commit, so two adds at once cannot both take the last place.
    await lockSchedule(tx, ref);
    const [count] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(t)
      .where(and(ownedBy(ref), eq(t.track, track as ChecklistTrack), eq(t.day, day)));
    if ((count?.n ?? 0) >= CHECKLIST_LIMITS.itemsPerDay) return { ok: false, error: "full" } as const;

    const [row] = await tx
      .insert(t)
      .values({
        ...ownerColumns(ref, track),
        track: track as ChecklistTrack,
        day,
        period,
        position: nextPosition(ref, track, day, period),
        name: input.name,
        alarm: input.alarm ?? null,
        ownerEmail: owner?.email ?? null,
        ownerName: owner?.fullName ?? "",
        createdBy: actorId,
        createdByName: tagger.taggedByName,
        createdByEmail: tagger.taggedByEmail,
      })
      .returning({ id: t.id, createdAt: t.createdAt });
    if (picked.tagged.length > 0) {
      await tx.insert(mentions).values(
        picked.tagged.map((m) => ({
          checklistItemId: row!.id,
          ...(ref.kind === "bootcamp" ? { bootcampId: ref.id } : { eventId: ref.id }),
          email: m.email,
          fullName: m.fullName,
          ...tagger,
          createdAt: row!.createdAt,
        })),
      );
    }
    const [full] = await tx.select(COLUMNS).from(t).where(eq(t.id, row!.id));
    noteAudit({ target: row!.id });
    return { ok: true, value: full! } as const;
  });
}

/** A change to an item: a field left out stays as it is; `mentions` goes with `name`. */
export const checklistEditSchema = z.object({
  /** One of a bootcamp's four tracks, or an event's track id. */
  track: z.union([checklistTrackSchema, eventChecklistTrackSchema]).optional(),
  day: checklistDaySchema.optional(),
  period: checklistPeriodSchema.optional(),
  /** Its place in the half-day it ends up in, first at 0, counting the others there. */
  position: z.number().int().min(0).max(CHECKLIST_LIMITS.itemsPerDay).optional(),
  name: checklistItemSchema.shape.name.optional(),
  /** Null for no time. */
  alarm: checklistItemSchema.shape.alarm,
  /** Null or blank for nobody. */
  ownerEmail: checklistItemSchema.shape.ownerEmail,
  mentions: checklistItemSchema.shape.mentions,
});

/**
 * Changes an item's name, its owner, its time, or any of them. A new name brings the tags it
 * makes: anyone it no longer tags drops out of it, and anyone newly tagged
 * finds it in their inbox. Whether it is done is left alone.
 */
export async function editChecklistItem(
  actorId: string,
  schedule: Ref,
  itemId: string,
  input: z.infer<typeof checklistEditSchema>,
): Promise<Result<ChecklistItemRow>> {
  const ref = refOf(schedule);
  const [item] = await db
    .select({ name: t.name, track: t.track, day: t.day, period: t.period })
    .from(t)
    .where(and(eq(t.id, itemId), ownedBy(ref)));
  const open = item ? await openOwner(ref) : null;
  if (!item || !open) return { ok: false, error: "not_found" };
  noteAudit({
    target: itemId,
    targetLabel: `${dayLabel(open, item.track, item.day, item.period)}: ${(input.name ?? item.name).slice(0, 80)}`,
  });

  const pool = input.ownerEmail || input.mentions?.length ? await open.pool() : [];
  let owner: { email: string; fullName: string } | null | undefined;
  if (input.ownerEmail !== undefined) {
    owner = input.ownerEmail ? (pool.find((i) => i.email === input.ownerEmail) ?? null) : null;
    if (input.ownerEmail && !owner) return { ok: false, error: "not_instructor", email: input.ownerEmail };
  }
  const picked = pickMentions(pool, input.mentions);
  if (!picked.ok) return { ok: false, error: "not_instructor", email: picked.email };

  const tagger = input.name !== undefined ? await taggerOf(actorId) : null;
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(t)
      .set({
        ...(input.name !== undefined && { name: input.name }),
        ...(input.alarm !== undefined && { alarm: input.alarm }),
        ...(owner !== undefined && { ownerEmail: owner?.email ?? null, ownerName: owner?.fullName ?? "" }),
      })
      .where(eq(t.id, itemId))
      .returning({ id: t.id });
    if (!row) return { ok: false, error: "not_found" } as const;

    if (tagger) {
      // Tags it still makes keep when they were first made.
      const have = await tx.select({ id: mentions.id, email: mentions.email }).from(mentions).where(eq(mentions.checklistItemId, itemId));
      const want = new Set(picked.tagged.map((m) => m.email));
      const gone = have.filter((m) => !want.has(m.email)).map((m) => m.id);
      if (gone.length > 0) await tx.delete(mentions).where(inArray(mentions.id, gone));
      const added = picked.tagged.filter((m) => !have.some((h) => h.email === m.email));
      if (added.length > 0) {
        await tx.insert(mentions).values(
          added.map((m) => ({
            checklistItemId: itemId,
            ...(ref.kind === "bootcamp" ? { bootcampId: ref.id } : { eventId: ref.id }),
            email: m.email,
            fullName: m.fullName,
            ...tagger,
          })),
        );
      }
    }
    const [full] = await tx.select(COLUMNS).from(t).where(eq(t.id, itemId));
    return { ok: true, value: full! } as const;
  });
}

/**
 * Moves an item to another half-day: the other half of its own day, or
 * either half of another day of any track the bootcamp runs. A field left
 * out stays as it is. It keeps who wrote it, whom it tags, and whether it is
 * done; a day it joins must have room for it.
 *
 * `position` puts it at that place among the half-day's other items, first at
 * 0, as a card dropped on the board does; past the end is the end. Without
 * one, an item that changes half goes last, and one that stays keeps its place.
 */
export async function moveChecklistItem(
  schedule: Ref,
  itemId: string,
  to: { track?: string; day?: number; period?: ChecklistPeriod; position?: number },
): Promise<Result<ChecklistItemRow>> {
  const ref = refOf(schedule);
  const [item] = await db
    .select({ name: t.name, track: t.track, day: t.day, period: t.period })
    .from(t)
    .where(and(eq(t.id, itemId), ownedBy(ref)));
  const open = item ? await openOwner(ref) : null;
  if (!item || !open) return { ok: false, error: "not_found" };
  const track = (to.track ?? item.track) as ChecklistTrack;
  const day = to.day ?? item.day;
  const period = to.period ?? item.period;
  const place = to.position === undefined ? "" : ` (place ${to.position + 1})`;
  noteAudit({
    target: itemId,
    targetLabel: `${dayLabel(open, item.track, item.day, item.period)} → ${dayLabel(open, track, day, period)}${place}: ${item.name.slice(0, 80)}`,
  });
  const otherDay = track !== item.track || day !== item.day;
  const otherHalf = otherDay || period !== item.period;
  if (otherDay && !dayExists(open, track, day)) return { ok: false, error: "no_day" };

  return db.transaction(async (tx) => {
    // Held until commit, as adding one holds it: a move and an add cannot both take a day's last place, nor two drops the same one.
    await lockSchedule(tx, ref);
    if (otherDay) {
      const [count] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(t)
        .where(and(ownedBy(ref), eq(t.track, track), eq(t.day, day)));
      if ((count?.n ?? 0) >= CHECKLIST_LIMITS.itemsPerDay) return { ok: false, error: "full" } as const;
    }
    const [moved] = await tx
      .update(t)
      .set({ track, day, period, ...(ref.kind === "event" && { eventTrackId: track }) })
      .where(and(eq(t.id, itemId), ownedBy(ref)))
      .returning({ id: t.id });
    if (!moved) return { ok: false, error: "not_found" } as const;

    if (to.position !== undefined || otherHalf) {
      const others = await tx
        .select({ id: t.id })
        .from(t)
        .where(and(ownedBy(ref), eq(t.track, track), eq(t.day, day), eq(t.period, period), sql`${t.id} <> ${itemId}`))
        .orderBy(t.position, t.createdAt, t.id)
        .limit(CHECKLIST_LIMITS.itemsPerDay);
      const order = others.map((o) => o.id);
      order.splice(Math.min(to.position ?? order.length, order.length), 0, itemId);
      // The whole half renumbered 0 upwards, in one statement.
      await tx.execute(sql`update ${t} set position = v.place
        from (values ${sql.join(
          order.map((id, place) => sql`(${id}::uuid, ${place}::int)`),
          sql`, `,
        )}) as v(id, place)
        where ${t.id} = v.id`);
    }
    const [row] = await tx.select(COLUMNS).from(t).where(eq(t.id, itemId));
    return { ok: true, value: row! } as const;
  });
}

/** Who is ticking an item: any Training administrator, or the person who owns it. */
export type Ticker = { id: string; email: string | null; canManage: boolean };

/** Ticks an item done, or puts it back to do. */
export async function setChecklistItemDone(actor: Ticker, schedule: Ref, itemId: string, done: boolean): Promise<Result<ChecklistItemRow>> {
  const ref = refOf(schedule);
  const [item] = await db
    .select({ name: t.name, ownerEmail: t.ownerEmail, track: t.track, day: t.day, period: t.period, trackName: eventTracks.name })
    .from(t)
    .leftJoin(eventTracks, eq(eventTracks.id, t.eventTrackId))
    .where(and(eq(t.id, itemId), ownedBy(ref)));
  if (!item) return { ok: false, error: "not_found" };
  const named = { ref, trackLabel: () => item.trackName ?? "Track" };
  noteAudit({ target: itemId, targetLabel: `${dayLabel(named, item.track, item.day, item.period)}: ${item.name.slice(0, 80)}` });
  const owns = Boolean(actor.email && item.ownerEmail === actor.email.toLowerCase());
  if (!actor.canManage && !owns) return { ok: false, error: "not_owner" };

  const [who] = done ? await db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, actor.id)) : [];
  const [row] = await db
    .update(t)
    .set(
      done
        ? { doneAt: sql`coalesce(${t.doneAt}, now())`, doneBy: actor.id, doneByName: who?.name || who?.email || "" }
        : { doneAt: null, doneBy: null, doneByName: "" },
    )
    .where(eq(t.id, itemId))
    .returning(COLUMNS);
  return row ? { ok: true, value: row } : { ok: false, error: "not_found" };
}

export async function deleteChecklistItem(schedule: Ref, itemId: string): Promise<Result<null>> {
  const ref = refOf(schedule);
  const open = await openOwner(ref);
  if (!open) return { ok: false, error: "not_found" };
  const [row] = await db
    .delete(t)
    .where(and(eq(t.id, itemId), ownedBy(ref)))
    .returning({ name: t.name, track: t.track, day: t.day, period: t.period });
  if (!row) return { ok: false, error: "not_found" };
  noteAudit({ target: itemId, targetLabel: `${dayLabel(open, row.track, row.day, row.period)}: ${row.name.slice(0, 80)}` });
  return { ok: true, value: null };
}

// ─── What one person owns ──────────────────────────────────────────────────

export type MyChecklistRow = ChecklistItemRow & {
  /** Exactly one of these is set: the bootcamp it is on, or the event. */
  bootcampId: string | null;
  bootcampStartDate: string | null;
  eventId: string | null;
  eventName: string | null;
  /** The event track's name; null on a bootcamp's. */
  trackName: string | null;
  /** The day it is for. */
  date: string;
};

/**
 * The date an item is for: day `day` of its bootcamp class, which starts on
 * its own day of the bootcamp (day 0, Prep Day, the day before Bootcamp's),
 * or of its event track.
 */
const dayOf = sql`coalesce(
  ${bootcamps.startDate}
    + (case when ${t.track} in ('int', 'int_se') then ${bootcamps.intStartDay} else ${bootcamps.btcStartDay} end - 1)
    + (${t.day} - 1),
  ${events.startDate} + (${eventTracks.startDay} - 1) + (${t.day} - 1))`;
const dayDateSql = sql<string>`to_char(${dayOf}, 'YYYY-MM-DD')`;

const MY_SORT_COLUMNS = {
  date: dayOf,
  name: sql`lower(${t.name})`,
  createdBy: sql`lower(coalesce(nullif(${t.createdByName}, ''), ${t.createdByEmail}))`,
} as const;

/** One page of the items `email` owns, across every bootcamp and event; the search matches the name or who wrote it. */
export async function listMyChecklist(
  email: string | null,
  status: ChecklistStatus,
  query: ListQuery<MyChecklistSort>,
): Promise<Page<MyChecklistRow>> {
  if (!email) return { rows: [], page: query.page, hasMore: false };
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select({
      ...COLUMNS,
      bootcampId: t.bootcampId,
      bootcampStartDate: bootcamps.startDate,
      eventId: t.eventId,
      eventName: events.name,
      trackName: eventTracks.name,
      date: dayDateSql,
    })
    .from(t)
    .leftJoin(bootcamps, eq(bootcamps.id, t.bootcampId))
    .leftJoin(events, eq(events.id, t.eventId))
    .leftJoin(eventTracks, eq(eventTracks.id, t.eventTrackId))
    .where(
      and(
        eq(t.ownerEmail, email.toLowerCase()),
        status === "open" ? isNull(t.doneAt) : status === "done" ? isNotNull(t.doneAt) : undefined,
        searchAny(query.q, [t.name, t.createdByName, t.createdByEmail]),
      ),
    )
    .orderBy(...orderFor(MY_SORT_COLUMNS[query.sort], query.dir, t.createdAt, t.id))
    .limit(limit)
    .offset(offset);
  return toPage(rows, query.page);
}

/** How many items `email` owns that are still to do, for the inbox's heading. */
export async function myOpenChecklistCount(email: string | null): Promise<number> {
  if (!email) return 0;
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(t)
    .where(and(eq(t.ownerEmail, email.toLowerCase()), isNull(t.doneAt)));
  return row?.n ?? 0;
}
