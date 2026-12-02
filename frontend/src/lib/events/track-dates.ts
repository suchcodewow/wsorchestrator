/**
 * An event's tracks by date, and the same tracks by day of the event.
 *
 * Each track is given a first and last date, and its hotel nights as dates,
 * the night of a date being the one that follows it. The event has no start
 * of its own: its day 1 is its earliest track's first date, and the schedule,
 * the roster's hotel nights and the conflicts with other schedules all count
 * days from there. Shared by the dialog and the server, so both agree.
 */

import { EVENT_LIMITS } from "@/db/schema";

const at = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const DAY_MS = 86_400_000;

/** Whole days from `from` to `to`, both `YYYY-MM-DD`: 0 for the same date, negative for an earlier one. */
export function daysFrom(from: string, to: string): number {
  return Math.round((at(to) - at(from)) / DAY_MS);
}

/** The date `n` days after `iso`. */
export function shiftDay(iso: string, n: number): string {
  return new Date(at(iso) + n * DAY_MS).toISOString().slice(0, 10);
}

export type TrackDates = { startDate: string; endDate: string; hotelFrom: string | null; hotelTo: string | null };
export type TrackDays = { startDay: number; days: number; hotelFrom: number | null; hotelTo: number | null };

/** The most a hotel night may be from day 1; 0 is the night before it. */
const LAST_NIGHT = 90;

/**
 * The event's day 1 and each track's days counted from it, or why the dates
 * cannot be saved, as a sentence for the person who entered them.
 */
export function trackDaysOf(tracks: TrackDates[]): { startDate: string; tracks: TrackDays[] } | { error: string } {
  if (tracks.length === 0) return { error: "An event needs a track." };
  const startDate = tracks.map((t) => t.startDate).reduce((a, b) => (b < a ? b : a));
  const out: TrackDays[] = [];
  for (const t of tracks) {
    const days = daysFrom(t.startDate, t.endDate) + 1;
    if (days < 1) return { error: "A track ends before it starts." };
    if (days > EVENT_LIMITS.trackDays) return { error: `A track runs at most ${EVENT_LIMITS.trackDays} days.` };
    const startDay = daysFrom(startDate, t.startDate) + 1;
    if (startDay > EVENT_LIMITS.trackStart) return { error: `Every track starts within ${EVENT_LIMITS.trackStart} days of the first.` };
    if ((t.hotelFrom === null) !== (t.hotelTo === null)) return { error: "A track's hotel needs a first and a last night." };
    let hotelFrom: number | null = null;
    let hotelTo: number | null = null;
    if (t.hotelFrom !== null && t.hotelTo !== null) {
      hotelFrom = daysFrom(startDate, t.hotelFrom) + 1;
      hotelTo = daysFrom(startDate, t.hotelTo) + 1;
      if (hotelTo < hotelFrom) return { error: "A track's last hotel night is before its first." };
      if (hotelFrom < 0) return { error: "The first hotel night is at most the night before the event's first day." };
      if (hotelTo > LAST_NIGHT) return { error: `The last hotel night is within ${LAST_NIGHT} days of the event's first day.` };
    }
    out.push({ startDay, days, hotelFrom, hotelTo });
  }
  return { startDate, tracks: out };
}

/** A track's dates, from its days and the event's day 1: what `trackDaysOf` undoes. */
export function trackDatesOf(startDate: string, t: TrackDays): TrackDates {
  return {
    startDate: shiftDay(startDate, t.startDay - 1),
    endDate: shiftDay(startDate, t.startDay + t.days - 2),
    hotelFrom: t.hotelFrom === null ? null : shiftDay(startDate, t.hotelFrom - 1),
    hotelTo: t.hotelTo === null ? null : shiftDay(startDate, t.hotelTo - 1),
  };
}
