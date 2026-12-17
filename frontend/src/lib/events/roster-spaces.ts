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
 * A track's Required Teams are Required groups too: each person named, and everyone who reports up to them.
 * Beside the three spaces, a track's Leader Choice names people who manage
 * someone; each decides for their own org on that track (`leader-choice.ts`).
 * A leader's choice beats the track's Required and Optional groups: Required or
 * Optional puts the person on the track as that, and No keeps them off it. Its
 * Ignored groups beat a choice: whom they match is not invited to the track,
 * and no leader can put them on it. A track with a Leader Choice puts on only
 * whom its groups or its leaders do. Each of its leaders is required on it
 * themselves, whatever its groups or another leader's choice say: someone who
 * chooses for their org on a track attends it.
 *
 * Someone added by hand is in the space picked for them, and neither the rules
 * nor a leader moves or removes them (`roster.ts`).
 */

import "server-only";

import { eq, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  EVENT_LIMITS,
  ROSTER_SPACES,
  employees,
  eventLeaderChoices,
  eventRuleGroups,
  eventTrackGroups,
  eventTrackLeaders,
  eventTrackTeams,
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

/**
 * One track's rules, by its id, whether it has a Leader Choice (leaders, or choices they saved), and its leaders'
 * emails, lowercased, each of whom it requires.
 */
export type TrackRules = { trackId: string; rules: SpaceRules; chooses: boolean; leaders: string[] };

/** Whether a track's spaces put anyone on: a Required or Optional group. Ignored alone only takes people off. */
export const includesAnyone = (rules: SpaceRules): boolean => rules.required.length + rules.optional.length > 0;

/** Whether a track puts anyone on: a Required or Optional group, or a Leader Choice. Otherwise it takes the whole roster. */
export const putsAnyoneOn = (t: TrackRules): boolean => includesAnyone(t.rules) || t.chooses;

/** Every track of an event with the rules in its spaces, in the event's order. */
export async function eventTrackRules(eventId: string): Promise<TrackRules[]> {
  const tracks = await db
    .select({ id: eventTracks.id })
    .from(eventTracks)
    .where(eq(eventTracks.eventId, eventId))
    .orderBy(eventTracks.position, eventTracks.createdAt)
    .limit(EVENT_LIMITS.tracks);
  if (tracks.length === 0) return [];
  const ids = tracks.map((t) => t.id);
  const choosing = await db.execute<{ id: string }>(sql`
    select t.id::text as id from ${eventTracks} t
     where t.id in (${sql.join(
       ids.map((id) => sql`${id}::uuid`),
       sql`, `,
     )})
       and (exists (select 1 from ${eventTrackLeaders} l where l.track_id = t.id)
            or exists (select 1 from ${eventLeaderChoices} c where c.track_id = t.id))`);
  const chooses = new Set(choosing.rows.map((r) => r.id));
  const leaderRows = await db
    .select({ trackId: eventTrackLeaders.trackId, email: eventTrackLeaders.email })
    .from(eventTrackLeaders)
    .where(inArray(eventTrackLeaders.trackId, ids))
    .limit(EVENT_LIMITS.trackLeaders * EVENT_LIMITS.tracks);
  const leaders = new Map<string, string[]>();
  for (const r of leaderRows) leaders.set(r.trackId, [...(leaders.get(r.trackId) ?? []), r.email]);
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
  // A track's Required Teams is one more Required group: everyone who is, or reports up to, any of its heads.
  const teams = await db
    .select({ trackId: eventTrackTeams.trackId, email: eventTrackTeams.email })
    .from(eventTrackTeams)
    .where(inArray(eventTrackTeams.trackId, ids))
    .limit(EVENT_LIMITS.trackTeams * EVENT_LIMITS.tracks);
  const heads = new Map<string, string[]>();
  for (const r of teams) heads.set(r.trackId, [...(heads.get(r.trackId) ?? []), r.email]);
  for (const [trackId, values] of heads)
    byTrack.get(trackId)?.required.push({ match: "any", rules: [{ id: "teams", field: "reportsUpTo", operator: "is_or_under", values }] });
  return tracks.map((t) => ({ trackId: t.id, rules: byTrack.get(t.id)!, chooses: chooses.has(t.id), leaders: leaders.get(t.id) ?? [] }));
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

/** The choice a leader saved for `email` on a track, or null for none. */
export const choiceOn = (trackId: string, email: SQL): SQL =>
  sql`(select c.choice from ${eventLeaderChoices} c where c.track_id = ${trackId}::uuid and c.email = ${email})`;

/** An employee row a track's Ignored group matches: not invited to it, whatever a leader chose. */
export const ignoredOn = (rules: SpaceRules): SQL => sql`coalesce(${anyOf(rules.ignored)}, false)`;

/** An employee row that is one of a track's leaders, whom it always requires; false for a track with none. */
export function leaderOnTrack(t: Pick<TrackRules, "leaders">): SQL {
  if (t.leaders.length === 0) return sql`false`;
  return sql`(lower(${employees.email}) in (${sql.join(
    t.leaders.map((e) => sql`${e.toLowerCase()}`),
    sql`, `,
  )}))`;
}

/**
 * An employee row a track puts on now: one of its leaders; else by a leader's choice where there is one, by its
 * rules otherwise; never someone it ignores who is not a leader.
 */
function onTrackNow(t: TrackRules): SQL {
  return sql`(${leaderOnTrack(t)} or (${notIgnored(t.rules)} and coalesce(${choiceOn(t.trackId, sql`${employees.email}`)} <> 'no', ${onTrack(t.rules)})))`;
}

/** An employee row a track requires now: one of its leaders, or as `onTrackNow` decides with Required in place of on. */
function requiredNow(t: TrackRules): SQL {
  return sql`(${leaderOnTrack(t)} or (${notIgnored(t.rules)} and coalesce(${choiceOn(t.trackId, sql`${employees.email}`)} = 'required', ${requiredOnTrack(t.rules)})))`;
}

/**
 * Where a track's rules alone place an employee row: `required`, `optional`, `ignored` when an Ignored group
 * matches them, or null when its rules say nothing about them. Use it where `employees` is in the query.
 */
export function ruleStatus(rules: SpaceRules): SQL {
  return sql`(case when coalesce(${anyOf(rules.ignored)}, false) then 'ignored'
                   when coalesce(${anyOf(rules.required)}, false) then 'required'
                   when coalesce(${anyOf(rules.optional)}, false) then 'optional' end)`;
}

/** Whether any of `tracks` puts anyone on the roster. */
export const anyIncludes = (tracks: TrackRules[]): boolean => tracks.some(putsAnyoneOn);

/** An employee row some track puts on the roster. */
export const inScope = (tracks: TrackRules[]): SQL => either(tracks.filter(putsAnyoneOn).map(onTrackNow));

/** Emails some track puts on the roster, as a subquery. */
export const emailsInScope = (tracks: TrackRules[]): SQL => sql`(select ${employees.email} from ${employees} where ${inScope(tracks)})`;

/** Emails some track requires, as a subquery: everyone else the tracks put on is optional. */
export const emailsRequired = (tracks: TrackRules[]): SQL =>
  sql`(select ${employees.email} from ${employees} where ${either(tracks.map(requiredNow))})`;

/** Emails one track puts on, as a subquery. */
export const emailsOnTrack = (t: TrackRules): SQL => sql`(select ${employees.email} from ${employees} where ${onTrackNow(t)})`;

/** Emails one track requires, as a subquery: anyone else it puts on is optional on it. */
export const emailsRequiredOnTrack = (t: TrackRules): SQL => sql`(select ${employees.email} from ${employees} where ${requiredNow(t)})`;
