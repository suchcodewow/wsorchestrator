/**
 * An event's schedule, on the Training scheduler: its tracks' days of sessions
 * in `schedule_sessions`, written and checked by `lib/scheduler/schedule.ts`
 * through an event `ScheduleOwner`, so an event and a bootcamp share every
 * rule of laying out, staffing and clashing.
 *
 * Who can run a session is the event's staff: every Events Administrator and
 * everyone named on the event's Additional Staff, at any level. A session is
 * main or unstructured; breakouts and their eVals assessments are a bootcamp's.
 * It is taught to All or the General group, which for now are the same people:
 * everyone on its track.
 */

import "server-only";

import { and, eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { EVENT_LIMITS, EVENT_SESSION_AUDIENCES, SCHEDULE_LIMITS, eventAccess, eventTracks, events, facilities, users } from "@/db/schema";
import { employeeNameOf } from "@/lib/evals/roster";
import { roomsOf as facilityRoomsOf, type RoomRow } from "@/lib/scheduler/facilities";
import {
  createOwnedSession,
  deleteOwnedSession,
  getOwnedSession,
  layoutSchemaFor,
  loadOwnedDays,
  outsideOf,
  ownerAvailability,
  ownerClashesOf,
  saveOwnedLayout,
  scheduleDayOf,
  sessionInputSchema,
  sessionPatchSchema,
  updateOwnedSession,
  type Instructor,
  type LayoutError,
  type OutsideSession,
  type ScheduleOwner,
  type SessionFailure,
  type SessionRow,
} from "@/lib/scheduler/schedule";
import type { Clash } from "@/lib/scheduler/timeline";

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
        email: eventAccess.email,
        name: sql<string>`coalesce(
          (select nullif(u.name, '') from ${users} u where lower(u.email) = ${eventAccess.email} order by u.id limit 1),
          nullif(${employeeNameOf(sql`${eventAccess.email}`)}, ''),
          ${eventAccess.email})`,
      })
      .from(eventAccess)
      .where(eq(eventAccess.eventId, eventId))
      .orderBy(eventAccess.email)
      .limit(EVENT_LIMITS.access),
  ]);
  const pool = new Map<string, Instructor>();
  for (const a of admins) pool.set(a.email, { email: a.email, fullName: a.name || a.email, role: "administrator" });
  for (const p of named) if (!pool.has(p.email)) pool.set(p.email, { email: p.email, fullName: p.name, role: "judge" });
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
};

/** The whole schedule, as the schedule page draws it. */
export async function loadEventSchedule(eventId: string): Promise<EventSchedule | null> {
  const event = await scheduleEvent(eventId);
  if (!event) return null;
  const owner = eventOwner(event);
  const [rooms, instructors, days] = await Promise.all([
    event.facilityId ? facilityRoomsOf(event.facilityId) : Promise.resolve([]),
    eventInstructorPool(eventId),
    loadOwnedDays(owner),
  ]);
  return { event, rooms, instructors, days, outside: await outsideOf(owner, instructors) };
}

// ─── Editing ────────────────────────────────────────────────────────────────

/** The kinds an event session may be; a breakout belongs to a bootcamp. */
const EVENT_KINDS = ["main", "unstructured"] as const;

export const eventSessionInputSchema = sessionInputSchema
  .omit({ track: true, audience: true, assessmentId: true, kind: true, day: true })
  .extend({
    track: z.string().uuid(),
    day: z.number().int().min(1).max(EVENT_LIMITS.trackDays),
    kind: z.enum(EVENT_KINDS),
    audience: z.enum(EVENT_SESSION_AUDIENCES).optional(),
  });

export const eventSessionPatchSchema = sessionPatchSchema
  .omit({ audience: true, assessmentId: true, kind: true })
  .extend({ kind: z.enum(EVENT_KINDS), audience: z.enum(EVENT_SESSION_AUDIENCES) })
  .partial();

export const eventLayoutSchema = layoutSchemaFor(z.string().uuid(), EVENT_LIMITS.tracks);

type Loaded = { event: ScheduleEvent; owner: ScheduleOwner };

async function owned(eventId: string): Promise<Loaded | null> {
  const event = await scheduleEvent(eventId);
  return event ? { event, owner: eventOwner(event) } : null;
}

const notFound = { ok: false as const, error: "not_found" as const };

export async function createEventSession(
  actorId: string,
  eventId: string,
  input: z.infer<typeof eventSessionInputSchema>,
): Promise<{ ok: true; session: SessionRow } | SessionFailure> {
  const found = await owned(eventId);
  if (!found) return notFound;
  return createOwnedSession(actorId, found.owner, await eventInstructorPool(eventId), { ...input, assessmentId: null });
}

export async function updateEventSession(
  eventId: string,
  sessionId: string,
  patch: z.infer<typeof eventSessionPatchSchema>,
): Promise<{ ok: true; session: SessionRow } | SessionFailure> {
  const found = await owned(eventId);
  if (!found) return notFound;
  return updateOwnedSession(found.owner, await eventInstructorPool(eventId), sessionId, patch);
}

export async function deleteEventSession(eventId: string, sessionId: string): Promise<{ ok: true } | { ok: false; error: "not_found" }> {
  const found = await owned(eventId);
  if (!found) return notFound;
  return deleteOwnedSession(found.owner, sessionId);
}

export async function saveEventLayout(
  eventId: string,
  input: z.infer<typeof eventLayoutSchema>,
): Promise<{ ok: true } | { ok: false; error: LayoutError }> {
  const found = await owned(eventId);
  if (!found) return notFound;
  return saveOwnedLayout(found.owner, input);
}

/** One session with what it clashes with, or null. */
export async function eventSessionWithClashes(eventId: string, sessionId: string): Promise<(SessionRow & { clashes: Clash[] }) | null> {
  const found = await owned(eventId);
  const session = found ? await getOwnedSession(found.owner, sessionId) : null;
  if (!found || !session) return null;
  return { ...session, clashes: await ownerClashesOf(found.owner, session) };
}

/**
 * Who and which rooms are busy on day `day` of `track` from `start` for
 * `minutes`, on every track of the event that runs that day.
 */
export async function eventAvailability(
  eventId: string,
  slot: { track: string; day: number; start: number; minutes: number; excludeId?: string },
): Promise<{ people: Record<string, Clash[]>; rooms: Record<string, Clash[]> } | null> {
  const found = await owned(eventId);
  if (!found || !found.event.tracks.some((t) => t.id === slot.track)) return null;
  const day = scheduleDayOf(found.owner, slot.track, slot.day);
  return ownerAvailability(found.owner, { day, start: slot.start, minutes: slot.minutes, excludeId: slot.excludeId });
}

/** The longest a session may be, for routes that read a slot from a query string. */
export const EVENT_SLOT_LIMITS = { minutes: SCHEDULE_LIMITS.maxMinutes, days: EVENT_LIMITS.trackDays } as const;
