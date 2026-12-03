/**
 * What the board and the session dialog need to know about the schedule they
 * are drawing, whichever kind it is: a bootcamp's four fixed tracks all start
 * on day 1, an event's tracks are its own and start on days of their own.
 *
 * An event's track ids travel in the same `track` field a bootcamp's track
 * names do (typed `ScheduleTrack`), so everything that only moves sessions
 * around works on both unchanged. Anything that turns a track into words, a
 * day count or a date asks the host instead of the bootcamp tables.
 */

import { SESSION_AUDIENCES, SCHEDULE_TRACKS, type ScheduleTrack, type SessionKind } from "@/db/schema";
import type { ScheduleEvent } from "@/lib/events/schedule";
import type { ScheduleBootcamp } from "@/lib/scheduler/schedule";
import {
  AUDIENCE_LABELS,
  TRACK_LABELS,
  bootcampDayCount,
  dayDate,
  describeClash,
  formatClock,
  trackDays,
  trackFirstDay,
  type Clash,
} from "@/lib/scheduler/timeline";

export type HostTrack = { key: ScheduleTrack; label: string; days: number; firstDay: number };

export type ScheduleHost = {
  kind: "bootcamp" | "event";
  id: string;
  /** The schedule's API, without a trailing slash. */
  api: string;
  /** The date of the schedule's day 1. */
  startDate: string;
  /** The tracks that run, in order. */
  tracks: HostTrack[];
  /** The schedule's last day. */
  dayCount: number;
  /** The kinds a session may be, in order. */
  kinds: readonly SessionKind[];
  /** Who a session may be taught to, in order, with the words for each. */
  audiences: readonly { value: string; label: string }[];
  /** Whose sessions they are, for "… is not one of them". */
  poolNoun: string;
  /** Whether sessions have comments; both kinds do. */
  comments: boolean;
};

const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

export const trackOf = (host: ScheduleHost, track: string) => host.tracks.find((t) => t.key === track);

export const trackLabel = (host: ScheduleHost, track: string) => trackOf(host, track)?.label ?? "Track";

/** The day of the schedule that day `day` of `track` falls on. */
export const scheduleDay = (host: ScheduleHost, track: string, day: number) => (trackOf(host, track)?.firstDay ?? 1) + day - 1;

/** The date day `day` of `track` falls on. */
export const dateOf = (host: ScheduleHost, track: string, day: number) => dayDate(host.startDate, scheduleDay(host, track, day));

/**
 * "Command of the Message · Bootcamp, Day 2, 12:00 PM–2:00 PM": what a clash
 * is with. A clash's day is the schedule's day; on an event it is said as its
 * date, since its tracks number their days from their own starts.
 */
export function describeOn(host: ScheduleHost, c: Omit<Clash, "what">): string {
  const date = () => WEEKDAY.format(new Date(`${dayDate(host.startDate, c.day)}T00:00:00Z`));
  // On another bootcamp or event: that schedule's name, and the date, since its days are numbered its own way.
  if (c.where) return `${c.name} · ${c.where}, ${date()}, ${formatClock(c.start)}–${formatClock(c.end)}`;
  // A bootcamp's clash names its track's own day, as its columns do.
  if (host.kind === "bootcamp") return describeClash({ ...c, day: c.day - (trackOf(host, c.track)?.firstDay ?? 1) + 1 });
  return `${c.name} · ${trackLabel(host, c.track)}, ${date()}, ${formatClock(c.start)}–${formatClock(c.end)}`;
}

export function bootcampHost(bootcamp: ScheduleBootcamp): ScheduleHost {
  return {
    kind: "bootcamp",
    id: bootcamp.id,
    api: `/api/scheduler/bootcamps/${bootcamp.id}`,
    startDate: bootcamp.startDate,
    tracks: SCHEDULE_TRACKS.filter((t) => (trackDays(t, bootcamp) ?? 0) > 0).map((key) => ({
      key,
      label: TRACK_LABELS[key],
      days: trackDays(key, bootcamp) ?? 0,
      firstDay: trackFirstDay(key, bootcamp),
    })),
    dayCount: bootcampDayCount(bootcamp),
    kinds: ["main", "breakout", "unstructured"],
    audiences: SESSION_AUDIENCES.map((value) => ({ value, label: AUDIENCE_LABELS[value] })),
    poolNoun: "a Training administrator or on this bootcamp's Additional Staff",
    comments: true,
  };
}

export function eventHost(event: ScheduleEvent): ScheduleHost {
  const tracks = event.tracks.map((t) => ({ key: t.id as ScheduleTrack, label: t.name, days: t.days, firstDay: t.startDay }));
  return {
    kind: "event",
    id: event.id,
    api: `/api/events/${event.id}`,
    startDate: event.startDate,
    tracks,
    dayCount: Math.max(1, ...tracks.map((t) => t.firstDay + t.days - 1)),
    kinds: ["main", "breakout", "unstructured"],
    audiences: [
      { value: "both", label: "All" },
      { value: "general", label: "General" },
    ],
    poolNoun: "an Events Administrator or on this event's Additional Staff",
    comments: true,
  };
}
