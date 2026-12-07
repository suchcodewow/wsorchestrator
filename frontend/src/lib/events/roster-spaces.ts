/**
 * The three spaces of each track of an event, each filled by rule groups from
 * Event Settings → Rules: Required, Optional and Ignored. Whom a track's
 * Ignored group matches is left off that track, whatever else matches them. Of
 * the rest, anyone its Required group matches is required on it, and anyone
 * only an Optional group matches is optional. A group is in at most one space
 * of a track.
 *
 * The event's roster is everyone some track puts on it, and someone on it is
 * required if any track requires them. A track with no Required or Optional
 * group puts nobody on, and takes everyone on the roster.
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
  eventRuleGroups,
  eventTrackGroups,
  eventTracks,
  type EventRule,
  type RosterSpace,
  type RuleMatch,
} from "@/db/schema";
import { ruleGroupCondition } from "@/lib/events/rules";

/** The rule groups in each space, by id. */
export type RosterSpaceIds = Record<RosterSpace, string[]>;
/** The rule groups in each space, with their names, as a track is read. */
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
        if (seen.has(id)) ctx.addIssue({ code: "custom", message: "A rule group is in one space of a track at most.", path: [space] });
        seen.add(id);
      }
  });

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Replaces a track's spaces. A group that does not exist fails on its foreign key. */
export async function setTrackSpaces(tx: Tx, trackId: string, spaces: RosterSpaceIds): Promise<void> {
  await tx.delete(eventTrackGroups).where(eq(eventTrackGroups.trackId, trackId));
  const rows = ROSTER_SPACES.flatMap((space) => [...new Set(spaces[space])].map((ruleGroupId) => ({ trackId, ruleGroupId, space })));
  if (rows.length > 0) await tx.insert(eventTrackGroups).values(rows);
}

const emptyGroups = (): RosterSpaceGroups => ({ required: [], optional: [], ignored: [] });

/** Each of `trackIds`' spaces with their groups' names, each space in name order; a track with none has empty ones. */
export async function trackSpacesOf(trackIds: string[]): Promise<Map<string, RosterSpaceGroups>> {
  const out = new Map(trackIds.map((id) => [id, emptyGroups()]));
  if (trackIds.length === 0) return out;
  const rows = await db
    .select({ trackId: eventTrackGroups.trackId, id: eventRuleGroups.id, name: eventRuleGroups.name, space: eventTrackGroups.space })
    .from(eventTrackGroups)
    .innerJoin(eventRuleGroups, eq(eventRuleGroups.id, eventTrackGroups.ruleGroupId))
    .where(inArray(eventTrackGroups.trackId, trackIds))
    .orderBy(sql`lower(${eventRuleGroups.name})`)
    .limit(EVENT_LIMITS.spaceGroups * ROSTER_SPACES.length * EVENT_LIMITS.tracks);
  for (const r of rows) out.get(r.trackId)?.[r.space].push({ id: r.id, name: r.name });
  return out;
}

/** The ids in each space of a track's spaces as read. */
export const idsOf = (spaces: RosterSpaceGroups): RosterSpaceIds => ({
  required: spaces.required.map((g) => g.id),
  optional: spaces.optional.map((g) => g.id),
  ignored: spaces.ignored.map((g) => g.id),
});

type RuleSource = { match: RuleMatch; rules: EventRule[] };

/** Each space's groups as rules to match, for one track. */
export type SpaceRules = Record<RosterSpace, RuleSource[]>;

/** One track's rules, by its id. */
export type TrackRules = { trackId: string; rules: SpaceRules };

/** Whether a track's spaces put anyone on: a Required or Optional group. Ignored alone only takes people off. */
export const includesAnyone = (rules: SpaceRules): boolean => rules.required.length + rules.optional.length > 0;

/** Every track of an event with the rules in its spaces, in the event's order. */
export async function eventTrackRules(eventId: string): Promise<TrackRules[]> {
  const tracks = await db
    .select({ id: eventTracks.id })
    .from(eventTracks)
    .where(eq(eventTracks.eventId, eventId))
    .orderBy(eventTracks.position, eventTracks.createdAt)
    .limit(EVENT_LIMITS.tracks);
  if (tracks.length === 0) return [];
  const rows = await db
    .select({
      trackId: eventTrackGroups.trackId,
      space: eventTrackGroups.space,
      match: eventRuleGroups.match,
      rules: eventRuleGroups.rules,
    })
    .from(eventTrackGroups)
    .innerJoin(eventRuleGroups, eq(eventRuleGroups.id, eventTrackGroups.ruleGroupId))
    .where(
      inArray(
        eventTrackGroups.trackId,
        tracks.map((t) => t.id),
      ),
    )
    .limit(EVENT_LIMITS.spaceGroups * ROSTER_SPACES.length * EVENT_LIMITS.tracks);
  const byTrack = new Map(tracks.map((t) => [t.id, { required: [], optional: [], ignored: [] } as SpaceRules]));
  for (const r of rows) byTrack.get(r.trackId)?.[r.space].push({ match: r.match, rules: r.rules });
  return tracks.map((t) => ({ trackId: t.id, rules: byTrack.get(t.id)! }));
}

/** An employee row matching any of `groups`, or false for none. */
function anyOf(groups: RuleSource[]): SQL {
  if (groups.length === 0) return sql`false`;
  return sql`(${sql.join(
    groups.map((g) => sql`(${ruleGroupCondition(g)})`),
    sql` or `,
  )})`;
}

/** Either of `conditions`, or false for none. */
const either = (conditions: SQL[]): SQL => (conditions.length === 0 ? sql`false` : sql`(${sql.join(conditions, sql` or `)})`);

// A rule on a field someone has no value for is null rather than false; that must not put anyone on or keep them off.
const notIgnored = (rules: SpaceRules): SQL => sql`not coalesce(${anyOf(rules.ignored)}, false)`;

/**
 * An employee row a track puts on: matched by its Required or Optional group, and by no Ignored one. Use it where
 * `employees` is in the query.
 */
export function onTrack(rules: SpaceRules): SQL {
  return sql`(coalesce(${anyOf([...rules.required, ...rules.optional])}, false) and ${notIgnored(rules)})`;
}

/** An employee row a track requires: matched by its Required group, and by no Ignored one. */
function requiredOnTrack(rules: SpaceRules): SQL {
  return sql`(coalesce(${anyOf(rules.required)}, false) and ${notIgnored(rules)})`;
}

/** Whether any of `tracks` puts anyone on the roster. */
export const anyIncludes = (tracks: TrackRules[]): boolean => tracks.some((t) => includesAnyone(t.rules));

/** An employee row some track puts on the roster. */
export const inScope = (tracks: TrackRules[]): SQL => either(tracks.filter((t) => includesAnyone(t.rules)).map((t) => onTrack(t.rules)));

/** Emails some track puts on the roster, as a subquery. */
export const emailsInScope = (tracks: TrackRules[]): SQL => sql`(select ${employees.email} from ${employees} where ${inScope(tracks)})`;

/** Emails some track requires, as a subquery: everyone else the tracks put on is optional. */
export const emailsRequired = (tracks: TrackRules[]): SQL =>
  sql`(select ${employees.email} from ${employees} where ${either(tracks.map((t) => requiredOnTrack(t.rules)))})`;

/** Emails one track puts on, as a subquery. */
export const emailsOnTrack = (rules: SpaceRules): SQL => sql`(select ${employees.email} from ${employees} where ${onTrack(rules)})`;

/** Emails one track requires, as a subquery: anyone else it puts on is optional on it. */
export const emailsRequiredOnTrack = (rules: SpaceRules): SQL =>
  sql`(select ${employees.email} from ${employees} where ${requiredOnTrack(rules)})`;
