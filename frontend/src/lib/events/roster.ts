/**
 * Who is in scope to attend an event: everyone its Required and Optional rule
 * groups match on the HiBob employee list and no Ignored group does, as of the
 * last refresh (`roster-spaces.ts`), and anyone added by hand, employee or
 * outside guest. Refreshing adds whoever the rules now put on and drops whoever
 * they no longer do, except anyone added by hand; someone taken off by hand
 * stays off.
 *
 * Each person is required or optional: required if a Required group matches
 * them, optional if only an Optional one does, or whichever was picked for them
 * by hand. A required person who declines gives a reason.
 *
 * Each person attends some of the event's tracks: those whose own rule group
 * they match, or every track without one, unless their tracks were picked by
 * hand.
 */

import "server-only";

import { and, eq, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import {
  EVENT_LIMITS,
  SCHEDULE_LIMITS,
  SURVEY_LIMITS,
  employees,
  eventRoster,
  eventRosterGroups,
  eventRosterTracks,
  eventRsvpResponses,
  eventRuleGroups,
  eventTracks,
  events,
  type RosterAttendance,
  type RosterSource,
} from "@/db/schema";
import { noteAudit } from "@/lib/audit-context";
import {
  emailsInScope,
  emailsMatching,
  idsOf,
  includesAnyone,
  inScope,
  rosterSpacesOf,
  rulesOf,
  type RosterSpaceIds,
  type SpaceRules,
} from "@/lib/events/roster-spaces";
import { ruleGroupCondition, type MatchedEmployee } from "@/lib/events/rules";
import type { EventRosterSort } from "@/lib/list-specs";
import { PAGE_SIZE, pageWindow, toPage, type ListQuery, type Page } from "@/lib/paging";
import { containsPattern, orderFor } from "@/lib/paging-sql";

/** `declined` is the required who have said they cannot attend; an optional person declining is not followed up. */
export const ROSTER_FILTERS = ["in", "required", "optional", "declined", "excluded", "left", "all"] as const;
export type RosterFilter = (typeof ROSTER_FILTERS)[number];

export type RosterRow = {
  id: string;
  /** Null for an outside guest given none. */
  email: string | null;
  external: boolean;
  /** An employee's name from HiBob, or a guest's as given. */
  name: string;
  firstName: string;
  lastName: string;
  /** An employee's title, or a guest's role. */
  role: string;
  department: string;
  site: string;
  source: RosterSource;
  /** Required or optional: by the rules, or as picked by hand when `attendancePinned`. */
  attendance: RosterAttendance;
  attendancePinned: boolean;
  excluded: boolean;
  left: boolean;
  tracks: string[];
  tracksPinned: boolean;
  notes: string;
  /** Their latest RSVP: true for attending, false for not, null for none yet. */
  rsvp: boolean | null;
  /** Why they cannot attend, when their latest RSVP declined; blank otherwise. */
  declineReason: string;
  addedAt: Date;
};

const SORT: Record<EventRosterSort, SQL> = {
  name: sql`lower(x.name)`,
  email: sql`x.email`,
  role: sql`lower(nullif(x.role, ''))`,
  attendance: sql`x.attendance`,
  source: sql`x.source`,
  rsvp: sql`x.rsvp`,
  addedAt: sql`x.added_at`,
};

/** One roster as rows with their HiBob details, latest RSVP and tracks; filtered and ordered by the caller. */
function rosterSelect(eventId: string): SQL {
  return sql`
    select r.id, r.email, r.external, r.first_name, r.last_name, r.source, r.attendance, r.attendance_pinned,
           r.excluded, r."left", r.tracks_pinned, r.notes, r.added_at,
           coalesce(nullif(e.full_name, ''), trim(r.first_name || ' ' || r.last_name), r.email, '') as name,
           case when r.external then r.role else coalesce(e.title, '') end as role,
           coalesce(e.department, '') as department,
           coalesce(e.site, '') as site,
           v.attending as rsvp,
           case when v.attending = false then v.decline_reason else '' end as decline_reason,
           coalesce((select array_agg(rt.track_id::text order by rt.track_id) from ${eventRosterTracks} rt where rt.roster_id = r.id),
                    '{}') as tracks
      from ${eventRoster} r
      left join lateral (
        select full_name, title, department, site from ${employees} em
         where em.email = r.email order by em.active desc, em.imported_at desc limit 1
      ) e on not r.external
      left join lateral (
        select v.attending, v.decline_reason from ${eventRsvpResponses} v
         where v.event_id = r.event_id and v.email = r.email order by v.submitted_at desc limit 1
      ) v on true
     where r.event_id = ${eventId}`;
}

const IN = sql`not x.excluded and not x."left"`;

const FILTER_SQL: Record<RosterFilter, SQL> = {
  in: IN,
  required: sql`${IN} and x.attendance = 'required'`,
  optional: sql`${IN} and x.attendance = 'optional'`,
  declined: sql`${IN} and x.attendance = 'required' and x.rsvp = false`,
  excluded: sql`x.excluded`,
  left: sql`x."left" and not x.excluded`,
  all: sql`true`,
};

type RawRow = {
  id: string;
  email: string | null;
  external: boolean;
  first_name: string;
  last_name: string;
  source: RosterSource;
  attendance: RosterAttendance;
  attendance_pinned: boolean;
  excluded: boolean;
  left: boolean;
  tracks_pinned: boolean;
  notes: string;
  added_at: Date | string;
  name: string;
  role: string;
  department: string;
  site: string;
  rsvp: boolean | null;
  decline_reason: string;
  tracks: string[];
};

const toRow = (r: RawRow): RosterRow => ({
  id: r.id,
  email: r.email,
  external: r.external,
  name: r.name,
  firstName: r.first_name,
  lastName: r.last_name,
  role: r.role,
  department: r.department,
  site: r.site,
  source: r.source,
  attendance: r.attendance,
  attendancePinned: r.attendance_pinned,
  excluded: r.excluded,
  left: r.left,
  tracks: r.tracks,
  tracksPinned: r.tracks_pinned,
  notes: r.notes,
  rsvp: r.rsvp,
  declineReason: r.decline_reason ?? "",
  addedAt: new Date(r.added_at),
});

/** One page of a roster. The search matches the name, email, role, department and site; `track` narrows to one track. */
export async function listRoster(
  eventId: string,
  query: ListQuery<EventRosterSort>,
  filter: RosterFilter = "in",
  track: string | null = null,
): Promise<Page<RosterRow>> {
  const { limit, offset } = pageWindow(query.page);
  const pattern = query.q ? containsPattern(query.q) : null;
  const { rows } = await db.execute<RawRow>(sql`
    select * from (${rosterSelect(eventId)}) x
     where ${FILTER_SQL[filter]}
       ${pattern ? sql`and (x.name ilike ${pattern} or x.email ilike ${pattern} or x.role ilike ${pattern} or x.department ilike ${pattern} or x.site ilike ${pattern})` : sql``}
       ${track ? sql`and ${track} = any(x.tracks)` : sql``}
     order by ${sql.join(orderFor(SORT[query.sort], query.dir, sql`lower(x.name)`, sql`x.id`), sql`, `)}
     limit ${limit} offset ${offset}`);
  return toPage(rows.map(toRow), query.page);
}

export async function getRosterEntry(eventId: string, id: string): Promise<RosterRow | null> {
  const { rows } = await db.execute<RawRow>(sql`select * from (${rosterSelect(eventId)}) x where x.id = ${id}`);
  return rows[0] ? toRow(rows[0]) : null;
}

/**
 * Who an event's surveys go to, by name: everyone on its roster who can sign
 * in to answer, so not the excluded, those who have left, outside guests or
 * anyone who has said they are not coming; on `trackId` alone when given. At
 * most `SURVEY_LIMITS.people`; `hasMore` when there are more.
 */
export async function rosterSurveyPeople(
  eventId: string,
  trackId: string | null,
): Promise<{ attendees: { email: string; fullName: string }[]; hasMore: boolean }> {
  const { rows } = await db.execute<{ email: string; name: string }>(sql`
    select lower(x.email) as email, x.name from (${rosterSelect(eventId)}) x
     where not x.excluded and not x."left" and not x.external and x.email is not null and x.rsvp is not false
       ${trackId ? sql`and ${trackId} = any(x.tracks)` : sql``}
     order by lower(x.name), lower(x.email)
     limit ${SURVEY_LIMITS.people + 1}`);
  return {
    attendees: rows.slice(0, SURVEY_LIMITS.people).map((r) => ({ email: r.email, fullName: r.name })),
    hasMore: rows.length > SURVEY_LIMITS.people,
  };
}

/**
 * Who a breakout on event track `trackId` is taught to, by name, as its
 * groups are made from: everyone on the roster attending the track with an
 * email, but the excluded, those who have left and anyone who has said they
 * are not coming. At most `SCHEDULE_LIMITS.groupPeople`; `hasMore` when there
 * are more.
 */
export async function trackAttendees(
  eventId: string,
  trackId: string,
): Promise<{ attendees: { email: string; fullName: string; title: string; track: null }[]; hasMore: boolean }> {
  const { rows } = await db.execute<{ email: string; name: string; role: string }>(sql`
    select lower(x.email) as email, x.name, x.role from (${rosterSelect(eventId)}) x
     where not x.excluded and not x."left" and x.email is not null and x.rsvp is not false and ${trackId} = any(x.tracks)
     order by lower(x.name), lower(x.email)
     limit ${SCHEDULE_LIMITS.groupPeople + 1}`);
  return {
    attendees: rows.slice(0, SCHEDULE_LIMITS.groupPeople).map((r) => ({ email: r.email, fullName: r.name, title: r.role, track: null })),
    hasMore: rows.length > SCHEDULE_LIMITS.groupPeople,
  };
}

/** Everyone on the roster with an email, but the excluded and those who have left: whom its Slack channel holds. */
export async function rosterEmails(eventId: string): Promise<string[]> {
  const rows = await db
    .select({ email: eventRoster.email })
    .from(eventRoster)
    .where(
      and(
        eq(eventRoster.eventId, eventId),
        eq(eventRoster.excluded, false),
        eq(eventRoster.left, false),
        sql`${eventRoster.email} is not null`,
      ),
    )
    .orderBy(eventRoster.email)
    .limit(EVENT_LIMITS.roster);
  return [...new Set(rows.map((r) => r.email!.toLowerCase()))];
}

export type RosterCounts = {
  in: number;
  /** Of those in, the required and the optional. */
  required: number;
  optional: number;
  excluded: number;
  left: number;
  attending: number;
  declined: number;
  /** Of those declined, the required: whom someone follows up with. */
  requiredDeclined: number;
  /** People on each track, by track id, of those in. */
  tracks: Record<string, number>;
};

export async function rosterCounts(eventId: string): Promise<RosterCounts> {
  const [{ rows: totals }, { rows: perTrack }] = await Promise.all([
    db.execute<Omit<RosterCounts, "tracks">>(sql`
      select count(*) filter (where ${FILTER_SQL.in})::int as "in",
             count(*) filter (where ${FILTER_SQL.required})::int as required,
             count(*) filter (where ${FILTER_SQL.optional})::int as optional,
             count(*) filter (where ${FILTER_SQL.excluded})::int as excluded,
             count(*) filter (where ${FILTER_SQL.left})::int as "left",
             count(*) filter (where ${IN} and x.rsvp)::int as attending,
             count(*) filter (where ${IN} and x.rsvp = false)::int as declined,
             count(*) filter (where ${FILTER_SQL.declined})::int as "requiredDeclined"
        from (${rosterSelect(eventId)}) x`),
    db.execute<{ track_id: string; n: number }>(sql`
      select rt.track_id, count(*)::int as n
        from ${eventRosterTracks} rt join ${eventRoster} r on r.id = rt.roster_id
       where r.event_id = ${eventId} and not r.excluded and not r."left"
       group by rt.track_id
       limit ${EVENT_LIMITS.tracks}`),
  ]);
  return { ...totals[0]!, tracks: Object.fromEntries(perTrack.map((t) => [t.track_id, t.n])) };
}

export type HotelNight = {
  /** The day of the event whose night it is; 0 is the night before day 1. */
  night: number;
  /**
   * Everyone in who has not said they are not coming and needs a room that night: on the nights they picked, or
   * every night of the event's hotel until they pick.
   */
  rooms: number;
  /** Of those, who has said they are coming and picked that night. */
  confirmed: number;
};

/** Rooms each night of the event's hotel, nights nobody needs yet included; none without a hotel. */
export async function hotelNights(eventId: string): Promise<HotelNight[]> {
  const { rows } = await db.execute<HotelNight>(sql`
    with ev as (select start_date, hotel_from, hotel_to from ${events} where id = ${eventId} and hotel_from is not null),
    people as (
      select r.id, rsvp.attending, rsvp.hotel_arrival, rsvp.hotel_departure
        from ${eventRoster} r
        left join lateral (select v.attending, v.hotel_arrival, v.hotel_departure from ${eventRsvpResponses} v
                            where v.event_id = r.event_id and v.email = r.email order by v.submitted_at desc limit 1) rsvp on true
       where r.event_id = ${eventId} and not r.excluded and not r."left"
    )
    select (n.night::date - ev.start_date + 1)::int as night,
           count(p.id) filter (where p.attending is distinct from false
                                and (p.hotel_arrival is null or (n.night >= p.hotel_arrival and n.night < p.hotel_departure)))::int as rooms,
           count(p.id) filter (where p.attending and n.night >= p.hotel_arrival and n.night < p.hotel_departure)::int as confirmed
      from ev
      cross join lateral generate_series(ev.hotel_from, ev.hotel_to - 1, interval '1 day') as n(night)
      left join people p on true
     group by n.night, ev.start_date
     order by n.night
     limit ${PAGE_SIZE}`);
  return rows;
}

// ─── Adding and changing people by hand ─────────────────────────────────────

export type RosterError = "not_employee" | "exists" | "full" | "not_found" | "from_rules" | "unknown_track" | "invalid";

export const ROSTER_STATUS_FOR: Record<RosterError, number> = {
  not_employee: 404,
  exists: 409,
  full: 409,
  not_found: 404,
  from_rules: 409,
  unknown_track: 400,
  invalid: 400,
};

async function rosterSize(eventId: string): Promise<number> {
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(eventRoster)
    .where(eq(eventRoster.eventId, eventId));
  return n;
}

async function tracksOf(eventId: string): Promise<Set<string>> {
  const rows = await db.select({ id: eventTracks.id }).from(eventTracks).where(eq(eventTracks.eventId, eventId)).limit(EVENT_LIMITS.tracks);
  return new Set(rows.map((r) => r.id));
}

/** Gives one person exactly `trackIds`, and keeps them through refreshes. */
async function pinTracks(rosterId: string, trackIds: string[]) {
  await db.transaction(async (tx) => {
    await tx.delete(eventRosterTracks).where(eq(eventRosterTracks.rosterId, rosterId));
    if (trackIds.length > 0) await tx.insert(eventRosterTracks).values(trackIds.map((trackId) => ({ rosterId, trackId })));
    await tx.update(eventRoster).set({ tracksPinned: true }).where(eq(eventRoster.id, rosterId));
  });
}

/** Puts someone added by hand on the tracks a refresh would: those with no rule group of their own. */
async function defaultTracks(eventId: string, rosterId: string) {
  await db.execute(sql`
    insert into ${eventRosterTracks} (roster_id, track_id)
    select ${rosterId}, t.id from ${eventTracks} t where t.event_id = ${eventId} and t.rule_group_id is null
    on conflict do nothing`);
}

/**
 * Adds an employee by email, as required unless `attendance` says optional; the rules never change that. Someone
 * already on it but taken off is put back, as added by hand.
 */
export async function addEmployee(
  eventId: string,
  actorId: string,
  email: string,
  trackIds?: string[],
  attendance: RosterAttendance = "required",
): Promise<{ ok: true; id: string } | { ok: false; error: RosterError }> {
  const address = email.trim().toLowerCase();
  noteAudit({ targetLabel: address });
  const [employee] = await db
    .select({ email: employees.email })
    .from(employees)
    .where(and(eq(employees.email, address), eq(employees.active, true)))
    .limit(1);
  if (!employee) return { ok: false, error: "not_employee" };
  const known = await tracksOf(eventId);
  if (trackIds?.some((t) => !known.has(t))) return { ok: false, error: "unknown_track" };

  const [existing] = await db
    .select({ id: eventRoster.id, excluded: eventRoster.excluded })
    .from(eventRoster)
    .where(and(eq(eventRoster.eventId, eventId), eq(eventRoster.email, address)));
  if (existing && !existing.excluded) return { ok: false, error: "exists" };
  if (!existing && (await rosterSize(eventId)) >= EVENT_LIMITS.roster) return { ok: false, error: "full" };

  const [row] = existing
    ? await db
        .update(eventRoster)
        .set({ excluded: false, source: "added", attendance, attendancePinned: true, addedBy: actorId })
        .where(eq(eventRoster.id, existing.id))
        .returning({ id: eventRoster.id })
    : await db
        .insert(eventRoster)
        .values({ eventId, email: address, source: "added", attendance, attendancePinned: true, addedBy: actorId })
        .returning({ id: eventRoster.id });
  if (trackIds) await pinTracks(row!.id, trackIds);
  else if (!existing) await defaultTracks(eventId, row!.id);
  noteAudit({ target: row!.id });
  return { ok: true, id: row!.id };
}

export type GuestInput = { firstName: string; lastName: string; role: string; email?: string | null; notes?: string };

/** Adds someone from outside the company: a first name, last name and role at least; required unless `attendance` says optional. */
export async function addGuest(
  eventId: string,
  actorId: string,
  guest: GuestInput,
  trackIds?: string[],
  attendance: RosterAttendance = "required",
): Promise<{ ok: true; id: string } | { ok: false; error: RosterError }> {
  const email = guest.email?.trim().toLowerCase() || null;
  noteAudit({ targetLabel: email ?? `${guest.firstName} ${guest.lastName}` });
  const known = await tracksOf(eventId);
  if (trackIds?.some((t) => !known.has(t))) return { ok: false, error: "unknown_track" };
  if ((await rosterSize(eventId)) >= EVENT_LIMITS.roster) return { ok: false, error: "full" };
  if (email) {
    const [taken] = await db
      .select({ id: eventRoster.id })
      .from(eventRoster)
      .where(and(eq(eventRoster.eventId, eventId), eq(eventRoster.email, email)));
    if (taken) return { ok: false, error: "exists" };
  }
  const [row] = await db
    .insert(eventRoster)
    .values({
      eventId,
      email,
      external: true,
      firstName: guest.firstName,
      lastName: guest.lastName,
      role: guest.role,
      notes: guest.notes ?? "",
      source: "added",
      attendance,
      attendancePinned: true,
      addedBy: actorId,
    })
    .returning({ id: eventRoster.id });
  if (trackIds) await pinTracks(row!.id, trackIds);
  else await defaultTracks(eventId, row!.id);
  noteAudit({ target: row!.id });
  return { ok: true, id: row!.id };
}

export type RosterPatch = {
  excluded?: boolean;
  /** Picks their tracks by hand; null goes back to what the rules give them. */
  tracks?: string[] | null;
  /** Picks Required or Optional by hand; null goes back to what the rules give them. */
  attendance?: RosterAttendance | null;
  notes?: string;
  firstName?: string;
  lastName?: string;
  role?: string;
  email?: string | null;
};

export async function updateRosterEntry(
  eventId: string,
  id: string,
  patch: RosterPatch,
): Promise<{ ok: true } | { ok: false; error: RosterError }> {
  const [row] = await db
    .select({ id: eventRoster.id, external: eventRoster.external, email: eventRoster.email })
    .from(eventRoster)
    .where(and(eq(eventRoster.eventId, eventId), eq(eventRoster.id, id)));
  if (!row) return { ok: false, error: "not_found" };
  noteAudit({ target: id, targetLabel: row.email ?? undefined });
  const guestFields =
    patch.firstName !== undefined || patch.lastName !== undefined || patch.role !== undefined || patch.email !== undefined;
  if (guestFields && !row.external) return { ok: false, error: "invalid" };
  if (patch.tracks) {
    const known = await tracksOf(eventId);
    if (patch.tracks.some((t) => !known.has(t))) return { ok: false, error: "unknown_track" };
  }
  const email = patch.email === undefined ? undefined : patch.email?.trim().toLowerCase() || null;
  if (email && email !== row.email) {
    const [taken] = await db
      .select({ id: eventRoster.id })
      .from(eventRoster)
      .where(and(eq(eventRoster.eventId, eventId), eq(eventRoster.email, email)));
    if (taken) return { ok: false, error: "exists" };
  }

  const set = {
    ...(patch.excluded !== undefined && { excluded: patch.excluded }),
    ...(patch.attendance && { attendance: patch.attendance, attendancePinned: true }),
    ...(patch.attendance === null && { attendancePinned: false }),
    ...(patch.notes !== undefined && { notes: patch.notes }),
    ...(patch.firstName !== undefined && { firstName: patch.firstName }),
    ...(patch.lastName !== undefined && { lastName: patch.lastName }),
    ...(patch.role !== undefined && { role: patch.role }),
    ...(email !== undefined && { email }),
  };
  if (Object.keys(set).length > 0) await db.update(eventRoster).set(set).where(eq(eventRoster.id, id));
  if (patch.tracks) await pinTracks(id, patch.tracks);
  if (patch.tracks === null) {
    await db.update(eventRoster).set({ tracksPinned: false }).where(eq(eventRoster.id, id));
    await assignTracks(eventId, id);
  }
  if (patch.attendance === null) await assignAttendance(eventId, await rulesOf(idsOf(await rosterSpacesOf(eventId))), id);
  noteAudit({ detail: { ...patch } });
  return { ok: true };
}

/** Takes off someone added by hand. Someone the rules put on is excluded instead, so the next refresh leaves them off. */
export async function removeRosterEntry(eventId: string, id: string): Promise<{ ok: true } | { ok: false; error: RosterError }> {
  const [row] = await db
    .select({ source: eventRoster.source, email: eventRoster.email })
    .from(eventRoster)
    .where(and(eq(eventRoster.eventId, eventId), eq(eventRoster.id, id)));
  if (!row) return { ok: false, error: "not_found" };
  noteAudit({ target: id, targetLabel: row.email ?? undefined });
  if (row.source === "rule") return { ok: false, error: "from_rules" };
  await db.delete(eventRoster).where(eq(eventRoster.id, id));
  return { ok: true };
}

// ─── Following the rules ────────────────────────────────────────────────────

type RuleSource = { match: "all" | "any"; rules: { id: string; field: string; operator: string; values: string[] }[] };

async function groupOf(id: string | null): Promise<RuleSource | null> {
  if (!id) return null;
  const [g] = await db
    .select({ match: eventRuleGroups.match, rules: eventRuleGroups.rules })
    .from(eventRuleGroups)
    .where(eq(eventRuleGroups.id, id));
  return g ?? null;
}

/** Emails a group matches now, as a subquery. */
const matchedEmails = (group: RuleSource) => sql`(select ${employees.email} from ${employees} where ${ruleGroupCondition(group)})`;

/**
 * Puts everyone whose tracks were not picked by hand (or just `rosterId`) on
 * the tracks they belong on: each track whose rule group they match, and each
 * track with none.
 */
async function assignTracks(eventId: string, rosterId?: string) {
  const tracks = await db
    .select({ id: eventTracks.id, ruleGroupId: eventTracks.ruleGroupId })
    .from(eventTracks)
    .where(eq(eventTracks.eventId, eventId))
    .limit(EVENT_LIMITS.tracks);
  const who = rosterId ? sql`r.id = ${rosterId}` : sql`not r.tracks_pinned`;
  await db.execute(sql`
    delete from ${eventRosterTracks} rt using ${eventRoster} r
     where rt.roster_id = r.id and r.event_id = ${eventId} and ${who}`);
  for (const t of tracks) {
    const group = await groupOf(t.ruleGroupId);
    if (t.ruleGroupId && !group) continue;
    await db.execute(sql`
      insert into ${eventRosterTracks} (roster_id, track_id)
      select r.id, ${t.id}::uuid from ${eventRoster} r
       where r.event_id = ${eventId} and ${who}
         ${group ? sql`and r.email in ${matchedEmails(group)}` : sql``}
      on conflict do nothing`);
  }
}

/** Marks who has left the company, on every roster, and who has come back. */
export async function markLeavers(eventId?: string): Promise<void> {
  await db.execute(sql`
    update ${eventRoster} r
       set "left" = not exists (select 1 from ${employees} e where e.email = r.email and e.active)
     where not r.external and r.email is not null
       ${eventId ? sql`and r.event_id = ${eventId}` : sql``}
       and r."left" = exists (select 1 from ${employees} e where e.email = r.email and e.active)`);
}

/**
 * Puts everyone the rules placed (or just `rosterId`, whatever placed them) in the space the rules give them:
 * required if a Required group matches them, optional otherwise. Anyone whose space was picked by hand keeps it.
 */
async function assignAttendance(eventId: string, rules: SpaceRules, rosterId?: string) {
  const who = rosterId ? sql`r.id = ${rosterId}` : sql`not r.attendance_pinned`;
  await db.execute(sql`
    update ${eventRoster} r
       set attendance = case when r.email in ${emailsMatching(rules.required)} then 'required' else 'optional' end
     where r.event_id = ${eventId} and ${who} and not r.external and r.email is not null
       and r.attendance is distinct from (case when r.email in ${emailsMatching(rules.required)} then 'required' else 'optional' end)`);
}

/** The rules an event's spaces hold now, or those of `spaces` given in their place. */
async function spaceRulesFor(eventId: string, spaces?: RosterSpaceIds): Promise<SpaceRules> {
  return rulesOf(spaces ?? idsOf(await rosterSpacesOf(eventId)));
}

export type RosterChanges = {
  /** Whom the rules put on now who is not on the roster. */
  joining: { total: number; people: MatchedEmployee[] };
  /** Who the rules put on and no longer do, an Ignored group's matches among them. */
  leaving: { total: number; people: { email: string; name: string }[] };
};

/** Whom the rules placed and no longer would: off whatever is in scope, or matched by an Ignored group. */
function leavingCondition(eventId: string, rules: SpaceRules): SQL {
  const out = includesAnyone(rules) ? sql`r.email not in ${emailsInScope(rules)}` : sql`r.email in ${emailsMatching(rules.ignored)}`;
  return sql`r.event_id = ${eventId} and r.source = 'rule' and not r.excluded and ${out}`;
}

/** What a refresh would change, without changing it: before refreshing, or before following other spaces' groups. */
export async function previewRosterChanges(eventId: string, spaces?: RosterSpaceIds): Promise<RosterChanges | null> {
  const [event] = await db.select({ id: events.id }).from(events).where(eq(events.id, eventId));
  if (!event) return null;
  const rules = await spaceRulesFor(eventId, spaces);
  const on = sql`(select r.email from ${eventRoster} r where r.event_id = ${eventId} and r.email is not null)`;
  const joiningWhere = includesAnyone(rules) ? and(inScope(rules), sql`${employees.email} not in ${on}`) : sql`false`;
  const leavingWhere = leavingCondition(eventId, rules);
  const [[joinTotal], joining, { rows: leaveTotal }, { rows: leaving }] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(employees)
      .where(joiningWhere),
    db
      .select({
        email: employees.email,
        fullName: employees.fullName,
        title: employees.title,
        department: employees.department,
        site: employees.site,
      })
      .from(employees)
      .where(joiningWhere)
      .orderBy(sql`lower(${employees.fullName})`)
      .limit(PAGE_SIZE),
    db.execute<{ n: number }>(sql`select count(*)::int as n from ${eventRoster} r where ${leavingWhere}`),
    db.execute<{ email: string; name: string }>(sql`
      select r.email, coalesce((select e.full_name from ${employees} e where e.email = r.email order by e.active desc limit 1), r.email) as name
        from ${eventRoster} r where ${leavingWhere} order by 2 limit ${PAGE_SIZE}`),
  ]);
  return {
    joining: { total: joinTotal!.n, people: joining },
    leaving: { total: leaveTotal[0]!.n, people: leaving },
  };
}

/**
 * Brings one roster up to date with its rules: whom the Required and Optional
 * groups match now, and no Ignored group does, is on it; whom they put on and
 * no longer would is off; everyone they placed is required or optional as they
 * match; and everyone's tracks follow their tracks' rules. Anyone added or
 * taken off by hand stays as they are. With no Required or Optional group the
 * roster keeps whom it has, less anyone an Ignored group matches.
 */
export async function refreshRoster(
  eventId: string,
): Promise<{ ok: true; joined: number; dropped: number } | { ok: false; error: "not_found" }> {
  const [event] = await db.select({ id: events.id }).from(events).where(eq(events.id, eventId));
  if (!event) return { ok: false, error: "not_found" };
  await markLeavers(eventId);

  const rules = await spaceRulesFor(eventId);
  let joined = 0;
  if (includesAnyone(rules)) {
    const added = await db.execute(sql`
      insert into ${eventRoster} (event_id, email, source, attendance)
      select ${eventId}, m.email, 'rule', case when m.email in ${emailsMatching(rules.required)} then 'required' else 'optional' end
        from (select distinct ${employees.email} as email from ${employees} where ${inScope(rules)}) m
       where (select count(*) from ${eventRoster} where event_id = ${eventId}) < ${EVENT_LIMITS.roster}
      on conflict (event_id, email) where email is not null do nothing`);
    joined = added.rowCount ?? 0;
  }
  const removed = await db.execute(sql`delete from ${eventRoster} r where ${leavingCondition(eventId, rules)}`);
  const dropped = removed.rowCount ?? 0;
  if (includesAnyone(rules)) await assignAttendance(eventId, rules);
  await assignTracks(eventId);
  await db.update(events).set({ rosterRefreshedAt: new Date() }).where(eq(events.id, eventId));
  return { ok: true, joined, dropped };
}

/** Refreshes every roster that follows `ruleGroupId`, in one of its spaces or on a track; how many it refreshed. */
export async function refreshRostersUsing(ruleGroupId: string): Promise<number> {
  const rows = await db.execute<{ id: string }>(sql`
    select e.id from ${events} e
     where exists (select 1 from ${eventRosterGroups} g where g.event_id = e.id and g.rule_group_id = ${ruleGroupId})
        or exists (select 1 from ${eventTracks} t where t.event_id = e.id and t.rule_group_id = ${ruleGroupId})
     order by e.start_date desc
     limit ${PAGE_SIZE}`);
  for (const r of rows.rows) await refreshRoster(r.id);
  return rows.rows.length;
}

/**
 * After a HiBob sync: everyone who has left is marked on every roster, and
 * every roster of an event not long past follows its rules again.
 * A failure is logged rather than failing the sync, which has already saved.
 */
export async function refreshRostersAfterSync(): Promise<void> {
  try {
    await markLeavers();
    const { rows } = await db.execute<{ id: string }>(sql`
      select id from ${events}
       where start_date >= current_date - 30
       order by start_date
       limit ${PAGE_SIZE}`);
    for (const r of rows) await refreshRoster(r.id);
  } catch (err) {
    console.error("Event rosters were not refreshed after the HiBob sync", err);
  }
}
