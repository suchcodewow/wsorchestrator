/**
 * One bootcamp's Additional Staff, once its guest judges: anyone from the
 * employee list, at View or Edit, set in the Scheduler's bootcamp dialog by a
 * Training administrator. While the bootcamp is active they can score its
 * attendees on the eVals page; what each level may do is in `judging.ts`.
 */

import "server-only";

import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  BOOTCAMP_LIMITS,
  EVALS_SLACK_CONTACT_LIMITS,
  STAFF_LEVELS,
  bootcampJudges,
  bootcamps,
  employees,
  users,
  type StaffLevel,
} from "@/db/schema";
import { normalEmail } from "@/lib/evals/history-values";
import { employeeByEmail, employeeNameOf } from "@/lib/evals/roster";
import type { JudgeSort } from "@/lib/list-specs";
import { pageWindow, toPage, type ListQuery, type Page } from "@/lib/paging";
import { orderFor, searchAny } from "@/lib/paging-sql";

export type JudgeRow = {
  id: string;
  email: string;
  fullName: string;
  level: StaffLevel;
  addedAt: Date;
  addedBy: string | null;
};

const judgeName = employeeNameOf(sql.raw("bootcamp_judges.email"));

const SORT_COLUMNS = {
  fullName: sql`lower(coalesce(nullif(${judgeName}, ''), ${bootcampJudges.email}))`,
  email: bootcampJudges.email,
  addedBy: sql`lower(coalesce(nullif(${users.name}, ''), ${users.email}))`,
  addedAt: bootcampJudges.addedAt,
} as const;

/** One page of a bootcamp's judges; the search matches the name, the email or who added them. */
export async function listJudges(bootcampId: string, query: ListQuery<JudgeSort>): Promise<Page<JudgeRow>> {
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select({
      id: bootcampJudges.id,
      email: bootcampJudges.email,
      fullName: judgeName,
      level: bootcampJudges.level,
      addedAt: bootcampJudges.addedAt,
      addedByName: users.name,
      addedByEmail: users.email,
    })
    .from(bootcampJudges)
    .leftJoin(users, eq(users.id, bootcampJudges.addedBy))
    .where(and(eq(bootcampJudges.bootcampId, bootcampId), searchAny(query.q, [judgeName, bootcampJudges.email, users.name, users.email])))
    .orderBy(...orderFor(SORT_COLUMNS[query.sort], query.dir, bootcampJudges.email, bootcampJudges.id))
    .limit(limit)
    .offset(offset);

  return toPage(
    rows.map(({ addedByName, addedByEmail, ...row }) => ({ ...row, addedBy: addedByName ?? addedByEmail })),
    query.page,
  );
}

/** How many judges a bootcamp has in all. */
export async function judgeCount(bootcampId: string): Promise<number> {
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(bootcampJudges)
    .where(eq(bootcampJudges.bootcampId, bootcampId));
  return row?.count ?? 0;
}

export type JudgeError = "invalid" | "not_employee" | "duplicate" | "not_found";

export const JUDGE_STATUS_FOR: Record<JudgeError, number> = {
  invalid: 400,
  not_employee: 400,
  duplicate: 409,
  not_found: 404,
};

export const addJudgeSchema = z.object({
  email: z.string().max(EVALS_SLACK_CONTACT_LIMITS.email),
  level: z.enum(STAFF_LEVELS).default("view"),
});

export const judgeLevelSchema = z.object({ level: z.enum(STAFF_LEVELS) });

/** One of a bootcamp's staff by name; `level` left out on a pick to save keeps theirs, or makes someone new View. */
export type JudgePick = { email: string; fullName: string; level?: StaffLevel };

/** Someone to put on a bootcamp's staff: by email, as the dialog used to send them, or with their level. */
export const staffEntrySchema = z.union([
  z.string().max(EVALS_SLACK_CONTACT_LIMITS.email),
  z.object({ email: z.string().max(EVALS_SLACK_CONTACT_LIMITS.email), level: z.enum(STAFF_LEVELS) }),
]);

/**
 * The employees `emails` name, lowercased and each once, for a bootcamp's
 * whole set of judges; `not_employee` names the first one HiBob does not send,
 * whether they were never in it or have left.
 */
export async function resolveJudges(
  entries: z.infer<typeof staffEntrySchema>[],
): Promise<{ ok: true; judges: JudgePick[] } | { ok: false; error: "invalid" | "not_employee"; email?: string }> {
  const normal = entries.map((e) => normalEmail(typeof e === "string" ? e : e.email));
  if (normal.some((e) => e === null)) return { ok: false, error: "invalid" };
  // The last level given for someone named twice is theirs.
  const levels = new Map<string, StaffLevel>();
  entries.forEach((e, i) => typeof e !== "string" && levels.set(normal[i]!, e.level));
  const wanted = [...new Set(normal as string[])];
  if (wanted.length === 0) return { ok: true, judges: [] };

  const found = await db
    .select({ email: sql<string>`lower(${employees.email})`, fullName: employees.fullName })
    .from(employees)
    .where(and(inArray(sql`lower(${employees.email})`, wanted), eq(employees.active, true)));
  const byEmail = new Map(found.map((e) => [e.email, e.fullName]));
  const missing = wanted.find((e) => !byEmail.has(e));
  if (missing) return { ok: false, error: "not_employee", email: missing };
  return { ok: true, judges: wanted.map((email) => ({ email, fullName: byEmail.get(email)!, level: levels.get(email) })) };
}

/**
 * Makes `judges` exactly the bootcamp's judges: anyone left out is removed,
 * anyone new is added, and anyone kept keeps when and by whom they were added.
 */
export async function setJudges(
  tx: Pick<typeof db, "delete" | "insert">,
  actorId: string,
  bootcampId: string,
  judges: JudgePick[],
): Promise<void> {
  const emails = judges.map((j) => j.email);
  await tx
    .delete(bootcampJudges)
    .where(and(eq(bootcampJudges.bootcampId, bootcampId), emails.length > 0 ? notInArray(bootcampJudges.email, emails) : undefined));
  if (judges.length === 0) return;
  // Someone given a level gets it, kept or new; anyone else kept keeps theirs, and anyone else new is View.
  const leveled = judges.filter((j) => j.level !== undefined);
  const unleveled = judges.filter((j) => j.level === undefined);
  if (leveled.length > 0) {
    await tx
      .insert(bootcampJudges)
      .values(leveled.map((j) => ({ bootcampId, email: j.email, level: j.level, addedBy: actorId })))
      .onConflictDoUpdate({ target: [bootcampJudges.bootcampId, bootcampJudges.email], set: { level: sql`excluded.level` } });
  }
  if (unleveled.length > 0) {
    await tx
      .insert(bootcampJudges)
      .values(unleveled.map((j) => ({ bootcampId, email: j.email, addedBy: actorId })))
      .onConflictDoNothing();
  }
}

/** A bootcamp's judges by name, as its dialog edits them. */
export async function judgePicks(bootcampId: string): Promise<JudgePick[]> {
  return db
    .select({ email: bootcampJudges.email, fullName: judgeName, level: bootcampJudges.level })
    .from(bootcampJudges)
    .where(eq(bootcampJudges.bootcampId, bootcampId))
    .orderBy(SORT_COLUMNS.fullName, bootcampJudges.email)
    .limit(BOOTCAMP_LIMITS.judges);
}

/** Adds one employee, by email, as a judge on the bootcamp. */
export async function addJudge(
  actorId: string,
  bootcampId: string,
  input: z.infer<typeof addJudgeSchema>,
): Promise<{ ok: true; judge: { id: string; email: string; fullName: string; level: StaffLevel } } | { ok: false; error: JudgeError }> {
  const email = normalEmail(input.email);
  if (!email) return { ok: false, error: "invalid" };

  const [bootcamp] = await db.select({ id: bootcamps.id }).from(bootcamps).where(eq(bootcamps.id, bootcampId));
  if (!bootcamp) return { ok: false, error: "not_found" };

  const employee = await employeeByEmail(email);
  if (!employee) return { ok: false, error: "not_employee" };

  const [row] = await db
    .insert(bootcampJudges)
    .values({ bootcampId, email, level: input.level, addedBy: actorId })
    .onConflictDoNothing()
    .returning({ id: bootcampJudges.id, email: bootcampJudges.email, level: bootcampJudges.level });
  return row ? { ok: true, judge: { ...row, fullName: employee.fullName } } : { ok: false, error: "duplicate" };
}

export async function removeJudge(
  bootcampId: string,
  judgeId: string,
): Promise<{ ok: true; email: string } | { ok: false; error: JudgeError }> {
  const [deleted] = await db
    .delete(bootcampJudges)
    .where(and(eq(bootcampJudges.id, judgeId), eq(bootcampJudges.bootcampId, bootcampId)))
    .returning({ email: bootcampJudges.email });
  return deleted ? { ok: true, email: deleted.email } : { ok: false, error: "not_found" };
}

/** Changes what one of the bootcamp's staff may do there. */
export async function setJudgeLevel(
  bootcampId: string,
  judgeId: string,
  level: StaffLevel,
): Promise<{ ok: true; email: string } | { ok: false; error: JudgeError }> {
  const [updated] = await db
    .update(bootcampJudges)
    .set({ level })
    .where(and(eq(bootcampJudges.id, judgeId), eq(bootcampJudges.bootcampId, bootcampId)))
    .returning({ email: bootcampJudges.email });
  return updated ? { ok: true, email: updated.email } : { ok: false, error: "not_found" };
}
