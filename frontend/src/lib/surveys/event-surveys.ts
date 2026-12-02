/**
 * An event's daily surveys: sent from its schedule a track-day at a time to
 * everyone on the roster attending that track, filled in at /intake like a
 * bootcamp's, and read back on the event's Surveys tab by anyone who can view
 * the event. They live in `daily_surveys` beside a bootcamp's, with an event
 * track in place of a stage and an audience.
 *
 * Each person has at most one survey a track-day, and sending it again sends
 * no one a second, but reaches anyone who has joined the track since. A day
 * can be unassigned, which hides it from the roster and keeps every answer;
 * assigning it again brings back the answers to sessions still on the day.
 */

import "server-only";

import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  EVENT_LIMITS,
  dailySurveyAssignments,
  dailySurveys,
  eventTracks,
  events,
  scheduleSessions,
  superlativeAssignments,
  superlativeSurveys,
} from "@/db/schema";
import { noteAudit } from "@/lib/audit-context";
import { shiftDay } from "@/lib/events/track-dates";
import { rosterSurveyPeople } from "@/lib/events/roster";
import { PAGE_SIZE } from "@/lib/paging";
import { sessionLeaderName } from "@/lib/scheduler/schedule";
import { keepAnswersToSessions, surveyDaySchema, type AssignedSurvey, type AssignError } from "@/lib/surveys/surveys";
import { eventSurveySessions, type EventSurveyDayStatus } from "@/lib/surveys/survey-values";

export type { EventSurveyDayStatus };

const s = dailySurveys;
const a = dailySurveyAssignments;

export const eventSurveyInputSchema = z.object({ track: z.string().uuid(), day: surveyDaySchema }).strict();

/** Every track-day of event `eventId` that has a survey out, and how many have answered it. */
export async function eventSurveyDays(eventId: string): Promise<EventSurveyDayStatus[]> {
  // At most a survey for each day of each track.
  return db
    .select({
      track: sql<string>`${s.eventTrackId}::text`,
      day: s.day,
      assigned: sql<number>`count(${a.id})::int`,
      answered: sql<number>`count(${a.submittedAt})::int`,
    })
    .from(s)
    .leftJoin(a, eq(a.surveyId, s.id))
    .where(and(eq(s.eventId, eventId), isNull(s.unassignedAt)))
    .groupBy(s.id)
    .orderBy(s.eventTrackId, s.day)
    .limit(EVENT_LIMITS.tracks * EVENT_LIMITS.trackDays);
}

/** One of an event's tracks and the date its day `day` falls on, or why there is none. */
async function trackDay(
  eventId: string,
  trackId: string,
  day: number,
): Promise<{ ok: true; name: string; date: string } | { ok: false; error: AssignError }> {
  const [row] = await db
    .select({ startDate: events.startDate, name: eventTracks.name, startDay: eventTracks.startDay, days: eventTracks.days })
    .from(events)
    .leftJoin(eventTracks, and(eq(eventTracks.eventId, events.id), eq(eventTracks.id, trackId)))
    .where(eq(events.id, eventId));
  if (!row) return { ok: false, error: "not_found" };
  if (row.name === null || row.days === null || row.startDay === null || day > row.days) return { ok: false, error: "no_such_day" };
  return { ok: true, name: row.name, date: shiftDay(row.startDate, row.startDay + day - 2) };
}

/** What sending a track-day did; an event's has no audience. */
export type AssignedEventSurvey = Omit<AssignedSurvey, "audience">;

/**
 * Sends the survey for day `day` of event track `trackId` to everyone on the
 * roster attending it. One already made is reused with the sessions it was
 * made with, and sent to anyone not yet sent it. One with no sessions to ask
 * about is made but sent to no one. One that was unassigned is brought back
 * with the day's sessions as they now stand, keeping the answers to those
 * still on it.
 */
export async function assignEventDaySurveys(
  actorId: string | null,
  eventId: string,
  trackId: string,
  day: number,
): Promise<{ ok: true; value: AssignedEventSurvey } | { ok: false; error: AssignError }> {
  const found = await trackDay(eventId, trackId, day);
  if (!found.ok) return found;

  // A day of a track holds at most `SCHEDULE_LIMITS.sessionsPerDay`.
  const daySessions = await db
    .select({
      id: scheduleSessions.id,
      track: scheduleSessions.track,
      kind: scheduleSessions.kind,
      name: scheduleSessions.name,
      emoji: scheduleSessions.emoji,
      start: scheduleSessions.start,
      minutes: scheduleSessions.minutes,
      leader: sessionLeaderName,
    })
    .from(scheduleSessions)
    .where(and(eq(scheduleSessions.eventId, eventId), eq(scheduleSessions.eventTrackId, trackId), eq(scheduleSessions.day, day)))
    .orderBy(asc(scheduleSessions.start));
  const sessions = eventSurveySessions(daySessions, trackId);
  const { attendees, hasMore } = await rosterSurveyPeople(eventId, trackId);

  const value = await db.transaction(async (tx) => {
    const fresh = await tx
      .insert(s)
      .values({ eventId, eventTrackId: trackId, day, sessions, createdBy: actorId })
      .onConflictDoNothing()
      .returning({ id: s.id });
    const [survey] = await tx
      .select({ id: s.id, sessions: s.sessions, unassignedAt: s.unassignedAt })
      .from(s)
      .where(and(eq(s.eventTrackId, trackId), eq(s.day, day)));
    const revived = survey!.unassignedAt !== null;
    if (revived) {
      survey!.sessions = sessions;
      await tx.update(s).set({ sessions, unassignedAt: null }).where(eq(s.id, survey!.id));
      await keepAnswersToSessions(tx, survey!.id, new Set(sessions.map((x) => x.id)));
    }
    let sent = 0;
    if (survey!.sessions.length > 0 && attendees.length > 0) {
      const inserted = await tx
        .insert(a)
        .values(attendees.map((p) => ({ surveyId: survey!.id, email: p.email, fullName: p.fullName })))
        .onConflictDoNothing()
        .returning({ id: a.id });
      sent = inserted.length;
    }
    return { id: survey!.id, sessions: survey!.sessions.length, created: fresh.length > 0 || revived, sent, hasMore };
  });

  noteAudit({
    target: eventId,
    targetLabel: `Event surveys: ${found.name}, Day ${day} (${found.date})`,
    detail: { track: trackId, day, sent: value.sent },
  });
  return { ok: true, value };
}

/** Takes day `day` of event track `trackId` back from the roster, keeping every answer given. */
export async function unassignEventDaySurveys(
  eventId: string,
  trackId: string,
  day: number,
): Promise<{ ok: true; value: { unassigned: number } } | { ok: false; error: AssignError }> {
  const found = await trackDay(eventId, trackId, day);
  if (!found.ok && found.error === "not_found") return found;
  const rows = await db
    .update(s)
    .set({ unassignedAt: new Date() })
    .where(and(eq(s.eventId, eventId), eq(s.eventTrackId, trackId), eq(s.day, day), isNull(s.unassignedAt)))
    .returning({ id: s.id });
  noteAudit({
    target: eventId,
    targetLabel: `Event surveys unassigned: ${found.ok ? found.name : "a track"}, Day ${day}`,
    detail: { track: trackId, day, unassigned: rows.length },
  });
  return { ok: true, value: { unassigned: rows.length } };
}

/** One of an event's daily surveys, as its Surveys tab shows it. */
export type EventSurveyResultCard = {
  id: string;
  trackId: string;
  trackName: string;
  day: number;
  date: string;
  sessions: number;
  assigned: number;
  responses: number;
  /** The mean of the day-overall ratings; null before anyone has answered. */
  average: number | null;
  /** Taken back from the roster, its answers kept. */
  unassigned: boolean;
};

/** An event's superlatives survey, as its Surveys tab shows it. */
export type EventSuperlativesCard = { id: string; superlatives: number; assigned: number; responses: number; unassigned: boolean };

/**
 * Event `eventId`'s daily surveys that were sent to someone, by date then
 * track, at most a page of them, and its superlatives survey if it has one.
 */
export async function listEventSurveyResults(eventId: string): Promise<{
  surveys: EventSurveyResultCard[];
  superlatives: EventSuperlativesCard | null;
}> {
  const t = eventTracks;
  const [rows, [superlatives]] = await Promise.all([
    db
      .select({
        id: s.id,
        trackId: sql<string>`${t.id}::text`,
        trackName: t.name,
        day: s.day,
        date: sql<string>`to_char(${events.startDate} + ${t.startDay} + ${s.day} - 2, 'YYYY-MM-DD')`,
        sessions: sql<number>`jsonb_array_length(${s.sessions})::int`,
        assigned: sql<number>`count(${a.id})::int`,
        responses: sql<number>`count(${a.submittedAt})::int`,
        average: sql<number | null>`avg(${a.dayRating})::float`,
        unassigned: sql<boolean>`${s.unassignedAt} is not null`,
      })
      .from(s)
      .innerJoin(t, eq(t.id, s.eventTrackId))
      .innerJoin(events, eq(events.id, s.eventId))
      .innerJoin(a, eq(a.surveyId, s.id))
      .where(eq(s.eventId, eventId))
      .groupBy(s.id, t.id, events.startDate)
      .orderBy(sql`${t.startDay} + ${s.day}`, t.position, t.createdAt)
      .limit(PAGE_SIZE),
    db
      .select({
        id: superlativeSurveys.id,
        superlatives: sql<number>`jsonb_array_length(${superlativeSurveys.superlatives})::int`,
        assigned: sql<number>`count(${superlativeAssignments.id})::int`,
        responses: sql<number>`count(${superlativeAssignments.submittedAt})::int`,
        unassigned: sql<boolean>`${superlativeSurveys.unassignedAt} is not null`,
      })
      .from(superlativeSurveys)
      .leftJoin(superlativeAssignments, eq(superlativeAssignments.surveyId, superlativeSurveys.id))
      .where(eq(superlativeSurveys.eventId, eventId))
      .groupBy(superlativeSurveys.id)
      .orderBy(desc(superlativeSurveys.createdAt))
      .limit(1),
  ]);
  return { surveys: rows, superlatives: superlatives ?? null };
}

/** Which event a daily or superlatives survey belongs to; null for a bootcamp's, or for none. */
export async function surveyEventOf(kind: "daily" | "superlatives", id: string): Promise<string | null> {
  if (!z.string().uuid().safeParse(id).success) return null;
  const table = kind === "daily" ? s : superlativeSurveys;
  const [row] = await db.select({ eventId: table.eventId }).from(table).where(eq(table.id, id));
  return row?.eventId ?? null;
}
