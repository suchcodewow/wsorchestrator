/**
 * The schedule page's working copy of an event's schedule: each track's days,
 * each a list of sessions in start order, as the bootcamp board draws them.
 * The scheduler's `days.ts` does this for its four fixed tracks; an event's
 * tracks are its own, keyed by id.
 */

import { SCHEDULE_LIMITS, type ScheduleTrack } from "@/db/schema";
import type { EventSchedule, EventSessionRow } from "@/lib/events/schedule";
import type { SessionRow } from "@/lib/scheduler/schedule";
import { dropAt, settle, swapAt } from "@/lib/scheduler/timeline";

/** A session as the board draws it, with the presenter it names. */
export type EventCard = SessionRow & { presenter: string };

export type EventDays = Record<string, EventCard[][]>;

/** The board's session shape: one main line, its presenter shown as its leader. */
export function toCard(s: EventSessionRow): EventCard {
  return {
    id: s.id,
    track: s.trackId as ScheduleTrack,
    day: s.day,
    start: s.start,
    minutes: s.minutes,
    lane: s.lane,
    kind: "main",
    audience: "both",
    typeId: null,
    name: s.name,
    description: s.description,
    emoji: s.emoji,
    color: s.color,
    roomId: s.roomId,
    assessmentId: null,
    staff: s.presenter ? [{ email: "", fullName: s.presenter, leader: true, roomId: null }] : [],
    comments: 0,
    largestGroup: 0,
    assigned: [],
    updatedAt: s.updatedAt,
    presenter: s.presenter,
  };
}

export function daysOf(schedule: EventSchedule): EventDays {
  return Object.fromEntries(schedule.tracks.map((t) => [t.id, t.sessions.map((day) => day.map(toCard))]));
}

/** "{trackId}:2": one track-day, as the drag-and-drop containers and the layout save name it. */
export const keyOf = (trackId: string, day: number) => `${trackId}:${day}`;

export function parseKey(key: string): { trackId: string; day: number } {
  const at = key.lastIndexOf(":");
  return { trackId: key.slice(0, at), day: Number(key.slice(at + 1)) };
}

export const dayOf = (days: EventDays, key: string): EventCard[] => {
  const { trackId, day } = parseKey(key);
  return days[trackId]?.[day - 1] ?? [];
};

export const everyDay = (days: EventDays): EventCard[][] => Object.values(days).flat();

export function locate(days: EventDays, id: string): { key: string; index: number } | null {
  for (const [trackId, list] of Object.entries(days)) {
    for (const [d, sessions] of list.entries()) {
      const index = sessions.findIndex((s) => s.id === id);
      if (index >= 0) return { key: keyOf(trackId, d + 1), index };
    }
  }
  return null;
}

export function withDay(days: EventDays, key: string, sessions: EventCard[]): EventDays {
  const { trackId, day } = parseKey(key);
  const list = [...(days[trackId] ?? [])];
  list[day - 1] = sessions;
  return { ...days, [trackId]: list };
}

/** As the scheduler's `moveTo`: pushes what it lands on later, or swaps within its own lane of the same day. */
export function moveTo(days: EventDays, id: string, to: string, start: number, lane = 0): EventDays {
  const from = locate(days, id);
  if (!from) return days;
  const source = dayOf(days, from.key);
  const target = from.key === to ? source : dayOf(days, to);
  if (from.key === to && lane === source[from.index]!.lane) return withDay(days, to, swapAt(source, id, start));
  if (from.key !== to && target.length >= SCHEDULE_LIMITS.sessionsPerDay) return days;
  const { trackId, day } = parseKey(to);
  const moved = { ...source[from.index]!, track: trackId as ScheduleTrack, day };
  const next =
    from.key === to
      ? days
      : withDay(
          days,
          from.key,
          source.filter((_, i) => i !== from.index),
        );
  return withDay(next, to, dropAt(target, moved, start, lane));
}

export function resize(days: EventDays, id: string, minutes: number): EventDays {
  const at = locate(days, id);
  if (!at) return days;
  const list = dayOf(days, at.key);
  if (list[at.index]!.minutes === minutes) return days;
  return withDay(
    days,
    at.key,
    settle(
      list.map((s, i) => (i === at.index ? { ...s, minutes } : s)),
      id,
    ),
  );
}
