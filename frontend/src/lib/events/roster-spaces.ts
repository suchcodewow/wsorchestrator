/**
 * The three spaces of an event's roster, each filled by rule groups from Event
 * Settings → Rules: Required, Optional and Ignored. Whom an Ignored group
 * matches is left off the roster, whatever else matches them. Of the rest,
 * anyone a Required group matches is required, and anyone only an Optional
 * group matches is optional. A group is in at most one space of an event.
 *
 * Someone added by hand is in the space picked for them, and the rules never
 * move or remove them (`roster.ts`).
 */

import "server-only";

import { eq, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  EVENT_LIMITS,
  ROSTER_SPACES,
  employees,
  eventRosterGroups,
  eventRuleGroups,
  type EventRule,
  type RosterSpace,
  type RuleMatch,
} from "@/db/schema";
import { ruleGroupCondition } from "@/lib/events/rules";

/** The rule groups in each space, by id. */
export type RosterSpaceIds = Record<RosterSpace, string[]>;
/** The rule groups in each space, with their names, as an event is read. */
export type RosterSpaceGroups = Record<RosterSpace, { id: string; name: string }[]>;

export const NO_SPACES: RosterSpaceIds = { required: [], optional: [], ignored: [] };

const groupIds = z.array(z.string().uuid()).max(EVENT_LIMITS.spaceGroups);

/** Each space's rule groups, any of them left out as none; no group in two spaces. */
export const rosterSpacesSchema = z
  .object({ required: groupIds.default([]), optional: groupIds.default([]), ignored: groupIds.default([]) })
  .strict()
  .superRefine((spaces, ctx) => {
    const seen = new Set<string>();
    for (const space of ROSTER_SPACES)
      for (const id of spaces[space]) {
        if (seen.has(id)) ctx.addIssue({ code: "custom", message: "A rule group is in one space at most.", path: [space] });
        seen.add(id);
      }
  });

/**
 * A body from before the three spaces sends one `ruleGroupId`: the group its roster follows, now Required, or null
 * for none at all. It is read as `rosterSpaces` unless the body sends those as well.
 */
export function spacesFromRuleGroupId(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || !("ruleGroupId" in raw)) return raw;
  const { ruleGroupId, ...rest } = raw as Record<string, unknown>;
  if ("rosterSpaces" in rest) return rest;
  return { ...rest, rosterSpaces: { ...NO_SPACES, required: typeof ruleGroupId === "string" ? [ruleGroupId] : [] } };
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Replaces an event's spaces. A group that does not exist fails on its foreign key. */
export async function setRosterSpaces(tx: Tx, eventId: string, spaces: RosterSpaceIds): Promise<void> {
  await tx.delete(eventRosterGroups).where(eq(eventRosterGroups.eventId, eventId));
  const rows = ROSTER_SPACES.flatMap((space) => [...new Set(spaces[space])].map((ruleGroupId) => ({ eventId, ruleGroupId, space })));
  if (rows.length > 0) await tx.insert(eventRosterGroups).values(rows);
}

/** One event's spaces with their groups' names, each space in name order. */
export async function rosterSpacesOf(eventId: string): Promise<RosterSpaceGroups> {
  const rows = await db
    .select({ id: eventRuleGroups.id, name: eventRuleGroups.name, space: eventRosterGroups.space })
    .from(eventRosterGroups)
    .innerJoin(eventRuleGroups, eq(eventRuleGroups.id, eventRosterGroups.ruleGroupId))
    .where(eq(eventRosterGroups.eventId, eventId))
    .orderBy(sql`lower(${eventRuleGroups.name})`)
    .limit(EVENT_LIMITS.spaceGroups * ROSTER_SPACES.length);
  const spaces: RosterSpaceGroups = { required: [], optional: [], ignored: [] };
  for (const r of rows) spaces[r.space].push({ id: r.id, name: r.name });
  return spaces;
}

/** The ids in each space of an event's spaces as read. */
export const idsOf = (spaces: RosterSpaceGroups): RosterSpaceIds => ({
  required: spaces.required.map((g) => g.id),
  optional: spaces.optional.map((g) => g.id),
  ignored: spaces.ignored.map((g) => g.id),
});

type RuleSource = { match: RuleMatch; rules: EventRule[] };

/** Each space's groups as rules to match, for a refresh or a preview. */
export type SpaceRules = Record<RosterSpace, RuleSource[]>;

export async function rulesOf(spaces: RosterSpaceIds): Promise<SpaceRules> {
  const ids = ROSTER_SPACES.flatMap((s) => spaces[s]);
  const groups = ids.length
    ? await db
        .select({ id: eventRuleGroups.id, match: eventRuleGroups.match, rules: eventRuleGroups.rules })
        .from(eventRuleGroups)
        .where(inArray(eventRuleGroups.id, ids))
    : [];
  const byId = new Map(groups.map((g) => [g.id, g]));
  const pick = (space: RosterSpace) => spaces[space].flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []));
  return { required: pick("required"), optional: pick("optional"), ignored: pick("ignored") };
}

/** Whether the spaces put anyone on: a Required or Optional group. Ignored alone only takes people off. */
export const includesAnyone = (rules: SpaceRules): boolean => rules.required.length + rules.optional.length > 0;

/** An employee row matching any of `groups`, or false for none. */
function anyOf(groups: RuleSource[]): SQL {
  if (groups.length === 0) return sql`false`;
  return sql`(${sql.join(
    groups.map((g) => sql`(${ruleGroupCondition(g)})`),
    sql` or `,
  )})`;
}

/** Emails `groups` match now, as a subquery. */
export const emailsMatching = (groups: RuleSource[]): SQL => sql`(select ${employees.email} from ${employees} where ${anyOf(groups)})`;

/**
 * An employee row the spaces put on the roster: matched by a Required or Optional group, and by no Ignored one.
 * Use it where `employees` is in the query.
 */
export function inScope(rules: SpaceRules): SQL {
  // A rule on a field someone has no value for is null rather than false; that must not keep them on.
  return sql`(coalesce(${anyOf([...rules.required, ...rules.optional])}, false) and not coalesce(${anyOf(rules.ignored)}, false))`;
}

/** Emails the spaces put on the roster, as a subquery. */
export const emailsInScope = (rules: SpaceRules): SQL => sql`(select ${employees.email} from ${employees} where ${inScope(rules)})`;
