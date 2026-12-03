/**
 * One bootcamp's Additional Staff: anyone from the employee list, at View or
 * Edit, set in the Scheduler's bootcamp dialog by a Training administrator.
 * While the bootcamp is active they can score its attendees on the eVals
 * page; what each level may do is in `staff-access.ts`. They are kept in
 * `additional_staff`, beside an event's.
 */

import "server-only";

import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  BOOTCAMP_LIMITS,
  EVALS_SLACK_CONTACT_LIMITS,
  STAFF_LEVELS,
  additionalStaff,
  bootcamps,
  employees,
  users,
  type StaffLevel,
} from "@/db/schema";
import { normalEmail } from "@/lib/evals/history-values";
import { employeeByEmail, employeeNameOf } from "@/lib/evals/roster";
import type { StaffSort } from "@/lib/list-specs";
import { pageWindow, toPage, type ListQuery, type Page } from "@/lib/paging";
import { orderFor, searchAny } from "@/lib/paging-sql";

export type AdditionalStaffMember = {
  id: string;
  email: string;
  fullName: string;
  level: StaffLevel;
  addedAt: Date;
  addedBy: string | null;
};

const staffName = employeeNameOf(sql.raw("additional_staff.email"));

/** The table, as a bootcamp's staff reads it: its rows with a bootcamp. */
const s = additionalStaff;
const ofBootcamp = (bootcampId: string) => eq(s.bootcampId, bootcampId);
/** A bootcamp's staff are only ever at View or Edit. */
const bootcampLevel = sql<StaffLevel>`${s.level}`;

const SORT_COLUMNS = {
  fullName: sql`lower(coalesce(nullif(${staffName}, ''), ${s.email}))`,
  email: s.email,
  addedBy: sql`lower(coalesce(nullif(${users.name}, ''), ${users.email}))`,
  addedAt: s.addedAt,
} as const;

/** One page of a bootcamp's Additional Staff; the search matches the name, the email or who added them. */
export async function listStaff(bootcampId: string, query: ListQuery<StaffSort>): Promise<Page<AdditionalStaffMember>> {
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select({
      id: s.id,
      email: s.email,
      fullName: staffName,
      level: bootcampLevel,
      addedAt: s.addedAt,
      addedByName: users.name,
      addedByEmail: users.email,
    })
    .from(s)
    .leftJoin(users, eq(users.id, s.addedBy))
    .where(and(ofBootcamp(bootcampId), searchAny(query.q, [staffName, s.email, users.name, users.email])))
    .orderBy(...orderFor(SORT_COLUMNS[query.sort], query.dir, s.email, s.id))
    .limit(limit)
    .offset(offset);

  return toPage(
    rows.map(({ addedByName, addedByEmail, ...row }) => ({ ...row, addedBy: addedByName ?? addedByEmail })),
    query.page,
  );
}

/** How many are on a bootcamp's Additional Staff in all. */
export async function staffCount(bootcampId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(s)
    .where(ofBootcamp(bootcampId));
  return row?.count ?? 0;
}

export type StaffError = "invalid" | "not_employee" | "duplicate" | "not_found";

export const STAFF_STATUS_FOR: Record<StaffError, number> = {
  invalid: 400,
  not_employee: 400,
  duplicate: 409,
  not_found: 404,
};

export const addStaffSchema = z.object({
  email: z.string().max(EVALS_SLACK_CONTACT_LIMITS.email),
  level: z.enum(STAFF_LEVELS).default("view"),
});

export const staffLevelSchema = z.object({ level: z.enum(STAFF_LEVELS) });

/** One of a bootcamp's staff by name; `level` left out on a pick to save keeps theirs, or makes someone new View. */
export type StaffPick = { email: string; fullName: string; level?: StaffLevel };

/** Someone to put on a bootcamp's staff: by email, as the dialog used to send them, or with their level. */
export const staffEntrySchema = z.union([
  z.string().max(EVALS_SLACK_CONTACT_LIMITS.email),
  z.object({ email: z.string().max(EVALS_SLACK_CONTACT_LIMITS.email), level: z.enum(STAFF_LEVELS) }),
]);

/**
 * The employees `emails` name, lowercased and each once, for a bootcamp's
 * whole Additional Staff; `not_employee` names the first one HiBob does not send,
 * whether they were never in it or have left.
 */
export async function resolveStaff(
  entries: z.infer<typeof staffEntrySchema>[],
): Promise<{ ok: true; staff: StaffPick[] } | { ok: false; error: "invalid" | "not_employee"; email?: string }> {
  const normal = entries.map((e) => normalEmail(typeof e === "string" ? e : e.email));
  if (normal.some((e) => e === null)) return { ok: false, error: "invalid" };
  // The last level given for someone named twice is theirs.
  const levels = new Map<string, StaffLevel>();
  entries.forEach((e, i) => typeof e !== "string" && levels.set(normal[i]!, e.level));
  const wanted = [...new Set(normal as string[])];
  if (wanted.length === 0) return { ok: true, staff: [] };

  const found = await db
    .select({ email: sql<string>`lower(${employees.email})`, fullName: employees.fullName })
    .from(employees)
    .where(and(inArray(sql`lower(${employees.email})`, wanted), eq(employees.active, true)));
  const byEmail = new Map(found.map((e) => [e.email, e.fullName]));
  const missing = wanted.find((e) => !byEmail.has(e));
  if (missing) return { ok: false, error: "not_employee", email: missing };
  return { ok: true, staff: wanted.map((email) => ({ email, fullName: byEmail.get(email)!, level: levels.get(email) })) };
}

/**
 * Makes `staff` exactly the bootcamp's Additional Staff: anyone left out is removed,
 * anyone new is added, and anyone kept keeps when and by whom they were added.
 */
export async function setStaff(
  tx: Pick<typeof db, "delete" | "insert">,
  actorId: string,
  bootcampId: string,
  staff: StaffPick[],
): Promise<void> {
  const emails = staff.map((j) => j.email);
  await tx.delete(s).where(and(ofBootcamp(bootcampId), emails.length > 0 ? notInArray(s.email, emails) : undefined));
  if (staff.length === 0) return;
  // Someone given a level gets it, kept or new; anyone else kept keeps theirs, and anyone else new is View.
  const leveled = staff.filter((j) => j.level !== undefined);
  const unleveled = staff.filter((j) => j.level === undefined);
  if (leveled.length > 0) {
    await tx
      .insert(s)
      .values(leveled.map((j) => ({ bootcampId, email: j.email, level: j.level, addedBy: actorId })))
      .onConflictDoUpdate({ target: [s.bootcampId, s.email], set: { level: sql`excluded.level` } });
  }
  if (unleveled.length > 0) {
    await tx
      .insert(s)
      .values(unleveled.map((j) => ({ bootcampId, email: j.email, addedBy: actorId })))
      .onConflictDoNothing();
  }
}

/** A bootcamp's Additional Staff by name, as its dialog edits them. */
export async function staffPicks(bootcampId: string): Promise<StaffPick[]> {
  return db
    .select({ email: s.email, fullName: staffName, level: bootcampLevel })
    .from(s)
    .where(ofBootcamp(bootcampId))
    .orderBy(SORT_COLUMNS.fullName, s.email)
    .limit(BOOTCAMP_LIMITS.staff);
}

/** Adds one employee, by email, to the bootcamp's Additional Staff. */
export async function addStaff(
  actorId: string,
  bootcampId: string,
  input: z.infer<typeof addStaffSchema>,
): Promise<{ ok: true; member: { id: string; email: string; fullName: string; level: StaffLevel } } | { ok: false; error: StaffError }> {
  const email = normalEmail(input.email);
  if (!email) return { ok: false, error: "invalid" };

  const [bootcamp] = await db.select({ id: bootcamps.id }).from(bootcamps).where(eq(bootcamps.id, bootcampId));
  if (!bootcamp) return { ok: false, error: "not_found" };

  const employee = await employeeByEmail(email);
  if (!employee) return { ok: false, error: "not_employee" };

  const [row] = await db
    .insert(s)
    .values({ bootcampId, email, level: input.level, addedBy: actorId })
    .onConflictDoNothing()
    .returning({ id: s.id, email: s.email, level: bootcampLevel });
  return row ? { ok: true, member: { ...row, fullName: employee.fullName } } : { ok: false, error: "duplicate" };
}

export async function removeStaff(
  bootcampId: string,
  staffId: string,
): Promise<{ ok: true; email: string } | { ok: false; error: StaffError }> {
  const [deleted] = await db
    .delete(s)
    .where(and(eq(s.id, staffId), ofBootcamp(bootcampId)))
    .returning({ email: s.email });
  return deleted ? { ok: true, email: deleted.email } : { ok: false, error: "not_found" };
}

/** Changes what one of the bootcamp's staff may do there. */
export async function setStaffLevel(
  bootcampId: string,
  staffId: string,
  level: StaffLevel,
): Promise<{ ok: true; email: string } | { ok: false; error: StaffError }> {
  const [updated] = await db
    .update(s)
    .set({ level })
    .where(and(eq(s.id, staffId), ofBootcamp(bootcampId)))
    .returning({ email: s.email });
  return updated ? { ok: true, email: updated.email } : { ok: false, error: "not_found" };
}
