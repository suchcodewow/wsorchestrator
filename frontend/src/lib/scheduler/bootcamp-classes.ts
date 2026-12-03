/**
 * A bootcamp's classes as its dialog edits them, each with a first and last
 * date, and as they are kept: how many days each runs and the bootcamp's day
 * it starts on, counted from the earlier class's first day. Pure, so the
 * dialog, the server and the unit suite agree.
 */

import { BOOTCAMP_LIMITS } from "@/db/schema";
import { daysFrom, shiftDay } from "@/lib/events/track-dates";

/** One class as the form edits it: whether the bootcamp holds it, and its first and last dates. */
export type ClassDraft = { on: boolean; start: string; end: string };

export const draftOf = (
  startDate: string | undefined,
  days: number | null | undefined,
  startDay: number | undefined,
  fallback: number,
): ClassDraft => {
  if (!startDate) return { on: true, start: "", end: "" };
  if (days === null || days === undefined) return { on: false, start: "", end: "" };
  const start = shiftDay(startDate, (startDay ?? 1) - 1);
  return { on: true, start, end: shiftDay(start, (days || fallback) - 1) };
};

/**
 * The classes as the API takes them, or why they cannot be saved: the
 * bootcamp's first day is the earlier class's, each class counted from it.
 */
export function classesFromDrafts(
  btc: ClassDraft,
  int: ClassDraft,
): { startDate: string; btcDays: number | null; intDays: number | null; btcStartDay: number; intStartDay: number } | { error: string } {
  const held = [btc, int].filter((c) => c.on);
  if (held.length === 0) return { error: "Include the Bootcamp class, the Intermediate, or both." };
  if (held.some((c) => !c.start || !c.end)) return { error: "Pick a first and last date for each class." };
  const startDate = held.map((c) => c.start).reduce((a, b) => (b < a ? b : a));
  const sized = (c: ClassDraft) => {
    if (!c.on) return { days: null, startDay: 1 };
    return { days: daysFrom(c.start, c.end) + 1, startDay: daysFrom(startDate, c.start) + 1 };
  };
  const b = sized(btc);
  const i = sized(int);
  for (const d of [b.days, i.days]) {
    if (d !== null && d < 1) return { error: "A class ends before it starts." };
    if (d !== null && d > BOOTCAMP_LIMITS.maxDays) return { error: `A class runs at most ${BOOTCAMP_LIMITS.maxDays} days.` };
  }
  if (Math.max(b.startDay, i.startDay) > BOOTCAMP_LIMITS.startDay) {
    return { error: `The later class starts within ${BOOTCAMP_LIMITS.startDay} days of the first.` };
  }
  return { startDate, btcDays: b.days, intDays: i.days, btcStartDay: b.startDay, intStartDay: i.startDay };
}

/** A bootcamp's classes as they are kept. */
export type Classes = { startDate: string; btcDays: number | null; intDays: number | null; btcStartDay: number; intStartDay: number };

/**
 * A bootcamp's classes as they are kept: its first day moved to the earlier
 * class's, so that class starts on day 1, and a class it does not hold
 * starting on day 1. Null when it holds no class at all.
 */
export function normalClasses(c: Classes): Classes | null {
  const starts = [c.btcDays !== null ? c.btcStartDay : null, c.intDays !== null ? c.intStartDay : null].filter(
    (d): d is number => d !== null,
  );
  if (starts.length === 0) return null;
  const shift = Math.min(...starts) - 1;
  return {
    startDate: shiftDay(c.startDate, shift),
    btcDays: c.btcDays,
    intDays: c.intDays,
    btcStartDay: c.btcDays === null ? 1 : c.btcStartDay - shift,
    intStartDay: c.intDays === null ? 1 : c.intStartDay - shift,
  };
}
