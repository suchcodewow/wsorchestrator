/**
 * An event's schedule, on the Training scheduler: its tracks' days of sessions
 * in `schedule_sessions`, written and checked by `lib/scheduler/schedule.ts`
 * through an event `ScheduleOwner`, so an event and a bootcamp share every
 * rule of laying out, staffing and clashing.
 *
 * Who can run a session is the event's staff: every Events Administrator and
 * everyone named on the event's Additional Staff, at any level. A session is
 * main, breakout or unstructured; a breakout splits the track's roster among
 * its instructors, and has "No assessment", since eVals scores a bootcamp class.
 * It is taught to All or the General group, which for now are the same people:
 * everyone on its track.
 */

import "server-only";

import { and, eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { EVENT_LIMITS, EVENT_SESSION_AUDIENCES, additionalStaff, eventTracks, events, facilities, users } from "@/db/schema";
import { employeeNameOf } from "@/lib/evals/roster";
import { rosterCounts, trackAttendees } from "@/lib/events/roster";
import { roomsOf as facilityRoomsOf, type RoomRow } from "@/lib/scheduler/facilities";
import {
  layoutSchemaFor,
  loadOwnedDays,
  outsideOf,
  sessionInputSchema,
  sessionPatchSchema,
  type Instructor,
  type OutsideSession,
  type ScheduleOwner,
  type SessionRow,
} from "@/lib/scheduler/schedule";

/** An event as its schedule needs it: its facility for rooms, and its tracks in order. */
export type ScheduleEvent = {
  id: string;
  name: string;
  startDate: string;
  facilityId: string | null;
  facilityName: string | null;
  /** `startDay` is the day of the event its day 1 falls on. */
  tracks: { id: string; name: string; startDay: number; days: number }[];
};

export async function scheduleEvent(id: string): Promise<ScheduleEvent | null> {
  const [event] = await db
    .select({
      id: events.id,
      name: events.name,
      startDate: events.startDate,
      facilityId: events.facilityId,
      facilityName: facilities.name,
    })
    .from(events)
    .leftJoin(facilities, eq(facilities.id, events.facilityId))
    .where(eq(events.id, id));
  if (!event) return null;
  const tracks = await db
    .select({ id: eventTracks.id, name: eventTracks.name, startDay: eventTracks.startDay, days: eventTracks.days })
    .from(eventTracks)
    .where(eq(eventTracks.eventId, id))
    .orderBy(eventTracks.position, eventTracks.createdAt)
    .limit(EVENT_LIMITS.tracks);
  return { ...event, tracks };
}

export function eventOwner(event: ScheduleEvent): ScheduleOwner {
  const names = new Map(event.tracks.map((t) => [t.id, t.name]));
  return {
    kind: "event",
    id: event.id,
    startDate: event.startDate,
    facilityId: event.facilityId,
    pool: () => eventInstructorPool(event.id),
    tracks: event.tracks.map((t) => ({ key: t.id, days: t.days, firstDay: t.startDay })),
    label: (s) => `${s.name} (${event.name}, ${names.get(s.track) ?? "a track"} day ${s.day})`,
    scheduleLabel: `Schedule of ${event.name}`,
  };
}

/** Everyone who can run a session at this event: Events Administrators, then the people on its Additional Staff. */
export async function eventInstructorPool(eventId: string): Promise<Instructor[]> {
  const [admins, named] = await Promise.all([
    db
      .select({ email: sql<string>`lower(${users.email})`, name: users.name })
      .from(users)
      .where(and(sql`${users.email} is not null`, or(eq(users.eventsRole, "administrator"), eq(users.isPlatformAdmin, true))))
      .orderBy(sql`lower(coalesce(nullif(${users.name}, ''), ${users.email}))`)
      .limit(100),
    db
      .select({
        email: additionalStaff.email,
        name: sql<string>`coalesce(
          (select nullif(u.name, '') from ${users} u where lower(u.email) = ${additionalStaff.email} order by u.id limit 1),
          nullif(${employeeNameOf(sql`${additionalStaff.email}`)}, ''),
          ${additionalStaff.email})`,
      })
      .from(additionalStaff)
      .where(eq(additionalStaff.eventId, eventId))
      .orderBy(additionalStaff.email)
      .limit(EVENT_LIMITS.staff),
  ]);
  const pool = new Map<string, Instructor>();
  for (const a of admins) pool.set(a.email, { email: a.email, fullName: a.name || a.email, role: "administrator" });
  for (const p of named) if (!pool.has(p.email)) pool.set(p.email, { email: p.email, fullName: p.name, role: "staff" });
  return [...pool.values()];
}

export type EventSchedule = {
  event: ScheduleEvent;
  /** The facility's rooms, in order; none when the event is held at no facility. */
  rooms: RoomRow[];
  instructors: Instructor[];
  /** Each track's days, by track id: `days[trackId][d]` is day d + 1. */
  days: Record<string, SessionRow[][]>;
  /** Other bootcamps' and events' sessions its people or rooms are in on its days, for clashes across schedules. */
  outside: OutsideSession[];
  /** How many on the roster attend each track, by track id, as its columns count them. */
  attendees: Record<string, number>;
  /** Who each track's breakouts are taught to, by email, by track id: the first `SCHEDULE_LIMITS.groupPeople` of each. */
  taught: Record<string, string[]>;
};

/** The whole schedule, as the schedule page draws it. */
export async function loadEventSchedule(eventId: string): Promise<EventSchedule | null> {
  const event = await scheduleEvent(eventId);
  if (!event) return null;
  const owner = eventOwner(event);
  const [rooms, instructors, days, counts, taught] = await Promise.all([
    event.facilityId ? facilityRoomsOf(event.facilityId) : Promise.resolve([]),
    eventInstructorPool(eventId),
    loadOwnedDays(owner),
    rosterCounts(eventId),
    Promise.all(event.tracks.map(async (t) => [t.id, (await trackAttendees(eventId, t.id)).attendees.map((a) => a.email)] as const)),
  ]);
  return {
    event,
    rooms,
    instructors,
    days,
    outside: await outsideOf(owner, instructors),
    attendees: counts.tracks,
    taught: Object.fromEntries(taught),
  };
}

// ─── Editing ────────────────────────────────────────────────────────────────

/** The kinds an event session may be: breakouts too, which split the track's roster among its instructors. */
const EVENT_KINDS = ["main", "breakout", "unstructured"] as const;

export const eventSessionInputSchema = sessionInputSchema
  .omit({ track: true, audience: true, assessmentId: true, noAssessment: true, kind: true, day: true })
  .extend({
    track: z.string().uuid(),
    day: z.number().int().min(1).max(EVENT_LIMITS.trackDays),
    kind: z.enum(EVENT_KINDS),
    audience: z.enum(EVENT_SESSION_AUDIENCES).optional(),
  });

export const eventSessionPatchSchema = sessionPatchSchema
  .omit({ audience: true, assessmentId: true, noAssessment: true, kind: true })
  .extend({ kind: z.enum(EVENT_KINDS), audience: z.enum(EVENT_SESSION_AUDIENCES) })
  .partial();

export const eventLayoutSchema = layoutSchemaFor(z.string().uuid(), EVENT_LIMITS.tracks);
