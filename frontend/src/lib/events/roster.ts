/**
 * Who is in scope to attend an event: everyone some track puts on, from the
 * rule groups in its Required, Optional and Ignored spaces on the HiBob
 * employee list, as of the last refresh (`roster-spaces.ts`), and anyone added
 * by hand, employee or outside guest. Refreshing adds whoever the rules now put on and drops whoever
 * they no longer do, except anyone added by hand; someone taken off by hand
 * stays off.
 *
 * Each person is required or optional: required if any track requires them,
 * optional if the tracks only have them as optional, or whichever was picked
 * for them by hand. A required person who declines gives a reason.
 *
 * Each person attends the tracks that put them on, and every track that puts
 * nobody on, unless their tracks were picked by hand.
 *
 * A Leader Choice leader's choice for someone on a track beats that track's
 * rules (`roster-spaces.ts`); someone only a choice puts on is on as `leader`,
 * and comes off, as someone the rules placed does, once nothing puts them on.
 */

import "server-only";

import { and, eq, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import {
  EVENT_LIMITS,
  SCHEDULE_LIMITS,
  SURVEY_LIMITS,
  employees,
  eventLeaderChoices,
  eventRoster,
  eventRosterTracks,
  eventRsvpResponses,
  eventTrackGroups,
  eventTrackLeaders,
  eventTracks,
  events,
  type RosterAttendance,
  type RosterChangeCause,
  type RosterSource,
} from "@/db/schema";
import { inChain } from "@/lib/events/team-details";
import { noteAudit } from "@/lib/audit-context";
import { INTERNATIONAL_EARLY_DAYS, isInternational } from "@/lib/events/regions";
import { emptySnapshot, recordLeavers, recordRosterDiff, snapshotRoster, withRosterHistory } from "@/lib/events/roster-history";
import { hotelDatesError, hotelWindow, trackDatesOf } from "@/lib/events/track-dates";
import {
  anyIncludes,
  emailsInScope,
  emailsOnTrack,
  emailsRequired,
  emailsRequiredOnTrack,
  eventTrackRules,
  inScope,
  putsAnyoneOn,
  type TrackRules,
} from "@/lib/events/roster-spaces";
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
  /** Whether each of `tracks` requires them or only invites them, by track id. */
  trackAttendance: Record<string, RosterAttendance>;
  tracksPinned: boolean;
  notes: string;
  /** Their latest RSVP: true for attending, false for not, null for none yet. */
  rsvp: boolean | null;
  /** Why they cannot attend, when their latest RSVP declined; blank otherwise. */
  declineReason: string;
  /** The days they may check in and out of the event's hotel; null when it books none or none of it suits their tracks. */
  hotelWindow: { from: string; to: string } | null;
  /** The days they check in and out: as an organizer set them if `hotelSet`, else as they picked on their RSVP; null for none. */
  hotelArrival: string | null;
  hotelDeparture: string | null;
  hotelSet: boolean;
  addedAt: Date;
  /** When anything about them on the roster last changed, an RSVP included. */
  updatedAt: Date;
};

const SORT: Record<EventRosterSort, SQL> = {
  name: sql`lower(x.name)`,
  email: sql`x.email`,
  role: sql`lower(nullif(x.role, ''))`,
  attendance: sql`x.attendance`,
  source: sql`x.source`,
  rsvp: sql`x.rsvp`,
  addedAt: sql`x.added_at`,
  updatedAt: sql`x.updated_at`,
};

/** One roster as rows with their HiBob details, latest RSVP and tracks; filtered and ordered by the caller. `org` keeps only those below that leader. */
function rosterSelect(eventId: string, org: string | null = null): SQL {
  return sql`
    select r.id, r.email, r.external, r.first_name, r.last_name, r.source, r.attendance, r.attendance_pinned,
           r.excluded, r."left", r.tracks_pinned, r.notes, r.added_at, r.updated_at,
           coalesce(nullif(e.full_name, ''), trim(r.first_name || ' ' || r.last_name), r.email, '') as name,
           case when r.external then r.role else coalesce(e.title, '') end as role,
           coalesce(e.department, '') as department,
           coalesce(e.site, '') as site,
           v.attending as rsvp,
           v.decline_reason as decline_reason,
           r.hotel_arrival_override::text as hotel_arrival_override, r.hotel_departure_override::text as hotel_departure_override,
           case when v.attending is distinct from false then v.hotel_arrival::text end as rsvp_arrival,
           case when v.attending is distinct from false then v.hotel_departure::text end as rsvp_departure,
           coalesce((select array_agg(rt.track_id::text order by et.position, et.start_day, rt.track_id)
                             from ${eventRosterTracks} rt join ${eventTracks} et on et.id = rt.track_id where rt.roster_id = r.id),
                    '{}') as tracks,
           coalesce((select jsonb_object_agg(rt.track_id::text, rt.attendance) from ${eventRosterTracks} rt where rt.roster_id = r.id),
                    '{}'::jsonb) as track_attendance
      from ${eventRoster} r
      left join lateral (
        select full_name, title, department, site, company_chain from ${employees} em
         where em.email = r.email order by em.active desc, em.imported_at desc limit 1
      ) e on not r.external
      left join lateral (
        select v.attending, v.decline_reason, v.hotel_arrival, v.hotel_departure from ${eventRsvpResponses} v
         where v.event_id = r.event_id and v.email = r.email order by v.submitted_at desc limit 1
      ) v on true
     where r.event_id = ${eventId}
       ${org ? sql`and ${inChain(sql`e.company_chain`, org)}` : sql``}`;
}

const IN = sql`not x.excluded and not x."left"`;

const FILTER_SQL: Record<RosterFilter, SQL> = {
  in: IN,
  required: sql`${IN} and x.attendance = 'required'`,
  optional: sql`${IN} and x.attendance = 'optional'`,
  declined: sql`${IN} and x.attendance = 'required' and x.rsvp = false`,
  // Taken off, and those who have left the company: the Removed list, each marked as which.
  excluded: sql`(x.excluded or x."left")`,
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
  updated_at: Date | string;
  name: string;
  role: string;
  department: string;
  site: string;
  rsvp: boolean | null;
  decline_reason: string;
  hotel_arrival_override: string | null;
  hotel_departure_override: string | null;
  rsvp_arrival: string | null;
  rsvp_departure: string | null;
  tracks: string[];
  track_attendance: Record<string, RosterAttendance>;
};

const toRow = (r: RawRow): RosterRow => ({
  hotelWindow: null,
  hotelSet: r.hotel_arrival_override !== null,
  hotelArrival: r.hotel_arrival_override ?? r.rsvp_arrival,
  hotelDeparture: r.hotel_departure_override ?? r.rsvp_departure,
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
  trackAttendance: r.track_attendance,
  tracksPinned: r.tracks_pinned,
  notes: r.notes,
  rsvp: r.rsvp,
  declineReason: r.decline_reason ?? "",
  addedAt: new Date(r.added_at),
  updatedAt: new Date(r.updated_at),
});

/** One page of a roster. The search matches the name, email, role, department and site; `track` narrows to one track; `changedToday` to those changed today; `org` to those below that leader, by email. */
export async function listRoster(
  eventId: string,
  query: ListQuery<EventRosterSort>,
  filter: RosterFilter = "in",
  track: string | null = null,
  /** Only those whose entry changed since midnight today, Eastern: put on, taken off, an RSVP saved, and so on. */
  changedToday = false,
  org: string | null = null,
): Promise<Page<RosterRow>> {
  const { limit, offset } = pageWindow(query.page);
  const pattern = query.q ? containsPattern(query.q) : null;
  const { rows } = await db.execute<RawRow>(sql`
    select * from (${rosterSelect(eventId, org)}) x
     where ${FILTER_SQL[filter]}
       ${pattern ? sql`and (x.name ilike ${pattern} or x.email ilike ${pattern} or x.role ilike ${pattern} or x.department ilike ${pattern} or x.site ilike ${pattern})` : sql``}
       ${track ? sql`and ${track} = any(x.tracks)` : sql``}
       ${changedToday ? sql`and x.updated_at >= (date_trunc('day', now() at time zone 'America/New_York') at time zone 'America/New_York')` : sql``}
     order by ${sql.join(orderFor(SORT[query.sort], query.dir, sql`lower(x.name)`, sql`x.id`), sql`, `)}
     limit ${limit} offset ${offset}`);
  return toPage(await withHotelWindows(eventId, rows.map(toRow)), query.page);
}

export async function getRosterEntry(eventId: string, id: string): Promise<RosterRow | null> {
  const { rows } = await db.execute<RawRow>(sql`select * from (${rosterSelect(eventId)}) x where x.id = ${id}`);
  return rows[0] ? (await withHotelWindows(eventId, [toRow(rows[0])]))[0]! : null;
}

/**
 * `people` with the days each may check in and out of the hotel (`hotelWindow`): from the day before the first of
 * their hotel tracks they attend, two for someone far from the event's time zone when it allows, to the day after the last.
 */
async function withHotelWindows(eventId: string, people: RosterRow[]): Promise<RosterRow[]> {
  const [event] = await db
    .select({
      startDate: events.startDate,
      location: events.location,
      earlyArrival: events.earlyArrival,
      earlyArrivalZones: events.earlyArrivalZones,
    })
    .from(events)
    .where(eq(events.id, eventId));
  if (!event || people.length === 0) return people;
  const tracks = await db
    .select({ id: eventTracks.id, startDay: eventTracks.startDay, days: eventTracks.days })
    .from(eventTracks)
    .where(and(eq(eventTracks.eventId, eventId), eq(eventTracks.hotel, true)))
    .limit(EVENT_LIMITS.tracks);
  if (tracks.length === 0) return people;
  const dates = new Map(tracks.map((t) => [t.id, trackDatesOf(event.startDate, t)]));
  const emails = people.flatMap((p) => (p.email ? [p.email.toLowerCase()] : []));
  const zoneRows = emails.length
    ? (
        await db.execute<{ email: string; timezone: string }>(sql`
          select distinct on (e.email) e.email, e.timezone from ${employees} e
           where e.email in (${sql.join(
             emails.map((m) => sql`${m}`),
             sql`, `,
           )}) and e.timezone is not null
           order by e.email, e.active desc`)
      ).rows
    : [];
  const zoneOf = new Map(zoneRows.map((z) => [z.email, z.timezone]));
  // The tracks they said they will attend, where they have said; null for all of theirs.
  const pickedRows = emails.length
    ? (
        await db.execute<{ email: string; track_ids: string[] | null }>(sql`
          select distinct on (v.email) v.email, v.track_ids::text[] as track_ids from ${eventRsvpResponses} v
           where v.event_id = ${eventId} and v.email in (${sql.join(
             emails.map((m) => sql`${m}`),
             sql`, `,
           )})
           order by v.email, v.submitted_at desc`)
      ).rows
    : [];
  const pickedOf = new Map(pickedRows.map((r) => [r.email, r.track_ids]));
  return people.map((p) => {
    const zone = p.email ? (zoneOf.get(p.email.toLowerCase()) ?? null) : null;
    const early = isInternational(zone, event.location, event, event.startDate) ? INTERNATIONAL_EARLY_DAYS : 1;
    const picked = p.email ? (pickedOf.get(p.email.toLowerCase()) ?? null) : null;
    const own = p.tracks.flatMap((t) => (dates.has(t) && (picked === null || picked.includes(t)) ? [dates.get(t)!] : []));
    return { ...p, hotelWindow: hotelWindow(own, early) };
  });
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

/**
 * Each track's guests for its Google meetings: everyone on it with an email, but the excluded, those who have
 * left and anyone whose latest RSVP says they are not coming, as lowercased emails by track id.
 */
export async function meetingGuestsByTrack(eventId: string): Promise<Map<string, string[]>> {
  const { rows } = await db.execute<{ track_id: string; email: string }>(sql`
    select t.track_id::text as track_id, lower(x.email) as email
      from (${rosterSelect(eventId)}) x
      join ${eventRosterTracks} t on t.roster_id = x.id
     where not x.excluded and not x."left" and x.email is not null and x.rsvp is not false
     order by lower(x.email)
     limit ${EVENT_LIMITS.roster * 10}`);
  const out = new Map<string, string[]>();
  for (const r of rows) out.set(r.track_id, [...(out.get(r.track_id) ?? []), r.email]);
  return out;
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
  /** By track id, of those in on it: how many are required and optional, and how many of each said yes. */
  trackRsvp: Record<string, TrackRsvp>;
};

export type TrackRsvp = { required: number; requiredYes: number; optional: number; optionalYes: number };

/**
 * The counts for the roster, or with `track` for only the people on that track; `tracks` always counts every one.
 * With `org`, all of them count only those below that leader, by email.
 */
export async function rosterCounts(eventId: string, track: string | null = null, org: string | null = null): Promise<RosterCounts> {
  const [{ rows: totals }, { rows: perTrack }, { rows: rsvpRows }] = await Promise.all([
    db.execute<Omit<RosterCounts, "tracks" | "trackRsvp">>(sql`
      select count(*) filter (where ${FILTER_SQL.in})::int as "in",
             count(*) filter (where ${FILTER_SQL.required})::int as required,
             count(*) filter (where ${FILTER_SQL.optional})::int as optional,
             count(*) filter (where ${FILTER_SQL.excluded})::int as excluded,
             count(*) filter (where ${FILTER_SQL.left})::int as "left",
             count(*) filter (where ${IN} and x.rsvp)::int as attending,
             count(*) filter (where ${IN} and x.rsvp = false)::int as declined,
             count(*) filter (where ${FILTER_SQL.declined})::int as "requiredDeclined"
        from (${rosterSelect(eventId, org)}) x
       ${track ? sql`where ${track} = any(x.tracks)` : sql``}`),
    db.execute<{ track_id: string; n: number }>(sql`
      select rt.track_id, count(*)::int as n
        from ${eventRosterTracks} rt join ${eventRoster} r on r.id = rt.roster_id
       where r.event_id = ${eventId} and not r.excluded and not r."left"
         ${org ? sql`and r.id in (select o.id from (${rosterSelect(eventId, org)}) o)` : sql``}
       group by rt.track_id
       limit ${EVENT_LIMITS.tracks}`),
    db.execute<{ track_id: string } & TrackRsvp>(sql`
      select t as track_id,
             count(*) filter (where x.attendance = 'required')::int as required,
             count(*) filter (where x.attendance = 'required' and x.rsvp)::int as "requiredYes",
             count(*) filter (where x.attendance = 'optional')::int as optional,
             count(*) filter (where x.attendance = 'optional' and x.rsvp)::int as "optionalYes"
        from (${rosterSelect(eventId, org)}) x, unnest(x.tracks) t
       where ${IN}
       group by t
       limit ${EVENT_LIMITS.tracks}`),
  ]);
  return {
    ...totals[0]!,
    tracks: Object.fromEntries(perTrack.map((t) => [t.track_id, t.n])),
    trackRsvp: Object.fromEntries(
      rsvpRows.map((r) => [
        r.track_id,
        { required: r.required, requiredYes: r.requiredYes, optional: r.optional, optionalYes: r.optionalYes },
      ]),
    ),
  };
}

export type HotelNight = {
  /** The day of the event whose night it is; 0 is the night before day 1. */
  night: number;
  /**
   * Everyone in who has not said they are not coming and needs a room that night: on the nights they picked, or an
   * organizer set for them, or
   * until they pick, on every night they may (the day, or two for someone international, before their first track to the day after their last).
   */
  rooms: number;
  /** Of those, who has said they are coming and picked that night, or whose nights an organizer set. */
  confirmed: number;
};

/** Rooms each night of the event's hotel, nights nobody needs yet included; none without a hotel. */
export async function hotelNights(eventId: string): Promise<HotelNight[]> {
  // The zones of those on the roster that are international to the event, by the one rule `isInternational` holds.
  const [event] = await db
    .select({
      location: events.location,
      earlyArrival: events.earlyArrival,
      earlyArrivalZones: events.earlyArrivalZones,
      startDate: events.startDate,
    })
    .from(events)
    .where(eq(events.id, eventId));
  const { rows: zoneRows } = await db.execute<{ timezone: string }>(sql`
    select distinct e.timezone from ${employees} e
     where e.timezone is not null and e.email in (select r.email from ${eventRoster} r where r.event_id = ${eventId})
     limit 600`);
  const far = event
    ? zoneRows.filter((z) => isInternational(z.timezone, event.location, event, event.startDate)).map((z) => z.timezone)
    : [];
  const farZones = far.length
    ? sql`array[${sql.join(
        far.map((z) => sql`${z}`),
        sql`, `,
      )}]::text[]`
    : sql`array[]::text[]`;
  const early = far.length > 0 ? INTERNATIONAL_EARLY_DAYS : 1;
  const { rows } = await db.execute<HotelNight>(sql`
    -- The nights run from the day (two if anyone is international) before the first day of a hotel track to the last day of one.
    with ev as (
      select e.start_date,
             min(e.start_date + t.start_day - 1) - ${early}::int as hotel_from,
             max(e.start_date + t.start_day + t.days - 1) as hotel_to
        from ${events} e join ${eventTracks} t on t.event_id = e.id
       where e.id = ${eventId} and t.hotel
       group by e.start_date
    ),
    people as (
      select r.id, rsvp.attending, r.hotel_arrival_override is not null as set_by_hand,
             coalesce(r.hotel_arrival_override, rsvp.hotel_arrival) as hotel_arrival,
             coalesce(r.hotel_departure_override, rsvp.hotel_departure) as hotel_departure,
             ev.start_date + span.first_day - 1 - (case when zone.timezone = any(${farZones}) then ${INTERNATIONAL_EARLY_DAYS}::int else 1 end) as win_from,
             ev.start_date + span.after_day - 1 as win_to
        from ${eventRoster} r
        cross join ev
        left join lateral (select v.attending, v.track_ids, v.local, v.hotel_arrival, v.hotel_departure from ${eventRsvpResponses} v
                            where v.event_id = r.event_id and v.email = r.email order by v.submitted_at desc limit 1) rsvp on true
        left join lateral (select e.timezone from ${employees} e where e.email = r.email order by e.active desc limit 1) zone on true
        -- Their hotel tracks they attend (all of theirs until they say), as hotelWindow does in track-dates.ts.
        cross join lateral (select min(t.start_day) as first_day, max(t.start_day + t.days) as after_day
                              from ${eventRosterTracks} x join ${eventTracks} t on t.id = x.track_id
                             where x.roster_id = r.id and t.hotel and (rsvp.track_ids is null or t.id = any(rsvp.track_ids))) span
       where r.event_id = ${eventId} and not r.excluded and not r."left" and span.first_day is not null
         and (rsvp.local is not true or r.hotel_arrival_override is not null)
    )
    select (n.night::date - ev.start_date + 1)::int as night,
           count(p.id) filter (where p.attending is distinct from false
                                and (case when p.hotel_arrival is null then n.night >= p.win_from and n.night < p.win_to
                                     else n.night >= p.hotel_arrival and n.night < p.hotel_departure end))::int as rooms,
           count(p.id) filter (where (p.attending or p.set_by_hand) and p.attending is distinct from false and n.night >= p.hotel_arrival and n.night < p.hotel_departure)::int as confirmed
      from ev
      cross join lateral generate_series(ev.hotel_from, ev.hotel_to - 1, interval '1 day') as n(night)
      left join people p on true
     group by n.night, ev.start_date
     order by n.night
     limit ${PAGE_SIZE}`);
  return rows;
}

// ─── Adding and changing people by hand ─────────────────────────────────────

export type RosterError = "hotel_dates" | "not_employee" | "exists" | "full" | "not_found" | "from_rules" | "unknown_track" | "invalid";

export const ROSTER_STATUS_FOR: Record<RosterError, number> = {
  hotel_dates: 400,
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

/**
 * Gives one person exactly `trackIds`, and keeps them through refreshes. Each is Required or Optional as `attendance`
 * says; a track it does not name keeps what it was, or takes the person's own space.
 */
async function pinTracks(rosterId: string, trackIds: string[], attendance: Record<string, RosterAttendance> = {}) {
  await db.transaction(async (tx) => {
    const before = new Map(
      (await tx.select().from(eventRosterTracks).where(eq(eventRosterTracks.rosterId, rosterId))).map((r) => [r.trackId, r.attendance]),
    );
    const [own] = await tx.select({ attendance: eventRoster.attendance }).from(eventRoster).where(eq(eventRoster.id, rosterId));
    await tx.delete(eventRosterTracks).where(eq(eventRosterTracks.rosterId, rosterId));
    if (trackIds.length > 0)
      await tx.insert(eventRosterTracks).values(
        trackIds.map((trackId) => ({
          rosterId,
          trackId,
          attendance: attendance[trackId] ?? before.get(trackId) ?? own?.attendance ?? "required",
        })),
      );
    await tx
      .update(eventRoster)
      .set({ tracksPinned: true, updatedAt: sql`now()` })
      .where(eq(eventRoster.id, rosterId));
  });
}

/** Puts someone added by hand on the tracks a refresh would: those whose spaces put nobody on, which take everyone. */
async function defaultTracks(eventId: string, rosterId: string) {
  await db.execute(sql`
    insert into ${eventRosterTracks} (roster_id, track_id)
    select ${rosterId}, t.id from ${eventTracks} t
     where t.event_id = ${eventId}
       and not exists (select 1 from ${eventTrackGroups} g where g.track_id = t.id and g.space in ('required', 'optional'))
       and not exists (select 1 from ${eventTrackLeaders} l where l.track_id = t.id)
       and not exists (select 1 from ${eventLeaderChoices} c where c.track_id = t.id)
    on conflict do nothing`);
}

/**
 * Adds an employee by email, as required unless `attendance` says optional; the rules never change that. Someone
 * already on it but taken off is put back, as added by hand.
 */
export async function addEmployee(
  eventId: string,
  actorId: string | null,
  email: string,
  trackIds?: string[],
  attendance: RosterAttendance = "required",
  /** Required or optional on each of `trackIds`, by track id; their own space becomes required if any is. */
  trackAttendance?: Record<string, RosterAttendance>,
  notes?: string,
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
  if (trackAttendance && (!trackIds || Object.keys(trackAttendance).some((t) => !trackIds.includes(t))))
    return { ok: false, error: "invalid" };
  const space = trackAttendance ? spaceOf(trackAttendance, attendance) : attendance;

  const [existing] = await db
    .select({ id: eventRoster.id, excluded: eventRoster.excluded })
    .from(eventRoster)
    .where(and(eq(eventRoster.eventId, eventId), eq(eventRoster.email, address)));
  if (existing && !existing.excluded) return { ok: false, error: "exists" };
  if (!existing && (await rosterSize(eventId)) >= EVENT_LIMITS.roster) return { ok: false, error: "full" };

  const id = await withRosterHistory(eventId, "hand", { email: address }, async () => {
    const [row] = existing
      ? await db
          .update(eventRoster)
          .set({
            excluded: false,
            source: "added",
            attendance: space,
            attendancePinned: true,
            addedBy: actorId,
            ...(notes !== undefined && { notes }),
            updatedAt: sql`now()`,
          })
          .where(eq(eventRoster.id, existing.id))
          .returning({ id: eventRoster.id })
      : await db
          .insert(eventRoster)
          .values({
            eventId,
            email: address,
            source: "added",
            attendance: space,
            attendancePinned: true,
            addedBy: actorId,
            notes: notes ?? "",
          })
          .returning({ id: eventRoster.id });
    if (trackIds) await pinTracks(row!.id, trackIds, trackAttendance);
    else if (!existing) await defaultTracks(eventId, row!.id);
    await assignTrackAttendance(eventId, await eventTrackRules(eventId), row!.id);
    return row!.id;
  });
  noteAudit({ target: id });
  return { ok: true, id };
}

/** Someone's own space from their tracks': required if any track requires them, else optional; `fallback` with none. */
const spaceOf = (tracks: Record<string, RosterAttendance>, fallback: RosterAttendance): RosterAttendance => {
  const all = Object.values(tracks);
  return all.length === 0 ? fallback : all.includes("required") ? "required" : "optional";
};

export type GuestInput = { firstName: string; lastName: string; role: string; email?: string | null; notes?: string };

/** Adds someone from outside the company: a first name, last name and role at least; required unless `attendance` says optional. */
export async function addGuest(
  eventId: string,
  actorId: string | null,
  guest: GuestInput,
  trackIds?: string[],
  attendance: RosterAttendance = "required",
  /** Required or optional on each of `trackIds`, by track id; their own space becomes required if any is. */
  trackAttendance?: Record<string, RosterAttendance>,
): Promise<{ ok: true; id: string } | { ok: false; error: RosterError }> {
  const email = guest.email?.trim().toLowerCase() || null;
  noteAudit({ targetLabel: email ?? `${guest.firstName} ${guest.lastName}` });
  const known = await tracksOf(eventId);
  if (trackIds?.some((t) => !known.has(t))) return { ok: false, error: "unknown_track" };
  if (trackAttendance && (!trackIds || Object.keys(trackAttendance).some((t) => !trackIds.includes(t))))
    return { ok: false, error: "invalid" };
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
      attendance: trackAttendance ? spaceOf(trackAttendance, attendance) : attendance,
      attendancePinned: true,
      addedBy: actorId,
    })
    .returning({ id: eventRoster.id });
  if (trackIds) await pinTracks(row!.id, trackIds, trackAttendance);
  else await defaultTracks(eventId, row!.id);
  await assignTrackAttendance(eventId, await eventTrackRules(eventId), row!.id);
  try {
    const after = await snapshotRoster(eventId, { rosterId: row!.id });
    await recordRosterDiff(eventId, "hand", emptySnapshot(after.trackNames), after);
  } catch (err) {
    console.error(`The roster history of event ${eventId} was not written`, err);
  }
  noteAudit({ target: row!.id });
  return { ok: true, id: row!.id };
}

export type RosterPatch = {
  excluded?: boolean;
  /** Picks their tracks by hand; null goes back to what the rules give them. */
  tracks?: string[] | null;
  /** Picks Required or Optional by hand; null goes back to what the rules give them. */
  attendance?: RosterAttendance | null;
  /** Required or optional on each of `tracks`, by track id; their own space becomes required if any is. */
  trackAttendance?: Record<string, RosterAttendance>;
  notes?: string;
  firstName?: string;
  lastName?: string;
  role?: string;
  email?: string | null;
  /** The days an organizer sets for them to check in and out of the hotel, both or neither; both null goes back to what they picked. */
  hotelArrival?: string | null;
  hotelDeparture?: string | null;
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
  if (patch.trackAttendance && (!patch.tracks || Object.keys(patch.trackAttendance).some((t) => !patch.tracks!.includes(t))))
    return { ok: false, error: "invalid" };
  const settingHotel = patch.hotelArrival !== undefined || patch.hotelDeparture !== undefined;
  if (settingHotel) {
    const { hotelArrival: arrival = null, hotelDeparture: departure = null } = patch;
    if (hotelDatesError(arrival, departure) !== null) return { ok: false, error: "hotel_dates" };
  }
  const email = patch.email === undefined ? undefined : patch.email?.trim().toLowerCase() || null;
  if (email && email !== row.email) {
    const [taken] = await db
      .select({ id: eventRoster.id })
      .from(eventRoster)
      .where(and(eq(eventRoster.eventId, eventId), eq(eventRoster.email, email)));
    if (taken) return { ok: false, error: "exists" };
  }

  await withRosterHistory(eventId, "hand", { rosterId: id }, () => applyPatch(eventId, id, patch, email, settingHotel));
  noteAudit({ detail: { ...patch } });
  return { ok: true };
}

/** Makes the changes `updateRosterEntry` has checked. */
async function applyPatch(eventId: string, id: string, patch: RosterPatch, email: string | null | undefined, settingHotel: boolean) {
  const set = {
    ...(patch.excluded !== undefined && { excluded: patch.excluded }),
    ...(patch.attendance && { attendance: patch.attendance, attendancePinned: true }),
    ...(patch.trackAttendance && {
      attendance: Object.values(patch.trackAttendance).includes("required") ? ("required" as const) : ("optional" as const),
    }),
    ...(patch.attendance === null && { attendancePinned: false }),
    ...(patch.notes !== undefined && { notes: patch.notes }),
    ...(patch.firstName !== undefined && { firstName: patch.firstName }),
    ...(patch.lastName !== undefined && { lastName: patch.lastName }),
    ...(patch.role !== undefined && { role: patch.role }),
    ...(email !== undefined && { email }),
    ...(settingHotel && { hotelArrivalOverride: patch.hotelArrival ?? null, hotelDepartureOverride: patch.hotelDeparture ?? null }),
  };
  if (Object.keys(set).length > 0)
    await db
      .update(eventRoster)
      .set({ ...set, updatedAt: sql`now()` })
      .where(eq(eventRoster.id, id));
  if (patch.tracks) await pinTracks(id, patch.tracks, patch.trackAttendance);
  if (patch.attendance && !patch.trackAttendance) {
    await db.update(eventRosterTracks).set({ attendance: patch.attendance }).where(eq(eventRosterTracks.rosterId, id));
  }
  if (patch.tracks === null) {
    await db
      .update(eventRoster)
      .set({ tracksPinned: false, updatedAt: sql`now()` })
      .where(eq(eventRoster.id, id));
    await assignTracks(eventId, await eventTrackRules(eventId), id);
  }
  const rules = await eventTrackRules(eventId);
  if (patch.attendance === null) await assignAttendance(eventId, rules, id);
  await assignTrackAttendance(eventId, rules, id);
}

/** Takes off someone added by hand. Someone the rules put on is excluded instead, so the next refresh leaves them off. */
export async function removeRosterEntry(eventId: string, id: string): Promise<{ ok: true } | { ok: false; error: RosterError }> {
  const [row] = await db
    .select({ source: eventRoster.source, email: eventRoster.email })
    .from(eventRoster)
    .where(and(eq(eventRoster.eventId, eventId), eq(eventRoster.id, id)));
  if (!row) return { ok: false, error: "not_found" };
  noteAudit({ target: id, targetLabel: row.email ?? undefined });
  if (row.source !== "added") return { ok: false, error: "from_rules" };
  await withRosterHistory(eventId, "hand", { rosterId: id }, () => db.delete(eventRoster).where(eq(eventRoster.id, id)));
  return { ok: true };
}

// ─── Following the rules ────────────────────────────────────────────────────

/**
 * Puts everyone whose tracks were not picked by hand (or just `rosterId`) on
 * the tracks they belong on: each track whose spaces put them on, and each
 * track whose spaces put nobody on, which takes the whole roster. Only what
 * differs is changed, and whoever it changes has their `updated_at` moved on.
 */
async function assignTracks(eventId: string, tracks: TrackRules[], rosterId?: string) {
  const who = rosterId ? sql`r.id = ${rosterId}` : sql`not r.tracks_pinned`;
  const touched = (changed: SQL) => sql`
    with changed as (${changed})
    update ${eventRoster} set updated_at = now() where id in (select roster_id from changed)`;
  // Off a track the event no longer has, or one that puts them off.
  await db.execute(
    touched(sql`
      delete from ${eventRosterTracks} rt using ${eventRoster} r
       where rt.roster_id = r.id and r.event_id = ${eventId} and ${who}
         and rt.track_id not in (${
           tracks.length
             ? sql.join(
                 tracks.map((t) => sql`${t.trackId}::uuid`),
                 sql`, `,
               )
             : sql`null::uuid`
         })
      returning rt.roster_id`),
  );
  for (const t of tracks) {
    const on = putsAnyoneOn(t) ? sql`coalesce(r.email in ${emailsOnTrack(t)}, false)` : sql`true`;
    await db.execute(
      touched(sql`
        delete from ${eventRosterTracks} rt using ${eventRoster} r
         where rt.roster_id = r.id and rt.track_id = ${t.trackId} and r.event_id = ${eventId} and ${who} and not ${on}
        returning rt.roster_id`),
    );
    await db.execute(
      touched(sql`
        insert into ${eventRosterTracks} (roster_id, track_id)
        select r.id, ${t.trackId}::uuid from ${eventRoster} r
         where r.event_id = ${eventId} and ${who} and ${on}
        on conflict do nothing
        returning roster_id`),
    );
  }
}

/** Marks who has left the company, on every roster, and who has come back, each in their history as HiBob's doing. */
export async function markLeavers(eventId?: string): Promise<void> {
  const { rows } = await db.execute<{
    id: string;
    event_id: string;
    email: string | null;
    left: boolean;
    tracks: string | null;
    rsvp: boolean | null;
  }>(sql`
    update ${eventRoster} r
       set "left" = not exists (select 1 from ${employees} e where e.email = r.email and e.active), updated_at = now()
     where not r.external and r.email is not null
       ${eventId ? sql`and r.event_id = ${eventId}` : sql``}
       and r."left" = exists (select 1 from ${employees} e where e.email = r.email and e.active)
    returning r.id, r.event_id, r.email, r."left",
              (select string_agg(t.name || ' (' || initcap(rt.attendance) || ')', ', ' order by t.position, t.start_day, lower(t.name))
                 from ${eventRosterTracks} rt join ${eventTracks} t on t.id = rt.track_id where rt.roster_id = r.id) as tracks,
              (select v.attending from ${eventRsvpResponses} v
                where v.event_id = r.event_id and v.email = r.email order by v.submitted_at desc limit 1) as rsvp`);
  if (rows.length === 0) return;
  try {
    await recordLeavers(rows);
  } catch (err) {
    console.error("Who left the company was not written to the roster history", err);
  }
}

/**
 * Puts everyone whose space was not picked by hand (or just `rosterId`, whatever placed them) in the space the
 * tracks give them: required if any track requires them, optional otherwise.
 */
async function assignAttendance(eventId: string, tracks: TrackRules[], rosterId?: string) {
  const who = rosterId ? sql`r.id = ${rosterId}` : sql`not r.attendance_pinned`;
  const space = sql`case when r.email in ${emailsRequired(tracks)} then 'required' else 'optional' end`;
  await db.execute(sql`
    update ${eventRoster} r set attendance = ${space}, updated_at = now()
     where r.event_id = ${eventId} and ${who} and not r.external and r.email is not null and not r.tracks_pinned
       and r.attendance is distinct from ${space}`);
}

/**
 * Sets, track by track, whether each of someone's tracks requires them (or just `rosterId`, or everyone): by that
 * track's own Required group, so someone can be required for one track and optional for another. Someone whose
 * space was picked by hand, or a guest, is in that space on every track of theirs. Someone whose tracks were picked by
 * hand keeps what was picked for each.
 */
async function assignTrackAttendance(eventId: string, tracks: TrackRules[], rosterId?: string) {
  const who = rosterId ? sql`r.id = ${rosterId}` : sql`true`;
  await db.execute(sql`
    update ${eventRosterTracks} rt set attendance = r.attendance
      from ${eventRoster} r
     where rt.roster_id = r.id and r.event_id = ${eventId} and ${who}
       and not r.tracks_pinned and (r.attendance_pinned or r.external or r.email is null) and rt.attendance is distinct from r.attendance`);
  for (const t of tracks) {
    const space = sql`case when r.email in ${emailsRequiredOnTrack(t)} then 'required' else 'optional' end`;
    await db.execute(sql`
      update ${eventRosterTracks} rt set attendance = ${space}
        from ${eventRoster} r
       where rt.roster_id = r.id and rt.track_id = ${t.trackId} and r.event_id = ${eventId} and ${who}
         and not r.tracks_pinned and not r.attendance_pinned and not r.external and r.email is not null
         and rt.attendance is distinct from ${space}`);
  }
}

/** Whom the rules placed and no track puts on any more; with no track putting anyone on, nobody. */
function leavingCondition(eventId: string, tracks: TrackRules[]): SQL {
  const out = anyIncludes(tracks) ? sql`r.email not in ${emailsInScope(tracks)}` : sql`false`;
  return sql`r.event_id = ${eventId} and r.source in ('rule', 'leader') and not r.excluded and ${out}`;
}

/**
 * Brings one roster up to date with its tracks' rules: whom some track puts on
 * now is on it; whom the rules put on and no track still does is off; everyone
 * is required or optional as the tracks have them; and everyone is on the
 * tracks that put them on, and on every track that puts nobody on. Anyone
 * added or taken off by hand stays as they are. With no track putting anyone
 * on, the roster keeps whom it has.
 *
 * What it changes is written to each person's history as `cause`; with null it is not, for a caller that writes
 * it down around more than the refresh (`withRosterHistory`), as a Leader Choice save does.
 */
export async function refreshRoster(
  eventId: string,
  cause: RosterChangeCause | null = "refresh",
): Promise<{ ok: true; joined: number; dropped: number } | { ok: false; error: "not_found" }> {
  const [event] = await db.select({ id: events.id }).from(events).where(eq(events.id, eventId));
  if (!event) return { ok: false, error: "not_found" };
  const counts = cause ? await withRosterHistory(eventId, cause, null, () => followRules(eventId)) : await followRules(eventId);
  return { ok: true, ...counts };
}

async function followRules(eventId: string): Promise<{ joined: number; dropped: number }> {
  await markLeavers(eventId);

  const tracks = await eventTrackRules(eventId);
  let joined = 0;
  if (anyIncludes(tracks)) {
    const added = await db.execute(sql`
      insert into ${eventRoster} (event_id, email, source, attendance)
      select ${eventId}, m.email,
             case when exists (select 1 from ${eventLeaderChoices} c where c.event_id = ${eventId} and c.email = m.email and c.choice <> 'no')
                  then 'leader' else 'rule' end,
             case when m.email in ${emailsRequired(tracks)} then 'required' else 'optional' end
        from (select distinct ${employees.email} as email from ${employees} where ${inScope(tracks)}) m
       where (select count(*) from ${eventRoster} where event_id = ${eventId}) < ${EVENT_LIMITS.roster}
      on conflict (event_id, email) where email is not null do nothing`);
    joined = added.rowCount ?? 0;
  }
  const removed = await db.execute(sql`delete from ${eventRoster} r where ${leavingCondition(eventId, tracks)}`);
  const dropped = removed.rowCount ?? 0;
  if (anyIncludes(tracks)) await assignAttendance(eventId, tracks);
  await assignTracks(eventId, tracks);
  await assignTrackAttendance(eventId, tracks);
  await db.update(events).set({ rosterRefreshedAt: new Date() }).where(eq(events.id, eventId));
  return { joined, dropped };
}

/** Refreshes every roster with a track that has `ruleGroupId` in one of its spaces; how many it refreshed. */
export async function refreshRostersUsing(ruleGroupId: string): Promise<number> {
  const rows = await db.execute<{ id: string }>(sql`
    select e.id from ${events} e
     where exists (select 1 from ${eventTracks} t join ${eventTrackGroups} g on g.track_id = t.id
                    where t.event_id = e.id and g.rule_group_id = ${ruleGroupId})
       and e.status = 'active'
     order by e.start_date desc
     limit ${PAGE_SIZE}`);
  for (const r of rows.rows) await refreshRoster(r.id, "rules");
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
       where start_date >= current_date - 30 and status = 'active'
       order by start_date
       limit ${PAGE_SIZE}`);
    for (const r of rows) await refreshRoster(r.id, "sync");
  } catch (err) {
    console.error("Event rosters were not refreshed after the HiBob sync", err);
  }
}
