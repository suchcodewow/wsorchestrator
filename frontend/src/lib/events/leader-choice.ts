/**
 * Leader Choice: beside a track's Required, Optional and Ignored rule groups,
 * people who manage someone, each of whom decides on that track for everyone
 * in their org. Their page (`/leader-choice/[eventId]`) is their org chart
 * from them down, with Required, Optional and No for each person on each of
 * their tracks; saving refreshes the roster, where a choice beats the rules
 * (`roster-spaces.ts`).
 *
 * Each person is decided by the nearest leader above them on that track, read
 * from their `company_chain`, so a leader under another leader owns their own
 * branch, and the one above sees it without changing it. A leader is never in
 * their own org.
 *
 * Someone's slot on a track is decided once a leader chose for it, or the
 * track's rules place them (Required, Optional or Ignored), or event staff
 * picked for the whole person on the roster (added by hand, a space or tracks
 * picked, or taken off), which nobody's choice beats. Anything else is still
 * to decide: what the daily reminders count (`leader-reminders.ts`), and what
 * the page's Unselected only shows. Someone who joins a leader's org later is
 * to decide at once, since none of this is stored but the choices.
 */

import "server-only";

import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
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
import { refreshRoster } from "@/lib/events/roster";
import { choiceOn, eventTrackRules, ruleStatus, type TrackRules } from "@/lib/events/roster-spaces";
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
              and not ${setByStaff(eventId)})`;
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
      name: sql<
        string | null
      >`(select nullif(e.full_name, '') from ${employees} e where e.email = ${eventTrackLeaders.email} order by e.active desc limit 1)`,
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
  /** Whether this leader decides it: the nearest leader above them. */
  decides: boolean;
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
 * order, a page at a time. With `unselected`, only those who have, or have anyone below them with, a track the
 * leader still has to decide.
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
  const slots = tracks.map(
    (t, i) => sql`jsonb_build_object('choice', ${choiceOn(t.trackId, sql`${employees.email}`)}, 'rule', ${ruleStatus(t.rules)},
                                     'owner', ${ownerOn(t.trackId)}) as ${sql.raw(`slot_${i}`)}`,
  );
  const below = placeIn(sql`${employees.email}`, sql`p.chain`);
  const { rows } = await db.execute<Record<string, unknown>>(sql`
    with pending as (
      select ${employees.email} as email, ${employees.companyChain} as chain from ${employees}
       where ${employees.active} and ${pendingMine}
    )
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
           ? sql`and (exists (select 1 from pending p where p.email = ${employees.email}) or exists (select 1 from pending p where ${below} > 0))`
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
      const slot = r[`slot_${i}`] as { choice: LeaderChoice | null; rule: RosterSpace | null; owner: string | null };
      const decides = slot.owner === me;
      return {
        trackId: t.trackId,
        choice: slot.choice,
        rule: slot.rule,
        decides,
        decidedBy: decides ? null : slot.owner ? (ownerNames.get(slot.owner) ?? slot.owner) : null,
      };
    }),
  }));
  return { ok: true, page: toPage(out, page) };
}

export const leaderChoicesSchema = z
  .object({
    choices: z
      .array(
        z
          .object({
            email: z.string().trim().toLowerCase().email().max(320),
            trackId: z.string().uuid(),
            /** Null takes a choice back, leaving the track's rules to decide. */
            choice: z.enum(LEADER_CHOICES).nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(EVENT_LIMITS.leaderChoices),
  })
  .strict();

export type LeaderChoiceInput = z.infer<typeof leaderChoicesSchema>["choices"];

export type SaveChoicesError = "not_found" | "not_leader" | "complete" | "unknown_track" | "not_yours";

export const SAVE_CHOICES_STATUS_FOR: Record<SaveChoicesError, number> = {
  not_found: 404,
  not_leader: 403,
  complete: 409,
  unknown_track: 400,
  not_yours: 403,
};

/**
 * Saves a leader's choices, each for someone they decide on one of their tracks, then refreshes the roster so
 * they take effect. Nothing is saved if any is not theirs to make: `emails` names those.
 */
export async function saveLeaderChoices(
  eventId: string,
  email: string,
  actorId: string,
  choices: LeaderChoiceInput,
): Promise<{ ok: true; saved: number; cleared: number; pending: number } | { ok: false; error: SaveChoicesError; emails?: string[] }> {
  const me = lower(email);
  const [event] = await db.select({ name: events.name, status: events.status }).from(events).where(eq(events.id, eventId));
  if (!event) return { ok: false, error: "not_found" };
  noteAudit({ target: eventId, targetLabel: event.name });
  if (event.status !== "active") return { ok: false, error: "complete" };
  const tracks = await leaderTracks(eventId, me);
  if (tracks.length === 0) return { ok: false, error: "not_leader" };
  const index = new Map(tracks.map((t, i) => [t.trackId, i]));
  if (choices.some((c) => !index.has(c.trackId))) return { ok: false, error: "unknown_track" };

  // The last of two for one person and track is the one that counts.
  const byKey = new Map(choices.map((c) => [`${c.trackId} ${c.email}`, c]));
  const wanted = [...byKey.values()];
  const people = [...new Set(wanted.map((c) => c.email))];
  const owned = tracks.map((t, i) => sql`${ownerOn(t.trackId)} = ${me} as ${sql.raw(`mine_${i}`)}`);
  const { rows } = await db.execute<Record<string, unknown>>(sql`
    select ${employees.email} as email, ${setByStaff(eventId)} as set_by_staff, ${sql.join(owned, sql`, `)}
      from ${employees}
     where ${employees.active} and ${inArray(employees.email, people)}`);
  const found = new Map(rows.map((r) => [r.email as string, r]));
  const refused = wanted.filter((c) => {
    const r = found.get(c.email);
    return !r || r.set_by_staff === true || r[`mine_${index.get(c.trackId)}`] !== true;
  });
  if (refused.length > 0) return { ok: false, error: "not_yours", emails: [...new Set(refused.map((c) => c.email))].slice(0, PAGE_SIZE) };

  const set = wanted.filter((c): c is typeof c & { choice: LeaderChoice } => c.choice !== null);
  const clear = wanted.filter((c) => c.choice === null);
  await db.transaction(async (tx) => {
    if (set.length > 0)
      await tx
        .insert(eventLeaderChoices)
        .values(set.map((c) => ({ eventId, trackId: c.trackId, email: c.email, choice: c.choice, leaderEmail: me, decidedBy: actorId })))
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
  await refreshRoster(eventId);
  const summary = await leaderSummary(eventId, me);
  noteAudit({
    detail: {
      leader: me,
      saved: set.length,
      cleared: clear.length,
      choices: wanted.slice(0, 50).map((c) => ({ email: c.email, track: c.trackId, choice: c.choice })),
    },
  });
  return { ok: true, saved: set.length, cleared: clear.length, pending: summary?.pending ?? 0 };
}

export type LeaderAwaiting = { email: string; fullName: string; people: number };

/** Each leader on an event with anyone still to decide, and how many people, most first; at most a page of them. */
export async function leadersAwaiting(eventId: string): Promise<LeaderAwaiting[]> {
  const tracks = (await eventTrackRules(eventId)).filter((t) => t.chooses);
  if (tracks.length === 0) return [];
  const slots = tracks.map(
    (t) => sql`select ${ownerOn(t.trackId)} as leader, ${employees.email} as email from ${employees}
                where ${employees.active} and ${undecidedOn(eventId, t)}`,
  );
  const { rows } = await db.execute<{ email: string; full_name: string | null; people: number }>(sql`
    select s.leader as email, (select nullif(e.full_name, '') from ${employees} e where e.email = s.leader order by e.active desc limit 1) as full_name,
           count(distinct s.email)::int as people
      from (${sql.join(slots, sql` union all `)}) s
     group by s.leader
     order by people desc, s.leader
     limit ${PAGE_SIZE}`);
  return rows.map((r) => ({ email: r.email, fullName: r.full_name || r.email, people: r.people }));
}
