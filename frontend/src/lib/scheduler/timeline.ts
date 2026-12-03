/**
 * When a schedule's sessions happen, and what clashes. Each session has its
 * own start, on the quarter hour, and a lane: 0 is the track-day's main line,
 * and 1 and 2 run beside it. The sessions of one lane never overlap, and the
 * time nothing is scheduled in is unscheduled. A session beside others is
 * only ever beside something: one that overlaps nothing in a lane before its
 * own moves into that lane, so the day returns to a single line as soon as
 * sessions stop running side by side. Day N of every track is
 * the same calendar day, so two sessions clash when they share a day number,
 * overlap in time, and need the same person or the same room. A class and
 * its SE track are taught to the same people, so two sessions on them also
 * clash when both are taught to engineers, or both to sales. Sessions side by
 * side on one track split its class between them, so they never clash over
 * attendees, only over a person or a room.
 *
 * Pure, so the schedule page recomputes it as a session is dragged and the
 * server saves by the same rules.
 */

import {
  AUDIENCE_TRACKS,
  CHECKLIST_PREP_DAY,
  SCHEDULE_LIMITS,
  type ChecklistPeriod,
  type ScheduleTrack,
  type SessionAudience,
  type SessionKind,
} from "@/db/schema";
import type { ClassLists } from "@/lib/scheduler/attendees";

export const TRACK_LABELS: Record<ScheduleTrack, string> = {
  btc: "Bootcamp",
  int: "Intermediate",
  btc_se: "SE Bootcamp",
  int_se: "SE Intermediate",
};

export const KIND_LABELS: Record<SessionKind, string> = {
  main: "Main",
  breakout: "Breakout",
  unstructured: "Unstructured",
};

export const KIND_HINTS: Record<SessionKind, string> = {
  main: "One room",
  breakout: "Multi-room",
  unstructured: "No rooms",
};

export const AUDIENCE_LABELS: Record<SessionAudience, string> = {
  both: "Both",
  sales: "Sales",
  engineers: "Engineers",
};

/** The groups of attendees a session can be taught to; "both" is each of them. */
export type AudienceGroup = Exclude<SessionAudience, "both">;

/** Who is in two sessions at once, as the subject of a sentence. */
export const GROUP_NAMES: Record<AudienceGroup, string> = {
  sales: "Sales attendees",
  engineers: "Engineers",
};

/** Who a new session on `track` is for, until it is changed: engineers on an SE track, both on a class. */
export function defaultAudience(track: ScheduleTrack): SessionAudience {
  return track === "btc_se" || track === "int_se" ? "engineers" : "both";
}

/** The class a track's attendees belong to: an SE track, the class it breaks out of. */
const classOf = (track: ScheduleTrack): ScheduleTrack => (track === "btc_se" ? "btc" : track === "int_se" ? "int" : track);

/** The candidates a track's sessions are taught to, as eVals stages them. */
export function stageOf(track: ScheduleTrack): "bootcamp" | "intermediate" {
  return track === "btc" || track === "btc_se" ? "bootcamp" : "intermediate";
}

/** A bootcamp's two classes: how many days each runs, null for one it does not hold, and the bootcamp's day each starts on. */
export type BootcampClasses = { btcDays: number | null; intDays: number | null; btcStartDay: number; intStartDay: number };

/** How many days a track runs: the SE tracks follow the class they break out of. Null when the bootcamp has no such class. */
export function trackDays(track: ScheduleTrack, bootcamp: Pick<BootcampClasses, "btcDays" | "intDays">): number | null {
  return stageOf(track) === "bootcamp" ? bootcamp.btcDays : bootcamp.intDays;
}

/** The day of the bootcamp a track's day 1 falls on: its class's first day, which an SE track shares. */
export function trackFirstDay(track: ScheduleTrack, bootcamp: Pick<BootcampClasses, "btcStartDay" | "intStartDay">): number {
  return stageOf(track) === "bootcamp" ? bootcamp.btcStartDay : bootcamp.intStartDay;
}

/** The date day `day` of `track` falls on, YYYY-MM-DD. */
export function trackDayDate(
  startDate: string,
  bootcamp: Pick<BootcampClasses, "btcStartDay" | "intStartDay">,
  track: ScheduleTrack,
  day: number,
): string {
  return dayDate(startDate, trackFirstDay(track, bootcamp) + day - 1);
}

/** A bootcamp's last day, counted from its first: where the later-ending of its classes ends. */
export function bootcampDayCount(bootcamp: BootcampClasses): number {
  return Math.max(
    bootcamp.btcDays === null ? 0 : bootcamp.btcStartDay + bootcamp.btcDays - 1,
    bootcamp.intDays === null ? 0 : bootcamp.intStartDay + bootcamp.intDays - 1,
    1,
  );
}

/** Which of its two classes a bootcamp holds. */
export function heldClasses(bootcamp: Pick<BootcampClasses, "btcDays" | "intDays">): { bootcamp: boolean; intermediate: boolean } {
  return { bootcamp: bootcamp.btcDays !== null, intermediate: bootcamp.intDays !== null };
}

/** "Bootcamp", "Intermediate" or "Bootcamp and Intermediate": the classes a bootcamp holds. */
export function classesLabel(bootcamp: Pick<BootcampClasses, "btcDays" | "intDays">): string {
  if (bootcamp.btcDays === null) return "Intermediate";
  return bootcamp.intDays === null ? "Bootcamp" : "Bootcamp and Intermediate";
}

/** The date a stage's class starts on, or null when the bootcamp does not hold it. */
export function classStartDate(startDate: string, bootcamp: BootcampClasses, stage: "bootcamp" | "intermediate"): string | null {
  const days = stage === "bootcamp" ? bootcamp.btcDays : bootcamp.intDays;
  return days === null ? null : dayDate(startDate, stage === "bootcamp" ? bootcamp.btcStartDay : bootcamp.intStartDay);
}

/**
 * Who a track's day is taught to: a class has its sales attendees and its
 * engineers, an SE track its engineers alone. The class lists stop at
 * `SCHEDULE_LIMITS.groupPeople` each, so a full one reads as "100+".
 */
export function attendeeCount(classes: ClassLists, track: ScheduleTrack): { count: string; noun: string } {
  const se = track === "btc_se" || track === "int_se";
  const lists = AUDIENCE_TRACKS[se ? "engineers" : "both"].map((t) => classes[stageOf(track)][t]);
  const n = lists.reduce((sum, l) => sum + l.length, 0);
  const capped = lists.some((l) => l.length >= SCHEDULE_LIMITS.groupPeople);
  return { count: `${n}${capped ? "+" : ""}`, noun: se ? (n === 1 ? "engineer" : "engineers") : n === 1 ? "attendee" : "attendees" };
}

/** Whether a track-day can hold checklist items: one the track runs, or Bootcamp's Prep Day. */
export function checklistDayExists(track: ScheduleTrack, day: number, bootcamp: Pick<BootcampClasses, "btcDays" | "intDays">): boolean {
  if (day === CHECKLIST_PREP_DAY.day) return track === CHECKLIST_PREP_DAY.track;
  return day >= 1 && day <= (trackDays(track, bootcamp) ?? 0);
}

/** What each half of a checklist's day is called. */
export const CHECKLIST_PERIOD_LABELS: Record<ChecklistPeriod, string> = { am: "Day", pm: "Evening" };

/** "Bootcamp, Day 2", or "Prep Day", with " · Day" or " · Evening" when given, for a checklist's title, the audit trail and the inbox. */
export function checklistDayLabel(track: ScheduleTrack, day: number, period?: ChecklistPeriod): string {
  const label = day === CHECKLIST_PREP_DAY.day ? "Prep Day" : `${TRACK_LABELS[track]}, Day ${day}`;
  return period ? `${label} · ${CHECKLIST_PERIOD_LABELS[period]}` : label;
}

/** Whether a checklist item's time can be set: only in the Day half of a class-day. Elsewhere it keeps one, unused. */
export function checklistAlarmApplies(item: { day: number; period: ChecklistPeriod }): boolean {
  return item.period === "am" && item.day !== CHECKLIST_PREP_DAY.day;
}

/** Whether a checklist item is marked on the schedule: it has a time that applies, and is still to do. */
export function checklistMarked(item: { day: number; period: ChecklistPeriod; alarm: number | null; done: boolean }): boolean {
  return item.alarm !== null && !item.done && checklistAlarmApplies(item);
}

/** "8:00 AM", for minutes after midnight. */
export function formatClock(minute: number): string {
  const h24 = Math.floor(minute / 60) % 24;
  const m = minute % 60;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${h24 < 12 ? "AM" : "PM"}`;
}

/** "1h 30m", "45m", "2h". */
export function formatLength(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/** `minutes` brought to a whole number of slots, at least one and at most the longest a session may be. */
export function snapMinutes(minutes: number): number {
  const { slot, maxMinutes } = SCHEDULE_LIMITS;
  return Math.min(maxMinutes, Math.max(slot, Math.round(minutes / slot) * slot));
}

/** The calendar date of day `day` of a bootcamp starting `startDate`, as YYYY-MM-DD. */
export function dayDate(startDate: string, day: number): string {
  const d = new Date(`${startDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + day - 1);
  return d.toISOString().slice(0, 10);
}

/** What a day adds up to: when it ends, how much of it to `dayEnd` is unscheduled, and how far past `dayEnd` it runs. */
export type DayTotal = {
  end: number;
  /** Minutes between `dayStart` and `dayEnd` that nothing is scheduled. */
  left: number;
  /** Minutes past `dayEnd`; 0 when it fits. */
  over: number;
};

type Timed = { start: number; minutes: number };

/** A session's lane; one saved before lanes, or made without one, is on the main line. */
type Laned = Timed & { lane?: number };
const laneOf = (s: { lane?: number }) => s.lane ?? 0;

export function dayTotal(sessions: readonly Timed[]): DayTotal {
  const { dayStart, dayEnd } = SCHEDULE_LIMITS;
  const end = Math.max(dayStart, ...sessions.map((s) => s.start + s.minutes));
  // Sessions side by side cover their time once.
  const unscheduled = gapsOf(sessions).reduce((sum, g) => sum + Math.max(0, Math.min(dayEnd, g.start + g.minutes) - g.start), 0);
  return { end, left: unscheduled, over: Math.max(0, end - dayEnd) };
}

/** The unscheduled stretches of a day: before, between and after its sessions, the last one only as far as `until`. */
export function gapsOf(sessions: readonly Timed[], until: number = SCHEDULE_LIMITS.dayEnd): Timed[] {
  const gaps: Timed[] = [];
  let at = SCHEDULE_LIMITS.dayStart;
  for (const s of [...sessions].sort((a, b) => a.start - b.start)) {
    if (s.start > at) gaps.push({ start: at, minutes: s.start - at });
    at = Math.max(at, s.start + s.minutes);
  }
  if (at < until) gaps.push({ start: at, minutes: until - at });
  return gaps;
}

/** Where a session after the last of `sessions` would start: the end of the day's last one, or `dayStart`. */
export function nextStart(sessions: readonly Timed[]): number {
  return Math.max(SCHEDULE_LIMITS.dayStart, ...sessions.map((s) => s.start + s.minutes));
}

/** A start brought to the quarter hour, no earlier than `dayStart`, and early enough to end by midnight. */
export function snapStart(start: number, minutes: number): number {
  const { slot, dayStart, latestEnd } = SCHEDULE_LIMITS;
  return Math.min(latestEnd - minutes, Math.max(dayStart, Math.round(start / slot) * slot));
}

const timeOverlaps = (a: Timed, b: Timed) => a.start < b.start + b.minutes && b.start < a.start + a.minutes;

/**
 * The day in start order with nothing overlapping in a lane: each session
 * keeps its start unless the one before it in its lane runs into it, and is
 * then pushed to that one's end, so a push uses up the unscheduled time
 * before it moves anything further. Session `firstId` goes ahead of any that
 * starts at the same time. Then each session beside others that no longer
 * overlaps anything in a lane before its own moves into the first such lane.
 */
export function settle<S extends Laned & { id: string }>(sessions: readonly S[], firstId?: string): S[] {
  const ordered = [...sessions].sort((a, b) => a.start - b.start || Number(b.id === firstId) - Number(a.id === firstId));
  const at = new Map<number, number>();
  const pushed = ordered.map((s) => {
    const lane = laneOf(s);
    const start = Math.max(s.start, at.get(lane) ?? -Infinity);
    at.set(lane, start + s.minutes);
    return start === s.start ? s : { ...s, start };
  });
  return gather(pushed).sort((a, b) => a.start - b.start || laneOf(a) - laneOf(b));
}

/** Each session beside others that overlaps nothing in a lane before its own, moved into the first such lane. */
function gather<S extends Laned & { id: string }>(sessions: S[]): S[] {
  const out = [...sessions];
  for (let changed = true; changed;) {
    changed = false;
    const order = out.map((s, i) => i).sort((i, j) => laneOf(out[i]!) - laneOf(out[j]!) || out[i]!.start - out[j]!.start);
    for (const i of order) {
      const s = out[i]!;
      for (let lane = 0; lane < laneOf(s); lane++) {
        if (out.some((o) => o.id !== s.id && laneOf(o) === lane && timeOverlaps(o, s))) continue;
        out[i] = { ...s, lane };
        changed = true;
        break;
      }
    }
  }
  return out;
}

/**
 * The day with `moved` put at `start` in `lane`, or as near it as fits.
 * Dropped on the top half of another session in that lane, it takes that
 * one's place and pushes it on; on the bottom half, it goes straight after
 * it. Whatever it then runs into in its lane is pushed later.
 */
export function dropAt<S extends Laned & { id: string }>(sessions: readonly S[], moved: S, start: number, lane = 0): S[] {
  const rest = sessions.filter((s) => s.id !== moved.id);
  let at = snapStart(start, moved.minutes);
  const under = rest.find((s) => laneOf(s) === lane && s.start < at && at < s.start + s.minutes);
  if (under) at = at - under.start < under.minutes / 2 ? under.start : under.start + under.minutes;
  return settle([...rest, { ...moved, start: at, lane }], moved.id);
}

/**
 * The day with session `id` moved up or down its own lane to `start`. Its
 * middle over another session in the lane, the two swap places: the earlier
 * slot's start and the later one's end stay put, as does the unscheduled time
 * between the sessions from one to the other, so nothing outside them moves.
 * Otherwise it goes into the unscheduled time its middle is in, slid to fit
 * there, and stays where it was if it does not fit. Nothing is ever pushed.
 */
export function swapAt<S extends Laned & { id: string }>(sessions: readonly S[], id: string, start: number): S[] {
  const moved = sessions.find((s) => s.id === id);
  if (!moved) return [...sessions];
  const lane = laneOf(moved);
  const line = sessions.filter((s) => laneOf(s) === lane).sort((a, b) => a.start - b.start);
  const rest = line.filter((s) => s.id !== id);
  const at = snapStart(start, moved.minutes);
  const middle = at + moved.minutes / 2;

  const over = rest.find((s) => s.start <= middle && middle < s.start + s.minutes);
  if (over) {
    const [i, j] = [line.indexOf(moved), line.indexOf(over)];
    const block = line.slice(Math.min(i, j), Math.max(i, j) + 1);
    const gaps = block.slice(1).map((s, k) => s.start - (block[k]!.start + block[k]!.minutes));
    const order = block.map((s) => (s === moved ? over : s === over ? moved : s));
    const starts = new Map<string, number>();
    let t = block[0]!.start;
    order.forEach((s, k) => {
      starts.set(s.id, t);
      t += s.minutes + (gaps[k] ?? 0);
    });
    return settle(sessions.map((s) => (starts.has(s.id) && starts.get(s.id) !== s.start ? { ...s, start: starts.get(s.id)! } : s)));
  }

  const { dayStart, latestEnd } = SCHEDULE_LIMITS;
  const from = Math.max(dayStart, ...rest.filter((s) => s.start + s.minutes <= middle).map((s) => s.start + s.minutes));
  const until = Math.min(latestEnd, ...rest.filter((s) => s.start > middle).map((s) => s.start));
  if (until - from < moved.minutes) return [...sessions];
  const placed = Math.min(until - moved.minutes, Math.max(from, at));
  return settle(sessions.map((s) => (s.id === id ? { ...s, start: placed } : s)));
}

/**
 * The longest a session starting at `start` in `lane` can run without
 * running into the next session there, or past midnight; at least a slot.
 * Session `excludeId`, the one being edited, is left out.
 */
export function roomAt(sessions: readonly (Laned & { id?: string })[], start: number, lane = 0, excludeId?: string): number {
  const { slot, maxMinutes, latestEnd } = SCHEDULE_LIMITS;
  const next = Math.min(
    latestEnd,
    ...sessions.filter((s) => s.id !== excludeId && laneOf(s) === lane && s.start + s.minutes > start).map((s) => s.start),
  );
  return Math.max(slot, Math.min(maxMinutes, next - start));
}

/** Whether a day's sessions are each on the quarter hour, inside the day, in a lane there is, and clear of the rest of their lane. */
export function fitsDay(sessions: readonly Laned[]): boolean {
  const { slot, dayStart, latestEnd, lanes } = SCHEDULE_LIMITS;
  const at = new Map<number, number>();
  for (const s of [...sessions].sort((a, b) => a.start - b.start)) {
    const lane = laneOf(s);
    if (!Number.isInteger(lane) || lane < 0 || lane >= lanes) return false;
    if (s.start % slot !== 0 || s.start < (at.get(lane) ?? dayStart) || s.start + s.minutes > latestEnd) return false;
    at.set(lane, s.start + s.minutes);
  }
  return true;
}

/** Sessions that run side by side, from the first one's start to the last one's end, a column for each lane they use. */
export type SideBySide<S extends Laned> = {
  start: number;
  end: number;
  /** Left to right; a session on its own has one. */
  columns: {
    lane: number;
    sessions: S[];
    /** The time in the group this column has nothing in; none when the group is one session. */
    gaps: Timed[];
  }[];
};

/**
 * A day's sessions in the groups the board draws them in: each group is the
 * sessions that overlap one another, directly or through others, split into
 * a column per lane, and the shorter columns' leftover time is unscheduled.
 */
export function sideBySide<S extends Laned>(sessions: readonly S[]): SideBySide<S>[] {
  const groups: { start: number; end: number; sessions: S[] }[] = [];
  for (const s of [...sessions].sort((a, b) => a.start - b.start || laneOf(a) - laneOf(b))) {
    const last = groups.at(-1);
    if (last && s.start < last.end) {
      last.sessions.push(s);
      last.end = Math.max(last.end, s.start + s.minutes);
    } else groups.push({ start: s.start, end: s.start + s.minutes, sessions: [s] });
  }
  return groups.map((g) => {
    const lanes = [...new Set(g.sessions.map(laneOf))].sort((a, b) => a - b);
    const columns = lanes.map((lane) => {
      const mine = g.sessions.filter((s) => laneOf(s) === lane);
      const gaps: Timed[] = [];
      if (lanes.length > 1) {
        let at = g.start;
        for (const s of mine) {
          if (s.start > at) gaps.push({ start: at, minutes: s.start - at });
          at = Math.max(at, s.start + s.minutes);
        }
        if (at < g.end) gaps.push({ start: at, minutes: g.end - at });
      }
      return { lane, sessions: mine, gaps };
    });
    return { start: g.start, end: g.end, columns };
  });
}

/** What a session needs to be checked for clashes. */
export type ClashSession = {
  id: string;
  track: ScheduleTrack;
  day: number;
  start: number;
  minutes: number;
  kind: SessionKind;
  audience: SessionAudience;
  name: string;
  roomId: string | null;
  staff: readonly { email: string; fullName: string; roomId: string | null }[];
  /** On another bootcamp's or event's schedule, that schedule's name; left out for one of this schedule's own. */
  where?: string;
};

/** The groups a session is taught to. An unstructured one teaches no one, whatever it was saved with. */
export function groupsOf(s: Pick<ClashSession, "kind" | "audience">): AudienceGroup[] {
  if (s.kind === "unstructured") return [];
  return s.audience === "both" ? ["sales", "engineers"] : [s.audience];
}

/** The emails a session takes up. An unstructured one takes none, whatever it was saved with. */
export function peopleOf(s: Pick<ClashSession, "kind" | "staff">): string[] {
  return s.kind === "unstructured" ? [] : s.staff.map((p) => p.email);
}

/** The rooms a session takes up: a main session's one, or each breakout instructor's. */
export function roomsOf(s: Pick<ClashSession, "kind" | "roomId" | "staff">): string[] {
  if (s.kind === "main") return s.roomId ? [s.roomId] : [];
  if (s.kind === "breakout") return s.staff.flatMap((p) => (p.roomId ? [p.roomId] : []));
  return [];
}

/** A session with its end. */
export type Placed<S extends ClashSession = ClashSession> = S & { end: number };

/** Every session of every track-day in `days`, with its end; anything else about them is kept. */
export function place<S extends ClashSession>(days: readonly (readonly S[])[]): Placed<S>[] {
  return days.flatMap((sessions) => sessions.map((s) => ({ ...s, end: s.start + s.minutes })));
}

/** Why someone or something cannot be in a session: the other one it would be in at the same time. */
export type Clash = {
  sessionId: string;
  name: string;
  track: ScheduleTrack;
  day: number;
  start: number;
  end: number;
  /** The person, room or attendees the two share. */
  what: { kind: "person"; email: string; fullName: string } | { kind: "room"; roomId: string } | { kind: "audience"; group: AudienceGroup };
  /** The other session's schedule, when it is another bootcamp's or event's. */
  where?: string;
};

const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) => a.start < b.end && b.start < a.end;

function clashOf(other: Placed, what: Clash["what"]): Clash {
  return {
    sessionId: other.id,
    name: other.name,
    track: other.track,
    day: other.day,
    start: other.start,
    end: other.end,
    what,
    ...(other.where ? { where: other.where } : {}),
  };
}

/**
 * The groups both sessions teach, when they are on a class and its SE track:
 * those attendees cannot be in both. Two side by side on one track split its
 * class between them, so share none.
 */
function sharedGroups(
  a: Pick<ClashSession, "track" | "kind" | "audience">,
  b: Pick<ClashSession, "track" | "kind" | "audience">,
): AudienceGroup[] {
  if (a.track === b.track || classOf(a.track) !== classOf(b.track)) return [];
  const theirs = new Set(groupsOf(b));
  return groupsOf(a).filter((g) => theirs.has(g));
}

/**
 * The clashes of every session that has any, by its id: each other session
 * that overlaps it on the same day and shares a person, a room, or the
 * attendees it is taught to.
 */
export function findClashes(placed: readonly Placed[]): Map<string, Clash[]> {
  const byDay = new Map<number, Placed[]>();
  for (const s of placed) byDay.set(s.day, [...(byDay.get(s.day) ?? []), s]);

  const found = new Map<string, Clash[]>();
  for (const sessions of byDay.values()) {
    for (let i = 0; i < sessions.length; i++) {
      for (let j = i + 1; j < sessions.length; j++) {
        const a = sessions[i]!;
        const b = sessions[j]!;
        if (!overlaps(a, b)) continue;
        const bPeople = new Set(peopleOf(b));
        const bRooms = new Set(roomsOf(b));
        for (const p of a.staff) {
          if (!peopleOf(a).includes(p.email) || !bPeople.has(p.email)) continue;
          const what = { kind: "person" as const, email: p.email, fullName: p.fullName };
          found.set(a.id, [...(found.get(a.id) ?? []), clashOf(b, what)]);
          found.set(b.id, [...(found.get(b.id) ?? []), clashOf(a, what)]);
        }
        for (const roomId of new Set(roomsOf(a))) {
          if (!bRooms.has(roomId)) continue;
          const what = { kind: "room" as const, roomId };
          found.set(a.id, [...(found.get(a.id) ?? []), clashOf(b, what)]);
          found.set(b.id, [...(found.get(b.id) ?? []), clashOf(a, what)]);
        }
        for (const group of sharedGroups(a, b)) {
          const what = { kind: "audience" as const, group };
          found.set(a.id, [...(found.get(a.id) ?? []), clashOf(b, what)]);
          found.set(b.id, [...(found.get(b.id) ?? []), clashOf(a, what)]);
        }
      }
    }
  }
  return found;
}

/**
 * The sessions beside `session` on its class or SE track, during `slot`, that
 * teach any of the same attendees. For the session dialog, as its audience,
 * kind or length is changed.
 */
export function audienceClashes(
  placed: readonly Placed[],
  session: Pick<ClashSession, "track" | "kind" | "audience">,
  slot: Slot,
): Clash[] {
  return placed.flatMap((s) =>
    s.id === slot.excludeId || s.day !== slot.day || !overlaps(s, slot)
      ? []
      : sharedGroups(session, s).map((group) => clashOf(s, { kind: "audience", group })),
  );
}

/** A time a session would take: day, start and end, leaving out the session itself if it is one being edited. */
export type Slot = { day: number; start: number; end: number; excludeId?: string };

/** What each person and each room is already doing during `slot`, keyed by email and by room id. */
export function busyDuring(placed: readonly Placed[], slot: Slot): { people: Map<string, Clash[]>; rooms: Map<string, Clash[]> } {
  const people = new Map<string, Clash[]>();
  const rooms = new Map<string, Clash[]>();
  for (const s of placed) {
    if (s.id === slot.excludeId || s.day !== slot.day || !overlaps(s, slot)) continue;
    for (const p of s.staff) {
      if (!peopleOf(s).includes(p.email)) continue;
      people.set(p.email, [...(people.get(p.email) ?? []), clashOf(s, { kind: "person", email: p.email, fullName: p.fullName })]);
    }
    for (const roomId of new Set(roomsOf(s))) {
      rooms.set(roomId, [...(rooms.get(roomId) ?? []), clashOf(s, { kind: "room", roomId })]);
    }
  }
  return { people, rooms };
}

/** "Command of the Message · Bootcamp, Day 2, 12:00 PM–2:00 PM". */
export function describeClash(c: Omit<Clash, "what">): string {
  if (c.where) return `${c.name} · ${c.where}, Day ${c.day}, ${formatClock(c.start)}–${formatClock(c.end)}`;
  return `${c.name} · ${TRACK_LABELS[c.track]}, Day ${c.day}, ${formatClock(c.start)}–${formatClock(c.end)}`;
}
