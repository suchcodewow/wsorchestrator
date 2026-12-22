/**
 * The quick starts for a new session on an event's schedule, set up in Events
 * Settings → Session types. The same as the Scheduler's, but a list of their
 * own, so each space's administrators keep theirs.
 */

import "server-only";

import { eq, sql } from "drizzle-orm";
import type { z } from "zod";
import { db } from "@/db";
import { SCHEDULE_LIMITS, eventSessionTypes as sessionTypes } from "@/db/schema";
import { noteAudit } from "@/lib/audit-context";
import type { SessionTypeSort } from "@/lib/list-specs";
import { pageWindow, toPage, type ListQuery, type Page } from "@/lib/paging";
import { orderFor, searchAny } from "@/lib/paging-sql";
import { isUniqueViolation } from "@/lib/scheduler/pg-errors";
import type { SessionTypeError, SessionTypeRow, sessionTypeInputSchema, sessionTypePatchSchema } from "@/lib/scheduler/session-types";

const COLUMNS = {
  id: sessionTypes.id,
  name: sessionTypes.name,
  kind: sessionTypes.kind,
  emoji: sessionTypes.emoji,
  color: sessionTypes.color,
  minutes: sessionTypes.minutes,
  description: sessionTypes.description,
  position: sessionTypes.position,
};

const SORT_COLUMNS = {
  position: sessionTypes.position,
  name: sql`lower(${sessionTypes.name})`,
  kind: sessionTypes.kind,
  minutes: sessionTypes.minutes,
} as const;

/** One page of session types; the search matches the name or the description. */
export async function listEventSessionTypes(query: ListQuery<SessionTypeSort>): Promise<Page<SessionTypeRow>> {
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select(COLUMNS)
    .from(sessionTypes)
    .where(searchAny(query.q, [sessionTypes.name, sessionTypes.description]))
    .orderBy(...orderFor(SORT_COLUMNS[query.sort], query.dir, sql`lower(${sessionTypes.name})`, sessionTypes.id))
    .limit(limit)
    .offset(offset);
  return toPage(rows, query.page);
}

/** Every type in order, for the session dialog. There are at most `SCHEDULE_LIMITS.types`. */
export async function allEventSessionTypes(): Promise<SessionTypeRow[]> {
  return db
    .select(COLUMNS)
    .from(sessionTypes)
    .orderBy(sessionTypes.position, sql`lower(${sessionTypes.name})`)
    .limit(SCHEDULE_LIMITS.types);
}

export async function createEventSessionType(
  actorId: string,
  input: z.infer<typeof sessionTypeInputSchema>,
): Promise<{ ok: true; type: SessionTypeRow } | { ok: false; error: SessionTypeError }> {
  const [{ count, last }] = (await db
    .select({ count: sql<number>`count(*)::int`, last: sql<number>`coalesce(max(${sessionTypes.position}), -1)::int` })
    .from(sessionTypes)) as [{ count: number; last: number }];
  if (count >= SCHEDULE_LIMITS.types) return { ok: false, error: "too_many" };
  try {
    const [made] = await db
      .insert(sessionTypes)
      .values({ ...input, position: input.position ?? last + 1, createdBy: actorId })
      .returning(COLUMNS);
    noteAudit({ target: made!.id, targetLabel: made!.name });
    return { ok: true, type: made! };
  } catch (err) {
    if (isUniqueViolation(err)) return { ok: false, error: "duplicate" };
    throw err;
  }
}

export async function updateEventSessionType(
  id: string,
  patch: z.infer<typeof sessionTypePatchSchema>,
): Promise<{ ok: true; type: SessionTypeRow } | { ok: false; error: SessionTypeError }> {
  try {
    const [row] = await db
      .update(sessionTypes)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(sessionTypes.id, id))
      .returning(COLUMNS);
    if (!row) return { ok: false, error: "not_found" };
    noteAudit({ target: id, targetLabel: row.name });
    return { ok: true, type: row };
  } catch (err) {
    if (isUniqueViolation(err)) return { ok: false, error: "duplicate" };
    throw err;
  }
}

/** Removes a type. Sessions started from it keep everything they took from it. */
export async function deleteEventSessionType(id: string): Promise<{ ok: true } | { ok: false; error: "not_found" }> {
  const [deleted] = await db.delete(sessionTypes).where(eq(sessionTypes.id, id)).returning({ name: sessionTypes.name });
  if (!deleted) return { ok: false, error: "not_found" };
  noteAudit({ target: id, targetLabel: deleted.name });
  return { ok: true };
}
