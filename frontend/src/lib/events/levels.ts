/** Comparing what someone may do on an event. Pure, so the pages can share it. */

import { EVENT_ACCESS_LEVELS, type EventAccessLevel } from "@/db/schema";

/** The higher of two levels; null is none. */
export function higherLevel(a: EventAccessLevel | null, b: EventAccessLevel | null): EventAccessLevel | null {
  if (a === null) return b;
  if (b === null) return a;
  return EVENT_ACCESS_LEVELS.indexOf(a) >= EVENT_ACCESS_LEVELS.indexOf(b) ? a : b;
}

/** Whether `level` reaches `minimum`. */
export function atLeast(level: EventAccessLevel | null, minimum: EventAccessLevel): boolean {
  return level !== null && EVENT_ACCESS_LEVELS.indexOf(level) >= EVENT_ACCESS_LEVELS.indexOf(minimum);
}

export const ACCESS_LEVEL_LABELS: Record<EventAccessLevel, string> = { view: "View", edit: "Edit", admin: "Admin" };
