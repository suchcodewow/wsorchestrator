/**
 * Events: listing, reading, creating, changing and removing them, with their
 * tracks and Additional Staff. Who may do which is decided by the routes from
 * `eventLevelFor`; what an Edit level may not do here is grant or take away
 * the Admin level, which is an Events Administrator's alone.
 */

import "server-only";

import { and, asc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  EVENT_ACCESS_LEVELS,
  EVENT_LIMITS,
  EVENT_STATUSES,
  additionalStaff,
  eventRoster,
  eventRuleGroups,
  eventTrackGroups,
  scheduleSessionStaff,
  scheduleSessions,
  eventTracks,
  events,
  facilities,
  users,
  type EventAccessLevel,
  type EventQuestion,
  type EventStatus,
} from "@/db/schema";
import { noteAudit } from "@/lib/audit-context";
import { employeeName } from "@/lib/employee-name";
import { namedOn } from "@/lib/events/access";
import { managersAmong, setTrackLeaders, trackLeadersOf } from "@/lib/events/leader-choice";
import { refreshRoster } from "@/lib/events/roster";
import { setTrackTeams, trackTeamsOf } from "@/lib/events/track-teams";
import { NO_SPACES, rosterSpacesSchema, setTrackSpaces, trackSpacesOf, type RosterSpaceGroups } from "@/lib/events/roster-spaces";
import { MAX_EARLY_ARRIVAL_ZONES } from "@/lib/events/regions";
import { isTimeZone } from "@/lib/timezones";
import { trackDatesOf, trackDaysOf, type TrackDays } from "@/lib/events/track-dates";
import type { EventSort } from "@/lib/list-specs";
import { pageWindow, toPage, type ListQuery, type Page } from "@/lib/paging";
import { orderFor, searchAny } from "@/lib/paging-sql";
import { isForeignKeyViolation } from "@/lib/scheduler/pg-errors";

export type EventRow = {
  id: string;
  name: string;
  location: string;
  /** Its first day: the start of its earliest track. */
  startDate: string;
  /** Its last day: the end of its latest track. */
  endDate: string;
  status: EventStatus;
  tracks: number;
  /** Everyone in scope, less anyone taken off or who has left. */
  roster: number;
  /** The names of the rule groups in its tracks' Required spaces, in name order and comma-separated; null for none. */
  ruleGroupName: string | null;
};

const lastDay = sql<number>`coalesce((select max(t.start_day + t.days - 1) from ${eventTracks} t where t.event_id = ${events}.id), 1)`;
/** An event's last day, from its tracks: `YYYY-MM-DD`. */
export const endDate = sql<string>`(${events.startDate} + (${lastDay} - 1))::text`;
const trackCount = sql<number>`(select count(*)::int from ${eventTracks} t where t.event_id = ${events}.id)`;
const rosterCount = sql<number>`(select count(*)::int from ${eventRoster} r where r.event_id = ${events}.id and not r.excluded and not r."left")`;
const groupName = sql<string | null>`(select string_agg(distinct g.name, ', ')
    from ${eventTracks} t join ${eventTrackGroups} s on s.track_id = t.id join ${eventRuleGroups} g on g.id = s.rule_group_id
   where t.event_id = ${events}.id and s.space = 'required')`;

const SORT_COLUMNS = {
  startDate: events.startDate,
  name: sql`lower(${events.name})`,
  location: sql`lower(nullif(${events.location}, ''))`,
  roster: rosterCount,
} as const;

/**
 * One page of events: every one for someone who sees them all, otherwise
 * those `email` is named on. Complete ones only with `includeComplete`.
 */
export async function listEvents(
  query: ListQuery<EventSort>,
  viewer: { all: boolean; email: string | null },
  includeComplete: boolean,
): Promise<Page<EventRow>> {
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select({
      id: events.id,
      name: events.name,
      location: events.location,
      startDate: events.startDate,
      endDate,
      status: events.status,
      tracks: trackCount,
      roster: rosterCount,
      ruleGroupName: groupName,
    })
    .from(events)
    .where(
      and(
        viewer.all ? undefined : viewer.email ? namedOn(viewer.email, sql`${events}.id`) : sql`false`,
        includeComplete ? undefined : eq(events.status, "active"),
        searchAny(query.q, [events.name, events.location]),
      ),
    )
    .orderBy(...orderFor(SORT_COLUMNS[query.sort], query.dir, sql`lower(${events.name})`, events.id))
    .limit(limit)
    .offset(offset);
  return toPage(rows, query.page);
}

/** One track: its dates, and the same as days of the event (`startDay` is the event day its day 1 falls on). */
export type TrackRow = {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  startDay: number;
  days: number;
  /** Whether Harness books a hotel for it. */
  hotel: boolean;
  /** The rule groups in each of its spaces; with no Required or Optional group, it takes the whole roster. */
  spaces: RosterSpaceGroups;
  /** Its Leader Choice: who decides for their own org on it, in name order. */
  leaders: { email: string; name: string | null }[];
  /** Its Required Teams: each head and everyone reporting up to them is required on it, in name order. */
  teams: { email: string; name: string | null }[];
  sessions: number;
};

export type EventStaffMember = { email: string; level: EventAccessLevel; name: string | null };

export type EventDetail = {
  id: string;
  name: string;
  /** The IANA time zone it is held in, or blank. */
  location: string;
  /** Whether those far from `location` may arrive two days early, and how many time zones away that is. */
  earlyArrival: boolean;
  earlyArrivalZones: number;
  startDate: string;
  endDate: string;
  status: EventStatus;
  facilityId: string | null;
  facilityName: string | null;
  rosterRefreshedAt: Date | null;
  rsvpIntroduction: string;
  rsvpQuestions: EventQuestion[];
  rsvpTemplateId: string | null;
  tracks: TrackRow[];
  /** Everyone on its Additional Staff, Admin first. */
  staff: EventStaffMember[];
};

export async function eventTracksOf(eventId: string): Promise<TrackRow[]> {
  const rows = await db
    .select({
      eventStart: events.startDate,
      id: eventTracks.id,
      name: eventTracks.name,
      startDay: eventTracks.startDay,
      days: eventTracks.days,
      hotel: eventTracks.hotel,
      sessions: sql<number>`(select count(*)::int from ${scheduleSessions} s where s.event_track_id = ${eventTracks}.id)`,
    })
    .from(eventTracks)
    .innerJoin(events, eq(events.id, eventTracks.eventId))
    .where(eq(eventTracks.eventId, eventId))
    .orderBy(asc(eventTracks.position), eventTracks.createdAt)
    .limit(EVENT_LIMITS.tracks);
  const ids = rows.map((t) => t.id);
  const [spaces, leaders, teams] = await Promise.all([trackSpacesOf(ids), trackLeadersOf(ids), trackTeamsOf(ids)]);
  return rows.map(({ eventStart, ...t }) => ({
    ...t,
    spaces: spaces.get(t.id)!,
    leaders: leaders.get(t.id) ?? [],
    teams: teams.get(t.id) ?? [],
    ...trackDatesOf(eventStart, t),
  }));
}

/** Everyone named on an event's Additional Staff, with the name HiBob or their account gives them. */
export async function staffOf(eventId: string): Promise<EventStaffMember[]> {
  return db
    .select({
      email: additionalStaff.email,
      level: additionalStaff.level,
      // `additional_staff.email` is written out: a column interpolated here prints bare, and inside the
      // subquery a bare `email` is the employee's own, so everyone got the first employee's name.
      name: sql<string | null>`coalesce(
        ${employeeName(sql`additional_staff.email`)},
        (select nullif(u.name, '') from ${users} u where lower(u.email) = additional_staff.email limit 1))`,
    })
    .from(additionalStaff)
    .where(eq(additionalStaff.eventId, eventId))
    .orderBy(sql`array_position(array['admin', 'edit', 'view'], ${additionalStaff.level})`, additionalStaff.email)
    .limit(EVENT_LIMITS.staff);
}

export async function getEvent(id: string): Promise<EventDetail | null> {
  const [row] = await db
    .select({
      id: events.id,
      name: events.name,
      location: events.location,
      earlyArrival: events.earlyArrival,
      earlyArrivalZones: events.earlyArrivalZones,
      startDate: events.startDate,
      endDate,
      status: events.status,
      facilityId: events.facilityId,
      facilityName: sql<string | null>`(select f.name from ${facilities} f where f.id = ${events}.facility_id)`,
      rosterRefreshedAt: events.rosterRefreshedAt,
      rsvpIntroduction: events.rsvpIntroduction,
      rsvpQuestions: events.rsvpQuestions,
      rsvpTemplateId: events.rsvpTemplateId,
    })
    .from(events)
    .where(eq(events.id, id));
  if (!row) return null;
  const [tracks, staff] = await Promise.all([eventTracksOf(id), staffOf(id)]);
  return { ...row, tracks, staff };
}

/** The name an event goes by in audit records and dialogs. */
export async function eventName(id: string): Promise<string | null> {
  const [row] = await db.select({ name: events.name }).from(events).where(eq(events.id, id));
  return row?.name ?? null;
}

// ─── Creating and changing ──────────────────────────────────────────────────

export const isoDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), "a date");

export const trackInputSchema = z.object({
  /** A track it has already, to keep it, its schedule and who is on it. Left out, the track is new. */
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(EVENT_LIMITS.name),
  startDate: isoDay,
  endDate: isoDay,
  /** Whether Harness books a hotel for it, for everyone who attends it, on its days. Left out, a track it has keeps its own, and a new one has none. */
  hotel: z.boolean().optional(),
  /** The rule groups in each of its spaces; with no Required or Optional group, it takes the whole roster. */
  spaces: rosterSpacesSchema.default(NO_SPACES),
  /** Its Leader Choice, by email: each must manage someone. Left out, a track it has keeps its own, and a new one has none. */
  leaders: z.array(z.string().trim().toLowerCase().email().max(320)).max(EVENT_LIMITS.trackLeaders).optional(),
  /** Its Required Teams, by email: each and everyone reporting up to them is required on it. Left out, a track keeps its own, and a new one has none. */
  teams: z.array(z.string().trim().toLowerCase().email().max(320)).max(EVENT_LIMITS.trackTeams).optional(),
  /** For a new track: another event's track whose schedule it starts with. */
  copyFrom: z.string().uuid().optional(),
});

/** Every track of an event, whose dates together must make days `trackDaysOf` can count. */
const tracksSchema = z
  .array(trackInputSchema)
  .min(1)
  .max(EVENT_LIMITS.tracks)
  .superRefine((tracks, ctx) => {
    const counted = trackDaysOf(tracks);
    if ("error" in counted) ctx.addIssue({ code: "custom", message: counted.error });
  });

export const staffInputSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  level: z.enum(EVENT_ACCESS_LEVELS),
});

/** A body that still sends the Additional Staff as `access`, as callers did before, sends them as `staff`. */
function staffNamedAccess(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || !("access" in raw) || "staff" in raw) return raw;
  const { access, ...rest } = raw as Record<string, unknown>;
  return { ...rest, staff: access };
}

/** An IANA time zone, or blank for none. */
const zoneSchema = z.union([z.string().refine(isTimeZone, "not a time zone"), z.literal("")]);
const earlyZonesSchema = z.number().int().min(0).max(MAX_EARLY_ARRIVAL_ZONES);

const eventFields = z.object({
  name: z.string().trim().min(1).max(EVENT_LIMITS.name),
  location: zoneSchema.default(""),
  earlyArrival: z.boolean().default(false),
  earlyArrivalZones: earlyZonesSchema.default(3),
  status: z.enum(EVENT_STATUSES).default("active"),
  facilityId: z.string().uuid().nullable().default(null),
  tracks: tracksSchema,
  staff: z.array(staffInputSchema).max(EVENT_LIMITS.staff).default([]),
});

export const eventInputSchema = z.preprocess(staffNamedAccess, eventFields);

export const eventPatchSchema = z.preprocess(
  staffNamedAccess,
  z
    .object({
      name: z.string().trim().min(1).max(EVENT_LIMITS.name),
      location: zoneSchema,
      earlyArrival: z.boolean(),
      earlyArrivalZones: earlyZonesSchema,
      status: z.enum(EVENT_STATUSES),
      facilityId: z.string().uuid().nullable(),
      tracks: tracksSchema,
      staff: z.array(staffInputSchema).max(EVENT_LIMITS.staff),
    })
    .partial(),
);

export type EventInput = z.infer<typeof eventInputSchema>;
export type EventPatch = z.infer<typeof eventPatchSchema>;

export type EventError =
  "not_found" | "unknown_track" | "unknown_reference" | "duplicate_staff" | "admin_only" | "invalid_dates" | "not_leader";

export const EVENT_STATUS_FOR: Record<EventError, number> = {
  not_found: 404,
  unknown_track: 400,
  unknown_reference: 400,
  duplicate_staff: 400,
  admin_only: 403,
  invalid_dates: 400,
  not_leader: 400,
};

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Failure = { ok: false; error: EventError };

class Refused extends Error {
  constructor(readonly error: EventError) {
    super(error);
  }
}

/**
 * Makes `tracks` exactly the event's tracks, in order, copying a schedule into
 * each new one that names a source, and moves the event's day 1 to the
 * earliest of them. A track's sessions keep their day of the track, so moving
 * its dates moves its schedule with it.
 */
async function setTracks(tx: Tx, eventId: string, actorId: string, input: z.infer<typeof trackInputSchema>[]) {
  const counted = trackDaysOf(input);
  // The schema refused these already; this is for a caller that skipped it.
  if ("error" in counted) throw new Refused("invalid_dates");
  // A leader already on a track stays though they no longer manage anyone; only one newly named must.
  const kept = await trackLeadersOf(input.flatMap((t) => (t.id ? [t.id] : [])));
  const named = input.flatMap((t) => (t.leaders ?? []).filter((e) => !kept.get(t.id ?? "")?.some((l) => l.email === e)));
  if (named.length > 0) {
    const managers = await managersAmong(named);
    if (named.some((e) => !managers.has(e))) throw new Refused("not_leader");
  }
  await tx.update(events).set({ startDate: counted.startDate }).where(eq(events.id, eventId));
  const tracks = input.map((t, i) => ({ ...t, ...(counted.tracks[i] as TrackDays) }));
  const keep = tracks.flatMap((t) => (t.id ? [t.id] : []));
  if (keep.length > 0) {
    const mine = await tx
      .select({ id: eventTracks.id })
      .from(eventTracks)
      .where(and(eq(eventTracks.eventId, eventId), inArray(eventTracks.id, keep)));
    if (mine.length !== new Set(keep).size) throw new Refused("unknown_track");
  }
  await tx.delete(eventTracks).where(and(eq(eventTracks.eventId, eventId), keep.length > 0 ? notInArray(eventTracks.id, keep) : undefined));
  for (const [position, t] of tracks.entries()) {
    const values = {
      name: t.name,
      position,
      startDay: t.startDay,
      days: t.days,
      ...(t.hotel !== undefined && { hotel: t.hotel }),
    };
    if (t.id) {
      await tx.update(eventTracks).set(values).where(eq(eventTracks.id, t.id));
      await setTrackSpaces(tx, t.id, t.spaces);
      if (t.leaders) await setTrackLeaders(tx, t.id, t.leaders, actorId);
      if (t.teams) await setTrackTeams(tx, t.id, t.teams, actorId);
      // Days a shorter track no longer has take their sessions with them.
      await tx.delete(scheduleSessions).where(and(eq(scheduleSessions.eventTrackId, t.id), sql`${scheduleSessions.day} > ${t.days}`));
      continue;
    }
    const [made] = await tx
      .insert(eventTracks)
      .values({ ...values, eventId })
      .returning({ id: eventTracks.id });
    await setTrackSpaces(tx, made!.id, t.spaces);
    if (t.leaders) await setTrackLeaders(tx, made!.id, t.leaders, actorId);
    if (t.teams) await setTrackTeams(tx, made!.id, t.teams, actorId);
    if (t.copyFrom) {
      // Each session comes across with its staff; rooms stay behind, since the
      // source may be held somewhere else.
      await tx.execute(sql`
        with src as (
          select s.*, gen_random_uuid() as new_id
            from ${scheduleSessions} s
           where s.event_track_id = ${t.copyFrom} and s.day <= ${t.days}
        ), made as (
          insert into ${scheduleSessions} (id, event_id, event_track_id, track, day, start_minute, minutes, lane, kind, audience,
                                          name, description, emoji, color, created_by)
          select new_id, ${eventId}, ${made!.id}, ${made!.id}::text, day, start_minute, minutes, lane, kind, audience,
                 name, description, emoji, color, ${actorId}
            from src
          returning id
        )
        insert into ${scheduleSessionStaff} (session_id, email, leader, room_id, position)
        select src.new_id, st.email, st.leader, null, st.position
          from src join ${scheduleSessionStaff} st on st.session_id = src.id
         where src.new_id in (select id from made)`);
    }
  }
}

/**
 * Makes `staff` exactly the event's Additional Staff. Unless `grantsAdmin`,
 * anyone at Admin stays at Admin and nobody new is made one.
 */
async function setStaff(tx: Tx, eventId: string, actorId: string, staff: z.infer<typeof staffInputSchema>[], grantsAdmin: boolean) {
  if (new Set(staff.map((a) => a.email)).size !== staff.length) throw new Refused("duplicate_staff");
  const before = await tx
    .select({ email: additionalStaff.email, level: additionalStaff.level })
    .from(additionalStaff)
    .where(eq(additionalStaff.eventId, eventId))
    .limit(EVENT_LIMITS.staff);
  if (!grantsAdmin) {
    const admins = new Set(before.filter((a) => a.level === "admin").map((a) => a.email));
    const after = new Set(staff.filter((a) => a.level === "admin").map((a) => a.email));
    if (admins.size !== after.size || [...admins].some((e) => !after.has(e))) throw new Refused("admin_only");
  }
  await tx.delete(additionalStaff).where(eq(additionalStaff.eventId, eventId));
  if (staff.length > 0) {
    const was = new Map(before.map((a) => [a.email, a]));
    await tx
      .insert(additionalStaff)
      .values(staff.map((a) => ({ eventId, email: a.email, level: a.level, addedBy: was.has(a.email) ? undefined : actorId })));
  }
}

async function guarded<T>(work: () => Promise<T>): Promise<T | Failure> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof Refused) return { ok: false, error: err.error };
    if (isForeignKeyViolation(err)) return { ok: false, error: "unknown_reference" };
    throw err;
  }
}

/**
 * Creates an event. Pass `asManager` for an Events Manager, who may not name
 * anyone else at Admin and is put on the event's Additional Staff at Admin
 * themselves, so the event is theirs to administer. An Events Administrator
 * passes nothing.
 */
export async function createEvent(
  actorId: string,
  input: EventInput,
  asManager?: { email: string | null },
): Promise<{ ok: true; id: string } | Failure> {
  noteAudit({ targetLabel: input.name });
  let staff = input.staff;
  if (asManager) {
    if (staff.some((a) => a.level === "admin")) return { ok: false, error: "admin_only" };
    const email = asManager.email?.toLowerCase();
    if (email) staff = [...staff.filter((a) => a.email !== email), { email, level: "admin" }];
  }
  const result = await guarded(() =>
    db.transaction(async (tx) => {
      const [row] = await tx
        .insert(events)
        .values({
          name: input.name,
          location: input.location,
          earlyArrival: input.earlyArrival,
          earlyArrivalZones: input.earlyArrivalZones,
          status: input.status,
          // Day 1 until its tracks are saved, which set it.
          startDate: input.tracks[0]!.startDate,
          facilityId: input.facilityId,
          createdBy: actorId,
        })
        .returning({ id: events.id });
      await setTracks(tx, row!.id, actorId, input.tracks);
      await setStaff(tx, row!.id, actorId, staff, true);
      return { ok: true as const, id: row!.id };
    }),
  );
  if (!result.ok) return result;
  noteAudit({ target: result.id, detail: { tracks: input.tracks.length, staff: staff.length } });
  await refreshAfterSave(result.id);
  return result;
}

/**
 * Brings the roster up to date after the event itself has saved. A failure is
 * logged rather than answered: the event is saved, and saying it was not only
 * invites a second copy. The roster tab's Refresh, or the next HiBob sync, tries again.
 */
async function refreshAfterSave(eventId: string) {
  try {
    await refreshRoster(eventId, "event");
  } catch (err) {
    console.error(`The roster of event ${eventId} was not refreshed after saving it`, err);
  }
}

/** Changes an event; `grantsAdmin` is whether the actor may add or remove someone at Admin. */
/**
 * Changes an event. Unless `grantsAdmin`, nobody is made Admin or taken off it;
 * `managesStaff` false is someone at Edit, who changes everything of it but
 * who is on its Additional Staff.
 */
export async function updateEvent(
  id: string,
  actorId: string,
  patch: EventPatch,
  grantsAdmin: boolean,
  managesStaff = true,
): Promise<{ ok: true } | Failure> {
  const name = await eventName(id);
  if (name === null) return { ok: false, error: "not_found" };
  if (patch.staff !== undefined && !managesStaff) return { ok: false, error: "admin_only" };
  noteAudit({ target: id, targetLabel: patch.name ?? name });
  const result = await guarded(() =>
    db.transaction(async (tx) => {
      const { tracks, staff, ...fields } = patch;
      if (Object.keys(fields).length > 0)
        await tx
          .update(events)
          .set({ ...fields, updatedAt: new Date() })
          .where(eq(events.id, id));
      else await tx.update(events).set({ updatedAt: new Date() }).where(eq(events.id, id));
      if (tracks) await setTracks(tx, id, actorId, tracks);
      if (staff) await setStaff(tx, id, actorId, staff, grantsAdmin);
      return { ok: true as const };
    }),
  );
  if (!result.ok) return result;
  noteAudit({
    detail: {
      ...patch,
      ...(patch.tracks && { tracks: patch.tracks.length }),
      ...(patch.staff && { staff: patch.staff.map((a) => `${a.email}:${a.level}`) }),
    },
  });
  if (patch.tracks) await refreshAfterSave(id);
  return result;
}

/** Removes an event with its tracks, schedule, roster and RSVPs. */
export async function deleteEvent(id: string): Promise<{ ok: true } | Failure> {
  const [row] = await db.delete(events).where(eq(events.id, id)).returning({ name: events.name });
  if (!row) return { ok: false, error: "not_found" };
  noteAudit({ target: id, targetLabel: row.name });
  return { ok: true };
}

export type TrackSource = { eventId: string; eventName: string; startDate: string; tracks: TrackRow[] };

/** Recent events whose tracks a new or changed event can copy, latest first, among those `viewer` can open. */
export async function trackSources(viewer: { all: boolean; email: string | null }, exceptId: string | null): Promise<TrackSource[]> {
  const rows = await db
    .select({ id: events.id, name: events.name, startDate: events.startDate })
    .from(events)
    .where(
      and(
        viewer.all ? undefined : viewer.email ? namedOn(viewer.email, sql`${events}.id`) : sql`false`,
        exceptId ? sql`${events.id} <> ${exceptId}` : undefined,
      ),
    )
    .orderBy(sql`${events.startDate} desc`, events.id)
    .limit(20);
  return Promise.all(
    rows.map(async (e) => ({ eventId: e.id, eventName: e.name, startDate: e.startDate, tracks: await eventTracksOf(e.id) })),
  );
}
