/**
 * An event's tracks by date, and the same tracks by day of the event.
 *
 * Each track is given a first and last date. The event has no start of its
 * own: its day 1 is its earliest track's first date, and the schedule, the
 * roster's hotel nights and the conflicts with other schedules all count days
 * from there. Shared by the dialog and the server, so both agree, as is the
 * check on the event's hotel dates.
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

export type TrackDates = { startDate: string; endDate: string };
export type TrackDays = { startDay: number; days: number };

/** The most nights the event's hotel may run. */
export const HOTEL_NIGHTS = 90;

/**
 * Why the event's hotel dates, its first check-in and last check-out, cannot
 * be saved, as a sentence; null if they can. Both null is no hotel.
 */
export function hotelDatesError(hotelFrom: string | null, hotelTo: string | null): string | null {
  if (hotelFrom === null && hotelTo === null) return null;
  if (hotelFrom === null || hotelTo === null) return "The hotel needs a first and a last date.";
  const nights = daysFrom(hotelFrom, hotelTo);
  if (nights < 1) return "The hotel's last date must be after its first.";
  if (nights > HOTEL_NIGHTS) return `The hotel runs at most ${HOTEL_NIGHTS} nights.`;
  return null;
}

/**
 * The days someone may check in and out of the hotel: from `earlyDays` before the first day of their tracks (one
 * day, or two for someone international: `lib/events/regions.ts`) to the day after the last, never outside the
 * event's hotel. Null if that leaves no night, or the hotel is not booked. `tracks` empty means they may book
 * across the whole hotel. `hotelNights` applies the same rule in SQL.
 */
export function hotelWindow(
  hotel: { from: string; to: string } | null,
  tracks: TrackDates[],
  earlyDays = 1,
): { from: string; to: string } | null {
  if (!hotel) return null;
  if (tracks.length === 0) return hotel;
  const first = tracks.map((t) => t.startDate).reduce((a, b) => (b < a ? b : a));
  const last = tracks.map((t) => t.endDate).reduce((a, b) => (b > a ? b : a));
  const from = shiftDay(first, -earlyDays);
  const to = shiftDay(last, 1);
  const window = { from: from > hotel.from ? from : hotel.from, to: to < hotel.to ? to : hotel.to };
  return window.from < window.to ? window : null;
}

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
    out.push({ startDay, days });
  }
  return { startDate, tracks: out };
}

/** A track's dates, from its days and the event's day 1: what `trackDaysOf` undoes. */
export function trackDatesOf(startDate: string, t: TrackDays): TrackDates {
  return {
    startDate: shiftDay(startDate, t.startDay - 1),
    endDate: shiftDay(startDate, t.startDay + t.days - 2),
  };
}
