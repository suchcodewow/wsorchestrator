/**
 * Leader Choice: beside a track's Required, Optional and Ignored rule groups,
 * people who manage someone, each of whom decides on that track for everyone
 * in their org. Their page (`/leader-choice/[eventId]`) is their org chart
 * from them down, with Required, Optional and No for each person on each of
 * their tracks; saving refreshes the roster, where a choice beats the
 * Required and Optional rules (`roster-spaces.ts`). Whom a track's Ignored
 * rules match is not invited to it: no leader chooses for them there.
 *
 * Each person is decided by the nearest leader above them on that track, read
 * from their `company_chain`, so a leader under another leader owns their own
 * branch, and the one above sees it without changing it. A leader is never in
 * their own org. A track's own leaders are required on it, so nobody chooses
 * for them there.
 *
 * Someone's slot on a track is decided once a leader chose for it, or the
 * track's rules place them (Required, Optional or Ignored), or event staff
 * picked for the whole person on the roster (added by hand, a space or tracks
 * picked, or taken off), which nobody's choice beats. Anything else is still
 * to decide: what the daily reminders count (`leader-reminders.ts`), for
 * whoever decides it. The page's Unselected only shows anyone in a leader's
 * org still to decide by anyone, a nearer leader's branch included. Someone who joins a leader's org later is
 * to decide at once, since none of this is stored but the choices.
 */

import "server-only";

import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { employeeName } from "@/lib/employee-name";
import { db } from "@/db";
import {
  EVENT_LIMITS,
  LEADER_CHOICES,
  employees,
  eventLeaderChoices,
  eventRoster,
  eventTrackLeaders,
  eventTracks,
  events,
  type EventStatus,
  type LeaderChoice,
  type RosterSpace,
} from "@/db/schema";
import { noteAudit } from "@/lib/audit-context";
import { eventLevelFor } from "@/lib/events/access";
import { atLeast } from "@/lib/events/levels";
import { refreshRoster } from "@/lib/events/roster";
import { withRosterHistory } from "@/lib/events/roster-history";
import { choiceOn, eventTrackRules, ignoredOn, leaderOnTrack, ruleStatus, type TrackRules } from "@/lib/events/roster-spaces";
import { PAGE_SIZE, pageWindow, toPage, type Page } from "@/lib/paging";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const lower = (email: string) => email.trim().toLowerCase();

/** Where `who` sits in `chain`, `;`-joined from a manager up: 0 when they are not in it. */
const placeIn = (who: SQL, chain: SQL): SQL => sql`position(';' || ${who} || ';' in ';' || coalesce(${chain}, '') || ';')`;

/** The track's leader nearest above an employee row, or null for none. Use it where `employees` is in the query. */
export function ownerOn(trackId: string): SQL {
  const place = placeIn(sql`l.email`, sql`${employees.companyChain}`);
  return sql`(select l.email from ${eventTrackLeaders} l where l.track_id = ${trackId}::uuid and ${place} > 0 order by ${place} limit 1)`;
}

/** Whether event staff picked for an employee row on the roster by hand, which no leader's choice beats. */
function setByStaff(eventId: string): SQL {
  return sql`exists (select 1 from ${eventRoster} r where r.event_id = ${eventId} and r.email = ${employees.email}
                       and (r.source = 'added' or r.attendance_pinned or r.tracks_pinned or r.excluded))`;
}

/** An employee row still to decide on a track: someone's to decide (`leader`'s, when given), and nothing decides it yet. */
function undecidedOn(eventId: string, t: TrackRules, leader?: string): SQL {
  const owner = leader ? sql`${ownerOn(t.trackId)} = ${leader}` : sql`${ownerOn(t.trackId)} is not null`;
  return sql`(${owner} and ${choiceOn(t.trackId, sql`${employees.email}`)} is null and ${ruleStatus(t.rules)} is null
              and not ${leaderOnTrack(t)} and not ${setByStaff(eventId)})`;
}

/** Whether a leader may choose for an employee row on a track: it invites them, and they are not one of its leaders, who are required on it. */
function choosableOn(t: TrackRules): SQL {
  return sql`(not ${ignoredOn(t.rules)} and not ${leaderOnTrack(t)})`;
}

const either = (conditions: SQL[]): SQL => (conditions.length === 0 ? sql`false` : sql`(${sql.join(conditions, sql` or `)})`);

/** Whom a Leader Choice can name: someone still at the company with someone still at it reporting to them. */
const managesSomeone = sql`exists (select 1 from ${employees} d where d.reports_to_email = ${employees.email} and d.active)`;

/** Of `emails`, those who may be a Leader Choice leader. */
export async function managersAmong(emails: string[]): Promise<Set<string>> {
  const wanted = [...new Set(emails.map(lower))];
  if (wanted.length === 0) return new Set();
  const rows = await db
    .selectDistinct({ email: employees.email })
    .from(employees)
    .where(and(inArray(employees.email, wanted), eq(employees.active, true), managesSomeone));
  return new Set(rows.map((r) => r.email));
}

/** Each of `trackIds`' leaders with their names, in name order; a track with none has an empty list. */
export async function trackLeadersOf(trackIds: string[]): Promise<Map<string, { email: string; name: string | null }[]>> {
  const out = new Map(trackIds.map((id) => [id, [] as { email: string; name: string | null }[]]));
  if (trackIds.length === 0) return out;
  const rows = await db
    .select({
      trackId: eventTrackLeaders.trackId,
      email: eventTrackLeaders.email,
      name: sql<string | null>`${employeeName(sql`event_track_leaders.email`)}`,
    })
    .from(eventTrackLeaders)
    .where(inArray(eventTrackLeaders.trackId, trackIds))
    .orderBy(eventTrackLeaders.email)
    .limit(EVENT_LIMITS.trackLeaders * EVENT_LIMITS.tracks);
  for (const r of rows) out.get(r.trackId)?.push({ email: r.email, name: r.name });
  for (const list of out.values()) list.sort((a, b) => (a.name ?? a.email).localeCompare(b.name ?? b.email));
  return out;
}

/** Makes `emails` exactly a track's leaders, keeping who first added each one still there. */
export async function setTrackLeaders(tx: Tx, trackId: string, emails: string[], actorId: string): Promise<void> {
  const wanted = [...new Set(emails.map(lower))];
  const before = await tx
    .select({ email: eventTrackLeaders.email })
    .from(eventTrackLeaders)
    .where(eq(eventTrackLeaders.trackId, trackId))
    .limit(EVENT_LIMITS.trackLeaders);
  const had = new Set(before.map((r) => r.email));
  const gone = [...had].filter((e) => !wanted.includes(e));
  if (gone.length > 0)
    await tx.delete(eventTrackLeaders).where(and(eq(eventTrackLeaders.trackId, trackId), inArray(eventTrackLeaders.email, gone)));
  const added = wanted.filter((e) => !had.has(e));
  if (added.length > 0) await tx.insert(eventTrackLeaders).values(added.map((email) => ({ trackId, email, addedBy: actorId })));
}

/** The tracks of an event `email` is a leader on, with their rules, in the event's order. */
async function leaderTracks(eventId: string, email: string): Promise<(TrackRules & { name: string })[]> {
  const mine = await db
    .select({ id: eventTracks.id, name: eventTracks.name })
    .from(eventTrackLeaders)
    .innerJoin(eventTracks, eq(eventTracks.id, eventTrackLeaders.trackId))
    .where(and(eq(eventTracks.eventId, eventId), eq(eventTrackLeaders.email, lower(email))))
    .limit(EVENT_LIMITS.tracks);
  if (mine.length === 0) return [];
  const names = new Map(mine.map((t) => [t.id, t.name]));
  return (await eventTrackRules(eventId)).filter((t) => names.has(t.trackId)).map((t) => ({ ...t, name: names.get(t.trackId)! }));
}

/** Whether `email` is an active employee somewhere in `leader`'s org, at any depth: someone a leader may hand their list to. */
async function inOrgOf(leader: string, email: string): Promise<boolean> {
  const [row] = await db
    .select({ email: employees.email })
    .from(employees)
    .where(and(eq(employees.email, email), eq(employees.active, true), sql`${placeIn(sql`${leader}`, sql`${employees.companyChain}`)} > 0`))
    .limit(1);
  return Boolean(row);
}

/**
 * Whose Leader Choice the caller works in: their own, or the leader's named by `as` when the caller has Edit on the
 * event, so staff can choose for a leader who has not, or sits in that leader's org, so a leader can hand their list
 * to anyone below them by sharing its link. Null when `as` is named and the caller may not, or the caller is not a
 * leader on it.
 */
export async function actingLeader(
  caller: { access: Parameters<typeof eventLevelFor>[0]["access"]; email: string | null },
  eventId: string,
  as: string | null | undefined,
): Promise<string | null> {
  const asked = as?.trim().toLowerCase();
  if (asked && asked !== caller.email?.toLowerCase()) {
    const level = await eventLevelFor(caller, eventId);
    if (level && atLeast(level, "edit")) return asked;
    return caller.email && (await inOrgOf(asked, lower(caller.email))) ? asked : null;
  }
  return caller.email ? lower(caller.email) : null;
}

/** Whether `email` is a leader on any track of the event: who may open its Leader Choice page. */
export async function isEventLeader(eventId: string, email: string | null | undefined): Promise<boolean> {
  if (!email) return false;
  const [row] = await db
    .select({ trackId: eventTrackLeaders.trackId })
    .from(eventTrackLeaders)
    .innerJoin(eventTracks, eq(eventTracks.id, eventTrackLeaders.trackId))
    .where(and(eq(eventTracks.eventId, eventId), eq(eventTrackLeaders.email, lower(email))))
    .limit(1);
  return Boolean(row);
}

export type LeaderSummary = {
  eventId: string;
  eventName: string;
  status: EventStatus;
  startDate: string;
  leader: { email: string; fullName: string; title: string };
  /** The tracks they decide on, in the event's order. */
  tracks: { id: string; name: string }[];
  /** People in their org with a track still to decide. */
  pending: number;
};

/** What a leader's page opens with, or null when they are not a leader on the event. */
export async function leaderSummary(eventId: string, email: string): Promise<LeaderSummary | null> {
  const me = lower(email);
  const [event] = await db
    .select({ name: events.name, status: events.status, startDate: events.startDate })
    .from(events)
    .where(eq(events.id, eventId));
  if (!event) return null;
  const tracks = await leaderTracks(eventId, me);
  if (tracks.length === 0) return null;
  const [person] = await db
    .select({ fullName: employees.fullName, title: employees.title })
    .from(employees)
    .where(eq(employees.email, me))
    .orderBy(sql`${employees.active} desc`)
    .limit(1);
  const [{ pending }] = (
    await db.execute<{ pending: number }>(sql`
      select count(*)::int as pending from ${employees}
       where ${employees.active} and ${either(tracks.map((t) => undecidedOn(eventId, t, me)))}`)
  ).rows as [{ pending: number }];
  return {
    eventId,
    eventName: event.name,
    status: event.status,
    startDate: event.startDate,
    leader: { email: me, fullName: person?.fullName || me, title: person?.title ?? "" },
    tracks: tracks.map((t) => ({ id: t.trackId, name: t.name })),
    pending,
  };
}

/** One person's place on one of the leader's tracks. */
export type LeaderSlot = {
  trackId: string;
  /** The choice saved for them on it, by whichever leader; null for none. */
  choice: LeaderChoice | null;
  /** Where the track's rules alone put them; null when they say nothing. */
  rule: RosterSpace | null;
  /** Whether this leader decides it: the nearest leader above them, on a track that invites them. */
  decides: boolean;
  /** False when the track's Ignored rules match them: they are not invited to it, and nobody chooses for them there. */
  invited: boolean;
  /** One of the track's own leaders, so required on it whatever anyone chooses. */
  leads: boolean;
  /** Whether this leader decides for anyone below them on it: whom choosing for their whole team reaches. */
  decidesBelow: boolean;
  /** The nearer leader who decides it instead, by name; null when this leader does. */
  decidedBy: string | null;
};

export type LeaderOrgRow = {
  email: string;
  fullName: string;
  title: string;
  /** Their own direct reports, still at the company: a manager the page can open. */
  reports: number;
  /** Whether they have a track this leader still has to decide. */
  pending: boolean;
  /** How many below them have one. */
  pendingBelow: number;
  /** Event staff picked for them on the roster by hand, which no leader's choice beats. */
  setByStaff: boolean;
  slots: LeaderSlot[];
};

export type LeaderOrgError = "not_leader" | "not_in_org";

/**
 * One level of a leader's org chart: the direct reports of `under`, the leader or anyone in their org, in name
 * order, a page at a time. With `unselected`, only those who have, or have anyone below them with, a track still
 * to decide, by this leader or a nearer one.
 */
export async function leaderOrg(
  eventId: string,
  email: string,
  under: string,
  unselected: boolean,
  page: number,
): Promise<{ ok: true; page: Page<LeaderOrgRow> } | { ok: false; error: LeaderOrgError }> {
  const me = lower(email);
  const root = lower(under);
  const tracks = await leaderTracks(eventId, me);
  if (tracks.length === 0) return { ok: false, error: "not_leader" };
  if (root !== me) {
    const [inOrg] = await db
      .select({ email: employees.email })
      .from(employees)
      .where(and(eq(employees.email, root), eq(employees.active, true), sql`${placeIn(sql`${me}`, sql`${employees.companyChain}`)} > 0`))
      .limit(1);
    if (!inOrg) return { ok: false, error: "not_in_org" };
  }

  const { limit, offset } = pageWindow(page);
  const pendingMine = either(tracks.map((t) => undecidedOn(eventId, t, me)));
  // Everyone here is in this leader's org, so anyone some leader still has to decide is theirs or a nearer leader's.
  const pendingAny = either(tracks.map((t) => undecidedOn(eventId, t)));
  const slots = tracks.map(
    (t, i) => sql`jsonb_build_object('choice', ${choiceOn(t.trackId, sql`${employees.email}`)}, 'rule', ${ruleStatus(t.rules)},
                                     'owner', ${ownerOn(t.trackId)}, 'leads', ${leaderOnTrack(t)},
                                     'below', exists (select 1 from ${sql.raw(`mine_${i}`)} m where ${placeIn(sql`${employees.email}`, sql`m.chain`)} > 0))
              as ${sql.raw(`slot_${i}`)}`,
  );
  // Per track, whom this leader decides there and the track invites: what choosing for a whole team can reach.
  const mine = tracks.map(
    (t, i) => sql`, ${sql.raw(`mine_${i}`)} as (
      select ${employees.companyChain} as chain from ${employees}
       where ${employees.active} and ${ownerOn(t.trackId)} = ${me} and ${choosableOn(t)})`,
  );
  const below = placeIn(sql`${employees.email}`, sql`p.chain`);
  const { rows } = await db.execute<Record<string, unknown>>(sql`
    with pending as (
      select ${employees.email} as email, ${employees.companyChain} as chain from ${employees}
       where ${employees.active} and ${pendingMine}
    ), waiting as (
      select ${employees.email} as email, ${employees.companyChain} as chain from ${employees}
       where ${employees.active} and ${pendingAny}
    )${sql.join(mine, sql``)}
    select ${employees.email} as email, ${employees.fullName} as full_name, ${employees.title} as title,
           (select count(*)::int from ${employees} d where d.reports_to_email = ${employees.email} and d.active) as reports,
           exists (select 1 from pending p where p.email = ${employees.email}) as pending,
           (select count(*)::int from pending p where ${below} > 0) as pending_below,
           ${setByStaff(eventId)} as set_by_staff,
           ${sql.join(slots, sql`, `)}
      from ${employees}
     where ${employees.active} and ${employees.reportsToEmail} = ${root}
       ${
         unselected
           ? sql`and (exists (select 1 from waiting p where p.email = ${employees.email}) or exists (select 1 from waiting p where ${below} > 0))`
           : sql``
       }
     order by lower(${employees.fullName}), ${employees.email}
     limit ${limit} offset ${offset}`);

  const owners = new Set<string>();
  for (const r of rows)
    for (const i of tracks.keys()) {
      const owner = (r[`slot_${i}`] as { owner: string | null }).owner;
      if (owner && owner !== me) owners.add(owner);
    }
  const ownerNames = new Map<string, string>();
  if (owners.size > 0) {
    const named = await db
      .select({ email: employees.email, fullName: employees.fullName })
      .from(employees)
      .where(inArray(employees.email, [...owners]));
    for (const n of named) ownerNames.set(n.email, n.fullName || n.email);
  }

  const out: LeaderOrgRow[] = rows.map((r) => ({
    email: r.email as string,
    fullName: (r.full_name as string) || (r.email as string),
    title: r.title as string,
    reports: r.reports as number,
    pending: r.pending as boolean,
    pendingBelow: r.pending_below as number,
    setByStaff: r.set_by_staff as boolean,
    slots: tracks.map((t, i) => {
      const slot = r[`slot_${i}`] as {
        choice: LeaderChoice | null;
        rule: RosterSpace | null;
        owner: string | null;
        leads: boolean;
        below: boolean;
      };
      const invited = slot.leads || slot.rule !== "ignored";
      const decides = invited && !slot.leads && slot.owner === me;
      return {
        trackId: t.trackId,
        choice: slot.leads ? null : slot.choice,
        rule: slot.leads ? "required" : slot.rule,
        decides,
        invited,
        leads: slot.leads,
        decidesBelow: slot.below,
        decidedBy: slot.owner && slot.owner !== me ? (ownerNames.get(slot.owner) ?? slot.owner) : null,
      };
    }),
  }));
  return { ok: true, page: toPage(out, page) };
}

const choiceValue = z.enum(LEADER_CHOICES);

export const leaderChoicesSchema = z
  .object({
    /** One person on one track each; applied after `below`, so they beat it. */
    choices: z
      .array(
        z
          .object({
            email: z.string().trim().toLowerCase().email().max(320),
            trackId: z.string().uuid(),
            /** Null takes a choice back, leaving the track's rules to decide. */
            choice: choiceValue.nullable(),
          })
          .strict(),
      )
      .max(EVENT_LIMITS.leaderChoices)
      .default([]),
    /**
     * Everyone below `under` on a track that the leader decides, in order, a later one beating an earlier; `under`
     * as the leader themselves is everyone they decide on it.
     */
    below: z
      .array(
        z
          .object({
            under: z.string().trim().toLowerCase().email().max(320),
            trackId: z.string().uuid(),
            choice: choiceValue,
            /** Reaches only those still to decide on the track, leaving anyone with a choice or a rule as they are. */
            unselected: z.boolean().optional(),
          })
          .strict(),
      )
      .max(EVENT_LIMITS.belowChoices)
      .default([]),
    /**
     * Each track's choices put on another, in order, after `below` and before `choices`: everyone the leader decides
     * on `to` and its rules do not ignore gets what `from` holds for them, including what this same save sets there.
     * Someone `below` also picks for on `to` keeps that pick.
     */
    copy: z
      .array(
        z
          .object({ from: z.string().uuid(), to: z.string().uuid() })
          .strict()
          .refine((c) => c.from !== c.to, "a track cannot be copied onto itself"),
      )
      .max(EVENT_LIMITS.tracks)
      .default([]),
    /** Says what saving would do, and saves nothing. */
    dryRun: z.boolean().default(false),
  })
  .strict()
  .refine((b) => b.choices.length + b.below.length + b.copy.length > 0, "nothing to save");

export type LeaderChoicesInput = z.infer<typeof leaderChoicesSchema>;

export type SaveChoicesError = "not_found" | "not_leader" | "complete" | "unknown_track" | "not_yours";

export const SAVE_CHOICES_STATUS_FOR: Record<SaveChoicesError, number> = {
  not_found: 404,
  not_leader: 403,
  complete: 409,
  unknown_track: 400,
  not_yours: 403,
};

export type SaveChoicesResult = {
  ok: true;
  dryRun: boolean;
  /** People with a choice saved or taken back, across the tracks. */
  people: number;
  saved: number;
  cleared: number;
  /** People in the leader's org still to decide afterwards; as things stand, on a dry run. */
  pending: number;
};

/** How many rows go in one insert. */
const INSERT_CHUNK = 1_000;

/**
 * Saves a leader's choices, then refreshes the roster so they take effect. `below` comes first, each for everyone
 * below someone on a track whom the leader decides there, the track invites and event staff did not pick for by
 * hand; then `copy`, each putting one track's choices on another for everyone the leader decides on the second (who
 * is not invited to the first, or has nothing on it, gets nothing); then `choices`,
 * each for one person, which beat it. Nothing is saved if any of `choices` is not theirs to make: `emails` names
 * those.
 */
export async function saveLeaderChoices(
  eventId: string,
  email: string,
  actorId: string,
  input: Pick<LeaderChoicesInput, "choices"> & Partial<Pick<LeaderChoicesInput, "below" | "copy" | "dryRun">>,
): Promise<SaveChoicesResult | { ok: false; error: SaveChoicesError; emails?: string[] }> {
  const me = lower(email);
  const below = input.below ?? [];
  const copies = input.copy ?? [];
  const dryRun = input.dryRun ?? false;
  const [event] = await db.select({ name: events.name, status: events.status }).from(events).where(eq(events.id, eventId));
  if (!event) return { ok: false, error: "not_found" };
  noteAudit({ target: eventId, targetLabel: event.name });
  if (event.status !== "active") return { ok: false, error: "complete" };
  const tracks = await leaderTracks(eventId, me);
  if (tracks.length === 0) return { ok: false, error: "not_leader" };
  const index = new Map(tracks.map((t, i) => [t.trackId, i]));
  if ([...input.choices, ...below].some((c) => !index.has(c.trackId))) return { ok: false, error: "unknown_track" };
  if (copies.some((c) => !index.has(c.from) || !index.has(c.to))) return { ok: false, error: "unknown_track" };

  // Each person and track ends with the last choice made for them.
  const final = new Map<string, { email: string; trackId: string; choice: LeaderChoice | null }>();
  for (const op of below) {
    const t = tracks[index.get(op.trackId)!]!;
    const { rows } = await db.execute<{ email: string }>(sql`
      select ${employees.email} as email from ${employees}
       where ${employees.active} and ${ownerOn(t.trackId)} = ${me} and ${choosableOn(t)} and not ${setByStaff(eventId)}
         ${op.unselected ? sql`and ${undecidedOn(eventId, t, me)}` : sql``}
         and ${placeIn(sql`${op.under}`, sql`${employees.companyChain}`)} > 0`);
    for (const r of rows) final.set(`${op.trackId} ${r.email}`, { email: r.email, trackId: op.trackId, choice: op.choice });
  }

  // What this save sets one person to on a track, which a copy from that track reads before anything is saved.
  const explicit = new Map(input.choices.map((c) => [`${c.trackId} ${c.email}`, c.choice]));
  // A team picked for on a track beats a copy onto it, whichever came first.
  const belowKeys = new Set(final.keys());
  for (const c of copies) {
    const source = tracks[index.get(c.from)!]!;
    const target = tracks[index.get(c.to)!]!;
    const named = [...final.values(), ...input.choices].filter((f) => f.trackId === c.from).map((f) => f.email);
    const { rows } = await db.execute<{ email: string; choice: LeaderChoice | null; rule: string | null }>(sql`
      select ${employees.email} as email, ${choiceOn(c.from, sql`${employees.email}`)} as choice, ${ruleStatus(source.rules)} as rule
        from ${employees}
       where ${employees.active} and ${ownerOn(c.to)} = ${me} and ${choosableOn(target)} and not ${setByStaff(eventId)}
         and (${choiceOn(c.from, sql`${employees.email}`)} is not null or ${ruleStatus(source.rules)} in ('required', 'optional')
              ${named.length > 0 ? sql`or ${inArray(employees.email, [...new Set(named)])}` : sql``})`);
    for (const r of rows) {
      const key = `${c.from} ${r.email}`;
      // This save's own choice for them wins, then what it set for a whole team, then what is saved, then the rules.
      const pending = explicit.has(key) ? explicit.get(key) : final.get(key)?.choice;
      const rule = r.rule === "required" || r.rule === "optional" ? r.rule : null;
      const value = (pending !== undefined ? pending : r.choice) ?? rule;
      if (value && !belowKeys.has(`${c.to} ${r.email}`)) final.set(`${c.to} ${r.email}`, { email: r.email, trackId: c.to, choice: value });
    }
  }

  const people = [...new Set(input.choices.map((c) => c.email))];
  if (people.length > 0) {
    const owned = tracks.map((t, i) => sql`(${ownerOn(t.trackId)} = ${me} and ${choosableOn(t)}) as ${sql.raw(`mine_${i}`)}`);
    const { rows } = await db.execute<Record<string, unknown>>(sql`
      select ${employees.email} as email, ${setByStaff(eventId)} as set_by_staff, ${sql.join(owned, sql`, `)}
        from ${employees}
       where ${employees.active} and ${inArray(employees.email, people)}`);
    const found = new Map(rows.map((r) => [r.email as string, r]));
    const refused = input.choices.filter((c) => {
      const r = found.get(c.email);
      return !r || r.set_by_staff === true || r[`mine_${index.get(c.trackId)}`] !== true;
    });
    if (refused.length > 0) return { ok: false, error: "not_yours", emails: [...new Set(refused.map((c) => c.email))].slice(0, PAGE_SIZE) };
    for (const c of input.choices) final.set(`${c.trackId} ${c.email}`, c);
  }

  const wanted = [...final.values()];
  const set = wanted.filter((c): c is typeof c & { choice: LeaderChoice } => c.choice !== null);
  const clear = wanted.filter((c) => c.choice === null);
  const touched = new Set(wanted.map((c) => c.email)).size;
  if (dryRun) {
    const summary = await leaderSummary(eventId, me);
    return { ok: true, dryRun, people: touched, saved: set.length, cleared: clear.length, pending: summary?.pending ?? 0 };
  }

  // Written down around the save and the refresh both, so each person's history says the choice moved them.
  await withRosterHistory(eventId, "leader", null, async () => {
    await db.transaction(async (tx) => {
      for (let i = 0; i < set.length; i += INSERT_CHUNK)
        await tx
          .insert(eventLeaderChoices)
          .values(
            set
              .slice(i, i + INSERT_CHUNK)
              .map((c) => ({ eventId, trackId: c.trackId, email: c.email, choice: c.choice, leaderEmail: me, decidedBy: actorId })),
          )
          .onConflictDoUpdate({
            target: [eventLeaderChoices.trackId, eventLeaderChoices.email],
            set: {
              choice: sql`excluded.choice`,
              leaderEmail: sql`excluded.leader_email`,
              decidedBy: sql`excluded.decided_by`,
              decidedAt: sql`now()`,
            },
          });
      for (const c of clear)
        await tx.delete(eventLeaderChoices).where(and(eq(eventLeaderChoices.trackId, c.trackId), eq(eventLeaderChoices.email, c.email)));
    });
    await refreshRoster(eventId, null);
  });
  const summary = await leaderSummary(eventId, me);
  noteAudit({
    detail: {
      leader: me,
      people: touched,
      saved: set.length,
      cleared: clear.length,
      below: below.map((b) => ({ under: b.under, track: b.trackId, choice: b.choice, unselected: b.unselected ?? false })),
      copy: copies.map((c) => ({ from: c.from, to: c.to })),
      choices: input.choices.slice(0, 50).map((c) => ({ email: c.email, track: c.trackId, choice: c.choice })),
    },
  });
  return { ok: true, dryRun, people: touched, saved: set.length, cleared: clear.length, pending: summary?.pending ?? 0 };
}

export type LeaderAwaiting = { email: string; fullName: string; people: number };

/** Each leader on an event and how many people are still to decide, most first, those with none last; at most a page of them. */
export async function leadersAwaiting(eventId: string): Promise<LeaderAwaiting[]> {
  const tracks = (await eventTrackRules(eventId)).filter((t) => t.chooses);
  if (tracks.length === 0) return [];
  const slots = tracks.map(
    (t) => sql`select ${ownerOn(t.trackId)} as leader, ${employees.email} as email from ${employees}
                where ${employees.active} and ${undecidedOn(eventId, t)}`,
  );
  const { rows } = await db.execute<{ email: string; full_name: string | null; people: number }>(sql`
    select l.email, ${employeeName(sql`l.email`)} as full_name, count(distinct s.email)::int as people
      from (select ${eventTrackLeaders.email} as email from ${eventTrackLeaders}
             where ${inArray(
               eventTrackLeaders.trackId,
               tracks.map((t) => t.trackId),
             )}
            union select leader from (${sql.join(slots, sql` union all `)}) u(leader, email)) l
      left join (${sql.join(slots, sql` union all `)}) s on s.leader = l.email
     group by l.email
     order by people desc, l.email
     limit ${PAGE_SIZE}`);
  return rows.map((r) => ({ email: r.email, fullName: r.full_name || r.email, people: r.people }));
}
