/**
 * An event's schedule: each track's days, laid out as a bootcamp's are
 * (`lib/scheduler/schedule.ts`) on the same timeline rules, without breakouts,
 * staff or audiences. A session has a presenter by name, and a room if the
 * event is held at a facility.
 */

import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  EVENT_LIMITS,
  SCHEDULE_LIMITS,
  SESSION_COLORS,
  eventSessions,
  eventTracks,
  events,
  facilityRooms,
  type SessionColor,
} from "@/db/schema";
import { noteAudit } from "@/lib/audit-context";
import { sessionLookSchema } from "@/lib/scheduler/session-types";
import { dropAt, fitsDay, nextStart, settle } from "@/lib/scheduler/timeline";

export type EventSessionRow = {
  id: string;
  trackId: string;
  day: number;
  start: number;
  minutes: number;
  lane: number;
  name: string;
  description: string;
  emoji: string;
  color: SessionColor;
  roomId: string | null;
  presenter: string;
  updatedAt: Date;
};

const COLUMNS = {
  id: eventSessions.id,
  trackId: eventSessions.trackId,
  day: eventSessions.day,
  start: eventSessions.start,
  minutes: eventSessions.minutes,
  lane: eventSessions.lane,
  name: eventSessions.name,
  description: eventSessions.description,
  emoji: eventSessions.emoji,
  color: eventSessions.color,
  roomId: eventSessions.roomId,
  presenter: eventSessions.presenter,
  updatedAt: eventSessions.updatedAt,
};

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Pick<typeof db, "select">;

/** One track-day's sessions in start order. */
async function loadDay(reader: Reader, trackId: string, day: number): Promise<EventSessionRow[]> {
  return reader
    .select(COLUMNS)
    .from(eventSessions)
    .where(and(eq(eventSessions.trackId, trackId), eq(eventSessions.day, day)))
    .orderBy(eventSessions.start, eventSessions.lane, eventSessions.createdAt, eventSessions.id)
    .limit(SCHEDULE_LIMITS.sessionsPerDay);
}

export type EventScheduleTrack = { id: string; name: string; startDay: number; days: number; sessions: EventSessionRow[][] };

export type EventSchedule = {
  startDate: string;
  rooms: { id: string; name: string; capacity: number }[];
  tracks: EventScheduleTrack[];
};

/** Every track's days, each with its sessions, and the rooms of the event's facility. */
export async function loadEventSchedule(eventId: string): Promise<EventSchedule | null> {
  const [event] = await db
    .select({ startDate: events.startDate, facilityId: events.facilityId })
    .from(events)
    .where(eq(events.id, eventId));
  if (!event) return null;
  const tracks = await db
    .select({ id: eventTracks.id, name: eventTracks.name, startDay: eventTracks.startDay, days: eventTracks.days })
    .from(eventTracks)
    .where(eq(eventTracks.eventId, eventId))
    .orderBy(eventTracks.position, eventTracks.createdAt)
    .limit(EVENT_LIMITS.tracks);
  const [rooms, ...days] = await Promise.all([
    event.facilityId
      ? db
          .select({ id: facilityRooms.id, name: facilityRooms.name, capacity: facilityRooms.capacity })
          .from(facilityRooms)
          .where(eq(facilityRooms.facilityId, event.facilityId))
          .orderBy(facilityRooms.position, facilityRooms.name)
          .limit(100)
      : Promise.resolve([]),
    ...tracks.map((t) => Promise.all(Array.from({ length: t.days }, (_, d) => loadDay(db, t.id, d + 1)))),
  ]);
  return { startDate: event.startDate, rooms, tracks: tracks.map((t, i) => ({ ...t, sessions: days[i]! })) };
}

const look = {
  name: sessionLookSchema.name,
  emoji: sessionLookSchema.emoji.default(""),
  color: z.enum(SESSION_COLORS).default("slate"),
  minutes: sessionLookSchema.minutes,
  description: sessionLookSchema.description.default(""),
  roomId: z.string().uuid().nullable().default(null),
  presenter: z.string().trim().max(EVENT_LIMITS.presenter).default(""),
};

export const eventSessionInputSchema = z.object({
  trackId: z.string().uuid(),
  day: z.number().int().min(1).max(EVENT_LIMITS.trackDays),
  /** Minutes after midnight; left out, straight after the day's last session. */
  start: z
    .number()
    .int()
    .min(0)
    .max(SCHEDULE_LIMITS.latestEnd - SCHEDULE_LIMITS.slot)
    .optional(),
  lane: z
    .number()
    .int()
    .min(0)
    .max(SCHEDULE_LIMITS.lanes - 1)
    .optional(),
  ...look,
});

/** An edit changes only the fields it names; moving it is the layout's job. */
export const eventSessionPatchSchema = z
  .object({
    name: look.name,
    emoji: sessionLookSchema.emoji,
    color: z.enum(SESSION_COLORS),
    minutes: look.minutes,
    description: sessionLookSchema.description,
    roomId: z.string().uuid().nullable(),
    presenter: z.string().trim().max(EVENT_LIMITS.presenter),
  })
  .partial();

export type EventSessionError = "not_found" | "no_day" | "day_full" | "past_midnight" | "no_room" | "unknown_room";

export const EVENT_SESSION_STATUS_FOR: Record<EventSessionError, number> = {
  not_found: 404,
  no_day: 400,
  day_full: 409,
  past_midnight: 409,
  no_room: 409,
  unknown_room: 400,
};

type Failure = { ok: false; error: EventSessionError };

async function trackOf(eventId: string, trackId: string) {
  const [t] = await db
    .select({ id: eventTracks.id, name: eventTracks.name, days: eventTracks.days })
    .from(eventTracks)
    .where(and(eq(eventTracks.eventId, eventId), eq(eventTracks.id, trackId)));
  return t ?? null;
}

async function roomKnown(eventId: string, roomId: string | null): Promise<boolean> {
  if (!roomId) return true;
  const [row] = await db
    .select({ id: facilityRooms.id })
    .from(facilityRooms)
    .innerJoin(events, eq(events.facilityId, facilityRooms.facilityId))
    .where(and(eq(events.id, eventId), eq(facilityRooms.id, roomId)));
  return Boolean(row);
}

/** Whether laying a day out again moved any session later than it was. */
function pushed(laid: readonly { id: string; start: number }[], before: readonly { id: string; start: number }[]): boolean {
  const was = new Map(before.map((s) => [s.id, s.start]));
  return laid.some((s) => s.start > (was.get(s.id) ?? s.start));
}

async function writeStarts(tx: Tx, laid: readonly { id: string; start: number; lane?: number }[], before: readonly EventSessionRow[]) {
  const was = new Map(before.map((s) => [s.id, s]));
  const moved = laid.filter((s) => was.has(s.id) && (was.get(s.id)!.start !== s.start || was.get(s.id)!.lane !== (s.lane ?? 0)));
  if (moved.length === 0) return;
  const rows = moved.map((s) => sql`(${s.id}::uuid, ${s.start}::int, ${s.lane ?? 0}::int)`);
  await tx.execute(sql`
    update ${eventSessions} s set start_minute = v.start_minute, lane = v.lane, updated_at = now()
      from (values ${sql.join(rows, sql`, `)}) as v(id, start_minute, lane)
     where s.id = v.id`);
}

export async function getEventSession(eventId: string, id: string): Promise<EventSessionRow | null> {
  const [row] = await db
    .select(COLUMNS)
    .from(eventSessions)
    .where(and(eq(eventSessions.eventId, eventId), eq(eventSessions.id, id)));
  return row ?? null;
}

export async function createEventSession(
  actorId: string,
  eventId: string,
  input: z.infer<typeof eventSessionInputSchema>,
): Promise<{ ok: true; session: EventSessionRow } | Failure> {
  const track = await trackOf(eventId, input.trackId);
  if (!track) return { ok: false, error: "not_found" };
  noteAudit({ targetLabel: `${input.name} on ${track.name} day ${input.day}` });
  if (input.day > track.days) return { ok: false, error: "no_day" };
  if (!(await roomKnown(eventId, input.roomId))) return { ok: false, error: "unknown_room" };

  const day = await loadDay(db, track.id, input.day);
  if (day.length >= SCHEDULE_LIMITS.sessionsPerDay) return { ok: false, error: "day_full" };
  const NEW = "new";
  const timed = day.map(({ id, start, minutes, lane }) => ({ id, start, minutes, lane }));
  const laid = dropAt(timed, { id: NEW, start: 0, minutes: input.minutes, lane: 0 }, input.start ?? nextStart(day), input.lane ?? 0);
  if (!fitsDay(laid)) return { ok: false, error: "past_midnight" };
  if (pushed(laid, timed)) return { ok: false, error: "no_room" };
  const { start, lane } = laid.find((s) => s.id === NEW)!;

  const id = await db.transaction(async (tx) => {
    await writeStarts(
      tx,
      laid.filter((s) => s.id !== NEW),
      day,
    );
    const [made] = await tx
      .insert(eventSessions)
      .values({
        eventId,
        trackId: track.id,
        day: input.day,
        start,
        minutes: input.minutes,
        lane,
        name: input.name,
        description: input.description,
        emoji: input.emoji,
        color: input.color,
        roomId: input.roomId,
        presenter: input.presenter,
        createdBy: actorId,
      })
      .returning({ id: eventSessions.id });
    return made!.id;
  });
  noteAudit({ target: id });
  return { ok: true, session: (await getEventSession(eventId, id))! };
}

export async function updateEventSession(
  eventId: string,
  id: string,
  patch: z.infer<typeof eventSessionPatchSchema>,
): Promise<{ ok: true; session: EventSessionRow } | Failure> {
  const before = await getEventSession(eventId, id);
  if (!before) return { ok: false, error: "not_found" };
  noteAudit({ target: id, targetLabel: patch.name ?? before.name });
  if (patch.roomId !== undefined && patch.roomId !== before.roomId && !(await roomKnown(eventId, patch.roomId))) {
    return { ok: false, error: "unknown_room" };
  }
  const minutes = patch.minutes ?? before.minutes;
  const day = await loadDay(db, before.trackId, before.day);
  const laid = settle(
    day.map((s) => (s.id === id ? { ...s, minutes } : s)),
    id,
  );
  if (!fitsDay(laid)) return { ok: false, error: "past_midnight" };
  if (pushed(laid, day)) return { ok: false, error: "no_room" };
  await db.transaction(async (tx) => {
    await writeStarts(tx, laid, day);
    await tx
      .update(eventSessions)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(eventSessions.id, id));
  });
  return { ok: true, session: (await getEventSession(eventId, id))! };
}

/** Removes a session; its time is unscheduled, and nothing else moves. */
export async function deleteEventSession(eventId: string, id: string): Promise<{ ok: true } | Failure> {
  const [row] = await db
    .delete(eventSessions)
    .where(and(eq(eventSessions.eventId, eventId), eq(eventSessions.id, id)))
    .returning({ name: eventSessions.name });
  if (!row) return { ok: false, error: "not_found" };
  noteAudit({ target: id, targetLabel: row.name });
  return { ok: true };
}

export const eventLayoutSchema = z.object({
  /** Each track-day that changed, with every session it now holds and when each starts. */
  days: z
    .array(
      z.object({
        trackId: z.string().uuid(),
        day: z.number().int().min(1).max(EVENT_LIMITS.trackDays),
        sessions: z
          .array(
            z.object({
              id: z.string().uuid(),
              start: z.number().int().min(0).max(SCHEDULE_LIMITS.latestEnd),
              minutes: sessionLookSchema.minutes,
              lane: z
                .number()
                .int()
                .min(0)
                .max(SCHEDULE_LIMITS.lanes - 1)
                .default(0),
            }),
          )
          .max(SCHEDULE_LIMITS.sessionsPerDay),
      }),
    )
    .min(1)
    .max(EVENT_LIMITS.tracks * 2),
});

export type EventLayoutError = "invalid" | "not_found" | "no_day" | "overlap" | "stale";

export const EVENT_LAYOUT_STATUS_FOR: Record<EventLayoutError, number> = {
  invalid: 400,
  not_found: 404,
  no_day: 400,
  overlap: 400,
  stale: 409,
};

class Stale extends Error {}

/**
 * Saves where sessions now sit after a drag: each day named holds exactly the
 * sessions given, at the times given. Refused as `stale` unless those days
 * hold exactly those sessions now, so two people rearranging at once cannot
 * lose or duplicate one.
 */
export async function saveEventLayout(
  eventId: string,
  input: z.infer<typeof eventLayoutSchema>,
): Promise<{ ok: true } | { ok: false; error: EventLayoutError }> {
  const [event] = await db.select({ name: events.name }).from(events).where(eq(events.id, eventId));
  if (!event) return { ok: false, error: "not_found" };
  noteAudit({ target: eventId, targetLabel: `Schedule of ${event.name}` });
  const tracks = await db
    .select({ id: eventTracks.id, days: eventTracks.days })
    .from(eventTracks)
    .where(eq(eventTracks.eventId, eventId))
    .limit(EVENT_LIMITS.tracks);
  const daysOf = new Map(tracks.map((t) => [t.id, t.days]));
  const keys = input.days.map((d) => `${d.trackId}:${d.day}`);
  if (new Set(keys).size !== keys.length) return { ok: false, error: "invalid" };
  if (input.days.some((d) => d.day > (daysOf.get(d.trackId) ?? 0))) return { ok: false, error: "no_day" };
  const ids = input.days.flatMap((d) => d.sessions.map((s) => s.id));
  if (new Set(ids).size !== ids.length) return { ok: false, error: "invalid" };
  if (input.days.some((d) => !fitsDay(d.sessions))) return { ok: false, error: "overlap" };

  try {
    await db.transaction(async (tx) => {
      const now = await Promise.all(
        input.days.map((d) =>
          tx
            .select({ id: eventSessions.id })
            .from(eventSessions)
            .where(and(eq(eventSessions.trackId, d.trackId), eq(eventSessions.day, d.day)))
            .limit(SCHEDULE_LIMITS.sessionsPerDay + 1)
            .for("update"),
        ),
      );
      const held = new Set(now.flat().map((r) => r.id));
      if (held.size !== ids.length || ids.some((id) => !held.has(id))) throw new Stale();
      if (ids.length === 0) return;
      const rows = input.days.flatMap((d) =>
        d.sessions.map((s) => sql`(${s.id}::uuid, ${d.trackId}::uuid, ${d.day}::int, ${s.start}::int, ${s.minutes}::int, ${s.lane}::int)`),
      );
      await tx.execute(sql`
        update ${eventSessions} s
           set track_id = v.track_id, day = v.day, start_minute = v.start_minute, minutes = v.minutes, lane = v.lane, updated_at = now()
          from (values ${sql.join(rows, sql`, `)}) as v(id, track_id, day, start_minute, minutes, lane)
         where s.id = v.id and s.event_id = ${eventId}`);
    });
  } catch (err) {
    if (err instanceof Stale) return { ok: false, error: "stale" };
    throw err;
  }
  return { ok: true };
}
