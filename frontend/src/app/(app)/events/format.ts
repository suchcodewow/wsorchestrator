/** How Events writes its dates and statuses. */

import type { EventStatus } from "@/db/schema";

export const EVENT_STATUS_LABELS: Record<EventStatus, string> = { active: "Active", complete: "Complete" };

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const DAY_YEAR = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

const at = (iso: string) => new Date(`${iso}T00:00:00Z`);

/** `YYYY-MM-DD` to `YYYY-MM-DD` as "Feb 3 – Feb 6, 2027", or one day alone. */
export function formatDays(start: string, end: string): string {
  if (start === end) return DAY_YEAR.format(at(start));
  return `${(start.slice(0, 4) === end.slice(0, 4) ? DAY : DAY_YEAR).format(at(start))} – ${DAY_YEAR.format(at(end))}`;
}

/** The date of day `n` of an event starting `start`, 1 being the first. */
export function dayDate(start: string, n: number): string {
  const d = at(start);
  d.setUTCDate(d.getUTCDate() + n - 1);
  return d.toISOString().slice(0, 10);
}

/** Day `n` as "Day 2 · Tue, Feb 4". */
export function dayLabel(start: string, n: number): string {
  return `Day ${n} · ${new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(at(dayDate(start, n)))}`;
}

/** The night after day `n`, 0 being the night before day 1: "Mon, Feb 2". */
export function nightLabel(start: string, n: number): string {
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }).format(
    at(dayDate(start, n)),
  );
}
