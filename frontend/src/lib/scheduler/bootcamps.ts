/**
 * The bootcamps the Scheduler plans: listed, created, changed and removed.
 * At most one is active — a partial unique index holds that, and a write
 * that would break it is refused with the bootcamp already active, unless it
 * names that one in `completeActive`, which marks it complete first. Every
 * write retracks the org, since it can change which bootcamp is next and so
 * who is deferred from it. Completing the active bootcamp also hands everyone
 * pinned to Deferred back to the rules: they sat that one out.
 */

import "server-only";

import { and, asc, eq, gte, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  BOOTCAMP_LIMITS,
  BOOTCAMP_STATUSES,
  additionalStaff,
  bootcamps,
  evalsSubmissions,
  evalsTranscripts,
  facilities,
  scheduleSessionStaff,
  scheduleSessions,
  users,
  type BootcampStatus,
} from "@/db/schema";
import { noteAudit } from "@/lib/audit-context";
import { isIsoDay } from "@/lib/evals/history-values";
import { retrackOrg, unpinDeferred } from "@/lib/evals/tracks";
import type { BootcampSort } from "@/lib/list-specs";
import { pageWindow, toPage, type ListQuery, type Page } from "@/lib/paging";
import { orderFor, searchAny } from "@/lib/paging-sql";
import { staffPicks, resolveStaff, setStaff, staffEntrySchema, type StaffPick } from "@/lib/scheduler/additional-staff";
import { isForeignKeyViolation, isUniqueViolation } from "@/lib/scheduler/pg-errors";
import { normalClasses } from "@/lib/scheduler/bootcamp-classes";

export type BootcampRow = {
  id: string;
  /** Its first day: the earlier of its classes' first days. */
  startDate: string;
  /** Null when it holds no Bootcamp class, so runs its intermediate alone. */
  btcDays: number | null;
  /** Null when it holds no intermediate class. */
  intDays: number | null;
  /** The day of the bootcamp each class's day 1 falls on; 1 unless one class starts later than the other. */
  btcStartDay: number;
  intStartDay: number;
  status: BootcampStatus;
  /** Where it is held, or null before one is picked. */
  facilityId: string | null;
  facilityName: string | null;
  createdBy: string | null;
  createdAt: Date;
};

/** One bootcamp with its Additional Staff, as its dialog edits it. */
export type BootcampDetail = BootcampRow & { staff: StaffPick[] };

/** The active bootcamp, as the Cohort tab shows it. */
export type ActiveBootcamp = Pick<BootcampRow, "id" | "startDate" | "btcDays" | "intDays" | "btcStartDay" | "intStartDay">;

const createdBy = sql<string | null>`coalesce(nullif(${users.name}, ''), ${users.email})`;

const SORT_COLUMNS = {
  startDate: bootcamps.startDate,
  status: bootcamps.status,
  createdBy: sql`lower(${createdBy})`,
} as const;

/**
 * One page of bootcamps, latest first by default. The search matches the status, the facility or who created it.
 * `includeComplete` false leaves out those that have run.
 */
/**
 * One page of the bootcamps; `staffOf` narrows it to those whose Additional
 * Staff names that email, all someone without a Training role may see.
 */
export async function listBootcamps(
  query: ListQuery<BootcampSort>,
  includeComplete = true,
  staffOf: string | null = null,
): Promise<Page<BootcampRow>> {
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select({
      id: bootcamps.id,
      startDate: bootcamps.startDate,
      btcDays: bootcamps.btcDays,
      intDays: bootcamps.intDays,
      btcStartDay: bootcamps.btcStartDay,
      intStartDay: bootcamps.intStartDay,
      status: bootcamps.status,
      facilityId: bootcamps.facilityId,
      facilityName: facilities.name,
      createdBy,
      createdAt: bootcamps.createdAt,
    })
    .from(bootcamps)
    .leftJoin(users, eq(users.id, bootcamps.createdBy))
    .leftJoin(facilities, eq(facilities.id, bootcamps.facilityId))
    .where(
      and(
        searchAny(query.q, [bootcamps.status, users.name, users.email, facilities.name]),
        includeComplete ? undefined : ne(bootcamps.status, "complete"),
        staffOf === null
          ? undefined
          : sql`exists (select 1 from ${additionalStaff} j where j.bootcamp_id = ${bootcamps.id} and j.email = ${staffOf.toLowerCase()})`,
      ),
    )
    .orderBy(...orderFor(SORT_COLUMNS[query.sort], query.dir, sql`${bootcamps.startDate} desc`, bootcamps.id))
    .limit(limit)
    .offset(offset);
  return toPage(rows, query.page);
}

export async function activeBootcamp(): Promise<ActiveBootcamp | null> {
  const [row] = await db
    .select({
      id: bootcamps.id,
      startDate: bootcamps.startDate,
      btcDays: bootcamps.btcDays,
      intDays: bootcamps.intDays,
      btcStartDay: bootcamps.btcStartDay,
      intStartDay: bootcamps.intStartDay,
    })
    .from(bootcamps)
    .where(eq(bootcamps.status, "active"));
  return row ?? null;
}

/** The most upcoming bootcamps the Welcome page lists. */
const UPCOMING_LIMIT = 12;

/** A bootcamp not yet over, as the Welcome page lists it. */
export type UpcomingBootcamp = Pick<BootcampRow, "id" | "startDate" | "btcDays" | "intDays"> & {
  /** Its last day, YYYY-MM-DD: the later-ending class's. */
  endDate: string;
};

/** A bootcamp's last day as SQL: where the later-ending of its classes ends. */
export const bootcampEndDateSql = sql<string>`(${bootcamps.startDate} + greatest(
  coalesce(${bootcamps.btcStartDay} + ${bootcamps.btcDays} - 1, 0),
  coalesce(${bootcamps.intStartDay} + ${bootcamps.intDays} - 1, 0),
  1) - 1)`;

/** The bootcamps that are not complete and whose last day is today or later, soonest first: at most `limit`. */
export async function upcomingBootcamps(limit = UPCOMING_LIMIT): Promise<UpcomingBootcamp[]> {
  const endDate = bootcampEndDateSql;
  return db
    .select({
      id: bootcamps.id,
      startDate: bootcamps.startDate,
      btcDays: bootcamps.btcDays,
      intDays: bootcamps.intDays,
      endDate: sql<string>`to_char(${endDate}, 'YYYY-MM-DD')`,
    })
    .from(bootcamps)
    .where(and(ne(bootcamps.status, "complete"), sql`${endDate} >= current_date`))
    .orderBy(asc(bootcamps.startDate))
    .limit(limit);
}

/** One bootcamp and its Additional Staff, or null. */
export async function getBootcamp(id: string): Promise<BootcampDetail | null> {
  const [row] = await db
    .select({
      id: bootcamps.id,
      startDate: bootcamps.startDate,
      btcDays: bootcamps.btcDays,
      intDays: bootcamps.intDays,
      btcStartDay: bootcamps.btcStartDay,
      intStartDay: bootcamps.intStartDay,
      status: bootcamps.status,
      facilityId: bootcamps.facilityId,
      facilityName: facilities.name,
      createdBy,
      createdAt: bootcamps.createdAt,
    })
    .from(bootcamps)
    .leftJoin(users, eq(users.id, bootcamps.createdBy))
    .leftJoin(facilities, eq(facilities.id, bootcamps.facilityId))
    .where(eq(bootcamps.id, id));
  return row ? { ...row, staff: await staffPicks(id) } : null;
}

/** Whether a bootcamp with this id exists. */
export async function bootcampExists(id: string): Promise<boolean> {
  const [row] = await db.select({ id: bootcamps.id }).from(bootcamps).where(eq(bootcamps.id, id));
  return Boolean(row);
}

const days = z.number().int().min(BOOTCAMP_LIMITS.minDays).max(BOOTCAMP_LIMITS.maxDays);
const startDay = z.number().int().min(1).max(BOOTCAMP_LIMITS.startDay);

const bootcampFields = z.object({
  /** Its first day; each class's starts `btcStartDay` or `intStartDay` days in, counting this as 1. */
  startDate: z.string().refine(isIsoDay, "not a YYYY-MM-DD day"),
  /** Null for a bootcamp with no Bootcamp class, which runs its intermediate alone. */
  btcDays: days.nullable(),
  /** Null for a bootcamp with no intermediate class. */
  intDays: days.nullable(),
  /** The bootcamp's day each class starts on; 1 when left out. */
  btcStartDay: startDay.optional(),
  intStartDay: startDay.optional(),
  status: z.enum(BOOTCAMP_STATUSES),
  /**
   * Where it is held; null for nowhere yet. Changing it takes every room off
   * the bootcamp's sessions, since the old facility's rooms are not the new one's.
   */
  facilityId: z.string().uuid().nullable().optional(),
  /**
   * Its whole Additional Staff, each by email (keeping their level, or View
   * when new) or with their level; it replaces the set. Left out, the staff
   * stay as they are. Only a Training administrator may send it.
   */
  staff: z.array(staffEntrySchema).max(BOOTCAMP_LIMITS.staff).optional(),
  /**
   * With status active, the id of the bootcamp active now: it is marked
   * complete in the same write. Naming any other is refused as active_exists.
   */
  completeActive: z.string().uuid().optional(),
});

/** A body that still sends the Additional Staff as `judges`, as callers did before, sends them as `staff`. */
function staffNamedJudges(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || !("judges" in raw) || "staff" in raw) return raw;
  const { judges, ...rest } = raw as Record<string, unknown>;
  return { ...rest, staff: judges };
}

/** A bootcamp holds at least one class. */
export const bootcampInputSchema = z.preprocess(
  staffNamedJudges,
  bootcampFields.refine((b) => b.btcDays !== null || b.intDays !== null, {
    message: "a bootcamp holds a Bootcamp class, an Intermediate class, or both",
    path: ["btcDays"],
  }),
);

/** An edit changes only the fields it names; what it leaves must still hold a class, checked as it is saved. */
export const bootcampPatchSchema = z.preprocess(staffNamedJudges, bootcampFields.partial());

type BootcampInput = z.infer<typeof bootcampInputSchema>;
type BootcampPatch = z.infer<typeof bootcampPatchSchema>;

export type BootcampError = "invalid" | "not_employee" | "unknown_facility" | "not_found" | "active_exists" | "admin_only";

export const BOOTCAMP_STATUS_FOR: Record<BootcampError, number> = {
  invalid: 400,
  not_employee: 400,
  unknown_facility: 400,
  not_found: 404,
  active_exists: 409,
  admin_only: 403,
};

export type BootcampFailure = {
  ok: false;
  error: BootcampError;
  /** For `active_exists`: the bootcamp that is active already. */
  active?: ActiveBootcamp;
  /** For `not_employee`: the email on its Additional Staff the employee list does not have. */
  email?: string;
};

/** The Additional Staff `emails` name, or the refusal; undefined leaves them alone. */
async function staffFor(emails: z.infer<typeof staffEntrySchema>[] | undefined) {
  if (emails === undefined) return { ok: true as const, staff: undefined };
  return resolveStaff(emails);
}

/** Whether `facilityId` names a facility; null and undefined need none. */
async function facilityKnown(facilityId: string | null | undefined): Promise<boolean> {
  if (!facilityId) return true;
  const [row] = await db.select({ id: facilities.id }).from(facilities).where(eq(facilities.id, facilityId));
  return Boolean(row);
}

/** Takes every room off a bootcamp's sessions, for when it moves to another facility. */
async function clearRooms(tx: Pick<typeof db, "update" | "select">, bootcampId: string): Promise<void> {
  const ofBootcamp = tx.select({ id: scheduleSessions.id }).from(scheduleSessions).where(eq(scheduleSessions.bootcampId, bootcampId));
  await tx.update(scheduleSessions).set({ roomId: null }).where(eq(scheduleSessions.bootcampId, bootcampId));
  await tx.update(scheduleSessionStaff).set({ roomId: null }).where(inArray(scheduleSessionStaff.sessionId, ofBootcamp));
}

/** The refusal for making a second bootcamp active, naming the first. */
async function activeExists(): Promise<BootcampFailure> {
  return { ok: false, error: "active_exists", active: (await activeBootcamp()) ?? undefined };
}

/**
 * The refusal for making bootcamp `selfId` (null for a new one) active while
 * another is, unless `completeActive` names that other one.
 */
async function activeConflict(
  selfId: string | null,
  status: BootcampStatus | undefined,
  completeActive: string | undefined,
): Promise<BootcampFailure | null> {
  if (status !== "active") return null;
  const active = await activeBootcamp();
  if (!active || active.id === selfId || active.id === completeActive) return null;
  return { ok: false, error: "active_exists", active };
}

/**
 * Marks the bootcamp `id` complete if it is still the active one, and then
 * unpins everyone pinned to Deferred. Returns their emails, or null when `id`
 * was not active, so nothing was completed.
 */
async function completeIfActive(tx: Pick<typeof db, "update">, id: string): Promise<string[] | null> {
  const done = await tx
    .update(bootcamps)
    .set({ status: "complete", updatedAt: new Date() })
    .where(and(eq(bootcamps.id, id), eq(bootcamps.status, "active")))
    .returning({ id: bootcamps.id });
  return done.length > 0 ? unpinDeferred(tx) : null;
}

/** Names on the audit record who completing the active bootcamp handed back to the rules. */
function noteUnpinned(unpinned: string[] | null): void {
  if (unpinned) noteAudit({ detail: { unpinnedDeferred: unpinned } });
}

/** The scheduled bootcamp starting soonest, today or later: the one the active bootcamp hands over to. */
export async function nextScheduledBootcamp(): Promise<{ id: string; startDate: string } | null> {
  const [row] = await db
    .select({ id: bootcamps.id, startDate: bootcamps.startDate })
    .from(bootcamps)
    .where(and(eq(bootcamps.status, "scheduled"), gte(bootcamps.startDate, sql`current_date`)))
    .orderBy(asc(bootcamps.startDate), asc(bootcamps.createdAt))
    .limit(1);
  return row ?? null;
}

export type Handover = {
  /** False when `id` was no longer the active bootcamp, so nothing changed. */
  completed: boolean;
  /** The bootcamp made active in its place; null with none scheduled. */
  activated: { id: string; startDate: string } | null;
};

/**
 * Marks the active bootcamp `id` complete and makes the next scheduled one
 * (`nextScheduledBootcamp`) active, in one write; with none scheduled, it is
 * only completed. A release calls it once the bootcamp's last class is out.
 */
export async function handOverActive(id: string): Promise<Handover> {
  const next = await nextScheduledBootcamp();
  const { completed, activated, unpinned } = await db.transaction(async (tx) => {
    const unpinned = await completeIfActive(tx, id);
    if (unpinned === null) return { completed: false, activated: null, unpinned };
    const made = next
      ? await tx
          .update(bootcamps)
          .set({ status: "active", updatedAt: new Date() })
          .where(and(eq(bootcamps.id, next.id), eq(bootcamps.status, "scheduled")))
          .returning({ id: bootcamps.id })
      : [];
    return { completed: true, activated: made.length > 0 ? next : null, unpinned };
  });
  if (completed) {
    noteUnpinned(unpinned);
    await retrackOrg();
  }
  return { completed, activated };
}

export async function createBootcamp(actorId: string, input: BootcampInput): Promise<{ ok: true; id: string } | BootcampFailure> {
  const { staff: emails, completeActive, ...given } = input;
  const classes = normalClasses({ ...given, btcStartDay: given.btcStartDay ?? 1, intStartDay: given.intStartDay ?? 1 });
  if (!classes) return { ok: false, error: "invalid" };
  const fields = { ...given, ...classes };
  const staff = await staffFor(emails);
  if (!staff.ok) return staff;
  if (!(await facilityKnown(input.facilityId))) return { ok: false, error: "unknown_facility" };
  const conflict = await activeConflict(null, input.status, completeActive);
  if (conflict) return conflict;
  try {
    const { made: row, unpinned } = await db.transaction(async (tx) => {
      const unpinned = input.status === "active" && completeActive ? await completeIfActive(tx, completeActive) : null;
      const [made] = await tx
        .insert(bootcamps)
        .values({ ...fields, createdBy: actorId })
        .returning({ id: bootcamps.id });
      if (staff.staff) await setStaff(tx, actorId, made!.id, staff.staff);
      return { made, unpinned };
    });
    noteAudit({ target: row!.id, targetLabel: `Bootcamp starting ${fields.startDate}` });
    noteUnpinned(unpinned);
    await retrackOrg();
    return { ok: true, id: row!.id };
  } catch (err) {
    // Another bootcamp made active in between.
    if (isUniqueViolation(err)) return activeExists();
    // The facility removed in between.
    if (isForeignKeyViolation(err)) return { ok: false, error: "unknown_facility" };
    throw err;
  }
}

/**
 * Changes a bootcamp. `managesStaff` false is someone at Edit on its
 * Additional Staff: they change everything of it but who is on its staff.
 */
export async function updateBootcamp(
  actorId: string,
  id: string,
  patch: BootcampPatch,
  { managesStaff = true }: { managesStaff?: boolean } = {},
): Promise<{ ok: true } | BootcampFailure> {
  const [before] = await db.select().from(bootcamps).where(eq(bootcamps.id, id));
  if (!before) return { ok: false, error: "not_found" };
  if (patch.staff !== undefined && !managesStaff) return { ok: false, error: "admin_only" };
  noteAudit({ target: id, targetLabel: `Bootcamp starting ${patch.startDate ?? before.startDate}` });
  const { staff: emails, completeActive, ...given } = patch;
  const changesClasses = ["startDate", "btcDays", "intDays", "btcStartDay", "intStartDay"].some((k) => k in given);
  const classes = changesClasses
    ? normalClasses({
        startDate: given.startDate ?? before.startDate,
        btcDays: given.btcDays !== undefined ? given.btcDays : before.btcDays,
        intDays: given.intDays !== undefined ? given.intDays : before.intDays,
        btcStartDay: given.btcStartDay ?? before.btcStartDay,
        intStartDay: given.intStartDay ?? before.intStartDay,
      })
    : {};
  if (classes === null) return { ok: false, error: "invalid" };
  const fields = { ...given, ...classes };
  const conflict = await activeConflict(id, patch.status, completeActive);
  if (conflict) return conflict;
  const staff = await staffFor(emails);
  if (!staff.ok) return staff;
  if (!(await facilityKnown(patch.facilityId))) return { ok: false, error: "unknown_facility" };
  const moved = patch.facilityId !== undefined && patch.facilityId !== before.facilityId;
  try {
    const { rows: updated, unpinned } = await db.transaction(async (tx) => {
      let unpinned =
        patch.status === "active" && completeActive && completeActive !== id ? await completeIfActive(tx, completeActive) : null;
      // The status it had when the write began: an edit that completes the active bootcamp.
      const [was] = await tx.select({ status: bootcamps.status }).from(bootcamps).where(eq(bootcamps.id, id)).for("update");
      const rows = await tx
        .update(bootcamps)
        .set({ ...fields, updatedAt: new Date() })
        .where(eq(bootcamps.id, id))
        .returning({ id: bootcamps.id });
      if (rows.length > 0 && staff.staff) await setStaff(tx, actorId, id, staff.staff);
      if (rows.length > 0 && moved) await clearRooms(tx, id);
      if (rows.length > 0 && was?.status === "active" && patch.status === "complete") unpinned = await unpinDeferred(tx);
      return { rows, unpinned };
    });
    if (updated.length === 0) return { ok: false, error: "not_found" };
    noteUnpinned(unpinned);
    await retrackOrg();
    return { ok: true };
  } catch (err) {
    if (isUniqueViolation(err)) return activeExists();
    if (isForeignKeyViolation(err)) return { ok: false, error: "unknown_facility" };
    throw err;
  }
}

/**
 * Removes a bootcamp and its Additional Staff. One that attendees were scored or
 * recorded at is kept, with `has_scores`: removing it would take their
 * assessments and transcripts with it.
 */
export async function deleteBootcamp(id: string): Promise<{ ok: true } | { ok: false; error: "not_found" | "has_scores" }> {
  const [[scored], [recorded]] = await Promise.all([
    db.select({ id: evalsSubmissions.id }).from(evalsSubmissions).where(eq(evalsSubmissions.bootcampId, id)).limit(1),
    db.select({ id: evalsTranscripts.id }).from(evalsTranscripts).where(eq(evalsTranscripts.bootcampId, id)).limit(1),
  ]);
  if (scored || recorded) return { ok: false, error: "has_scores" };
  let deleted: { id: string; startDate: string }[];
  try {
    deleted = await db.delete(bootcamps).where(eq(bootcamps.id, id)).returning({ id: bootcamps.id, startDate: bootcamps.startDate });
  } catch (err) {
    // Scored or recorded in between: the foreign key refuses it.
    if (isForeignKeyViolation(err)) return { ok: false, error: "has_scores" };
    throw err;
  }
  if (!deleted[0]) return { ok: false, error: "not_found" };
  noteAudit({ target: id, targetLabel: `Bootcamp starting ${deleted[0].startDate}` });
  await retrackOrg();
  return { ok: true };
}
