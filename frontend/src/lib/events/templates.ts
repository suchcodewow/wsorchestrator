/** Event Settings → RSVP Templates: forms an event's RSVP can start from. An event keeps its own copy. */

import "server-only";

import type { z } from "zod";
import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { EVENT_LIMITS, eventRsvpTemplates, type EventQuestion } from "@/db/schema";
import { noteAudit } from "@/lib/audit-context";
import type { rsvpTemplateInputSchema } from "@/lib/events/questions";
import type { EventTemplateSort } from "@/lib/list-specs";
import { PAGE_SIZE, pageWindow, toPage, type ListQuery, type Page } from "@/lib/paging";
import { orderFor, searchAny } from "@/lib/paging-sql";
import { isUniqueViolation } from "@/lib/scheduler/pg-errors";

export type TemplateRow = {
  id: string;
  name: string;
  introduction: string;
  questions: EventQuestion[];
  updatedAt: Date;
};

type TemplateInput = z.infer<typeof rsvpTemplateInputSchema>;

const COLUMNS = {
  id: eventRsvpTemplates.id,
  name: eventRsvpTemplates.name,
  introduction: eventRsvpTemplates.introduction,
  questions: eventRsvpTemplates.questions,
  updatedAt: eventRsvpTemplates.updatedAt,
};

const SORT_COLUMNS = {
  name: sql`lower(${eventRsvpTemplates.name})`,
  questions: sql`jsonb_array_length(${eventRsvpTemplates.questions})`,
  updatedAt: eventRsvpTemplates.updatedAt,
} as const;

export async function listTemplates(query: ListQuery<EventTemplateSort>): Promise<Page<TemplateRow>> {
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select(COLUMNS)
    .from(eventRsvpTemplates)
    .where(searchAny(query.q, [eventRsvpTemplates.name]))
    .orderBy(...orderFor(SORT_COLUMNS[query.sort], query.dir, sql`lower(${eventRsvpTemplates.name})`, eventRsvpTemplates.id))
    .limit(limit)
    .offset(offset);
  return toPage(rows, query.page);
}

/** Every template by name, for the RSVP tab's picker. */
export async function templatePicks(): Promise<{ id: string; name: string; questions: number }[]> {
  return db
    .select({
      id: eventRsvpTemplates.id,
      name: eventRsvpTemplates.name,
      questions: sql<number>`jsonb_array_length(${eventRsvpTemplates.questions})::int`,
    })
    .from(eventRsvpTemplates)
    .orderBy(sql`lower(${eventRsvpTemplates.name})`, eventRsvpTemplates.id)
    .limit(PAGE_SIZE);
}

export async function getTemplate(id: string): Promise<TemplateRow | null> {
  const [row] = await db.select(COLUMNS).from(eventRsvpTemplates).where(eq(eventRsvpTemplates.id, id));
  return row ?? null;
}

export type TemplateError = "duplicate" | "full" | "not_found";

export const TEMPLATE_STATUS_FOR: Record<TemplateError, number> = { duplicate: 409, full: 409, not_found: 404 };

export async function createTemplate(
  actorId: string,
  input: TemplateInput,
): Promise<{ ok: true; id: string } | { ok: false; error: TemplateError }> {
  noteAudit({ targetLabel: input.name });
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(eventRsvpTemplates);
  if (n >= EVENT_LIMITS.templates) return { ok: false, error: "full" };
  try {
    const [row] = await db
      .insert(eventRsvpTemplates)
      .values({ ...input, createdBy: actorId })
      .returning({ id: eventRsvpTemplates.id });
    noteAudit({ target: row!.id, detail: { questions: input.questions.length } });
    return { ok: true, id: row!.id };
  } catch (err) {
    if (isUniqueViolation(err)) return { ok: false, error: "duplicate" };
    throw err;
  }
}

export async function updateTemplate(id: string, input: TemplateInput): Promise<{ ok: true } | { ok: false; error: TemplateError }> {
  noteAudit({ target: id, targetLabel: input.name, detail: { questions: input.questions.length } });
  try {
    const [row] = await db
      .update(eventRsvpTemplates)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(eventRsvpTemplates.id, id))
      .returning({ id: eventRsvpTemplates.id });
    return row ? { ok: true } : { ok: false, error: "not_found" };
  } catch (err) {
    if (isUniqueViolation(err)) return { ok: false, error: "duplicate" };
    throw err;
  }
}

/** Removes a template; events started from it keep their own copy of its questions. */
export async function deleteTemplate(id: string): Promise<{ ok: true } | { ok: false; error: "not_found" }> {
  const [row] = await db.delete(eventRsvpTemplates).where(eq(eventRsvpTemplates.id, id)).returning({ name: eventRsvpTemplates.name });
  if (!row) return { ok: false, error: "not_found" };
  noteAudit({ target: id, targetLabel: row.name });
  return { ok: true };
}
