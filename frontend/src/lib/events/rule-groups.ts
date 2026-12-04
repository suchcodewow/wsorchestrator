/**
 * Event Settings → Rules: the groups of rules on the HiBob employee list that
 * say who should attend an event. Saving one brings every unlocked event that
 * uses it up to date, as a HiBob sync would.
 */

import "server-only";

import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { EVENT_LIMITS, eventRosterGroups, eventRuleGroups, eventTracks, type EventRule, type RuleMatch } from "@/db/schema";
import { noteAudit } from "@/lib/audit-context";
import type { RuleGroupInput } from "@/lib/events/fields";
import { refreshRostersUsing } from "@/lib/events/roster";
import type { EventRuleGroupSort } from "@/lib/list-specs";
import { PAGE_SIZE, pageWindow, toPage, type ListQuery, type Page } from "@/lib/paging";
import { orderFor, searchAny } from "@/lib/paging-sql";
import { isUniqueViolation } from "@/lib/scheduler/pg-errors";

export type RuleGroupRow = {
  id: string;
  name: string;
  match: RuleMatch;
  rules: EventRule[];
  /** Events that have it in a roster space, and event tracks that name it. */
  events: number;
  updatedAt: Date;
};

const eventCount = sql<number>`((select count(*) from ${eventRosterGroups} g where g.rule_group_id = ${eventRuleGroups}.id)
  + (select count(*) from ${eventTracks} t where t.rule_group_id = ${eventRuleGroups}.id))::int`;

const SORT_COLUMNS = {
  name: sql`lower(${eventRuleGroups.name})`,
  rules: sql`jsonb_array_length(${eventRuleGroups.rules})`,
  events: eventCount,
  updatedAt: eventRuleGroups.updatedAt,
} as const;

const COLUMNS = {
  id: eventRuleGroups.id,
  name: eventRuleGroups.name,
  match: eventRuleGroups.match,
  rules: eventRuleGroups.rules,
  events: eventCount,
  updatedAt: eventRuleGroups.updatedAt,
};

export async function listRuleGroups(query: ListQuery<EventRuleGroupSort>): Promise<Page<RuleGroupRow>> {
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select(COLUMNS)
    .from(eventRuleGroups)
    .where(searchAny(query.q, [eventRuleGroups.name]))
    .orderBy(...orderFor(SORT_COLUMNS[query.sort], query.dir, sql`lower(${eventRuleGroups.name})`, eventRuleGroups.id))
    .limit(limit)
    .offset(offset);
  return toPage(rows, query.page);
}

/** Every group by name, for an event's picker. */
export async function ruleGroupPicks(): Promise<{ id: string; name: string }[]> {
  return db
    .select({ id: eventRuleGroups.id, name: eventRuleGroups.name })
    .from(eventRuleGroups)
    .orderBy(sql`lower(${eventRuleGroups.name})`, eventRuleGroups.id)
    .limit(PAGE_SIZE);
}

export async function getRuleGroup(id: string): Promise<RuleGroupRow | null> {
  const [row] = await db.select(COLUMNS).from(eventRuleGroups).where(eq(eventRuleGroups.id, id));
  return row ?? null;
}

export type RuleGroupError = "duplicate" | "full" | "not_found";

export const RULE_GROUP_STATUS_FOR: Record<RuleGroupError, number> = { duplicate: 409, full: 409, not_found: 404 };

export async function createRuleGroup(
  actorId: string,
  input: RuleGroupInput,
): Promise<{ ok: true; id: string } | { ok: false; error: RuleGroupError }> {
  noteAudit({ targetLabel: input.name });
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(eventRuleGroups);
  if (n >= EVENT_LIMITS.ruleGroups) return { ok: false, error: "full" };
  try {
    const [row] = await db
      .insert(eventRuleGroups)
      .values({ ...input, createdBy: actorId })
      .returning({ id: eventRuleGroups.id });
    noteAudit({ target: row!.id, detail: { rules: input.rules.length } });
    return { ok: true, id: row!.id };
  } catch (err) {
    if (isUniqueViolation(err)) return { ok: false, error: "duplicate" };
    throw err;
  }
}

/** Changes a group, then refreshes the roster of every unlocked event using it; how many is `refreshed`. */
export async function updateRuleGroup(
  id: string,
  input: Partial<RuleGroupInput>,
): Promise<{ ok: true; refreshed: number } | { ok: false; error: RuleGroupError }> {
  noteAudit({ target: id, targetLabel: input.name });
  try {
    const [row] = await db
      .update(eventRuleGroups)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(eventRuleGroups.id, id))
      .returning({ name: eventRuleGroups.name });
    if (!row) return { ok: false, error: "not_found" };
    noteAudit({ targetLabel: row.name, detail: input.rules ? { rules: input.rules.length } : undefined });
  } catch (err) {
    if (isUniqueViolation(err)) return { ok: false, error: "duplicate" };
    throw err;
  }
  return { ok: true, refreshed: await refreshRostersUsing(id) };
}

/**
 * Removes a group, from every roster space and track that had it. Their rosters stay as they stand until their
 * next refresh, which follows whatever groups their spaces still hold.
 */
export async function deleteRuleGroup(id: string): Promise<{ ok: true } | { ok: false; error: "not_found" }> {
  const [row] = await db.delete(eventRuleGroups).where(eq(eventRuleGroups.id, id)).returning({ name: eventRuleGroups.name });
  if (!row) return { ok: false, error: "not_found" };
  noteAudit({ target: id, targetLabel: row.name });
  return { ok: true };
}
