/**
 * A schedule, a bootcamp's or an event's: its tracks of days, each day a list
 * of sessions in start order, none overlapping another in its lane; see
 * `timeline.ts`. Read a track-day at a time, so no query fetches more than
 * `SCHEDULE_LIMITS.sessionsPerDay`.
 *
 * Who can run a session is the schedule's people: for a bootcamp every
 * Training administrator and its Additional Staff. Nothing busy is refused:
 * someone or a room busy elsewhere at the time, on this schedule or any other
 * bootcamp or event that day, can be added, and the schedule shows it in red.
 * Moving or resizing sessions is not refused either, nor is pushing the ones
 * after a session later to make room for it: it saves, and the schedule shows
 * what now clashes in red, since a day is often rearranged through a clash on
 * the way to a plan that has none.
 */

import "server-only";
import { COPY_ALL, type CopyParts } from "./copy-parts";

import { and, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  AUDIENCE_TRACKS,
  BOOTCAMP_LIMITS,
  CHECKLIST_LIMITS,
  CHECKLIST_PREP_DAY,
  EVALS_SLACK_CONTACT_LIMITS,
  SCHEDULE_LIMITS,
  SCHEDULE_TRACKS,
  bootcamps,
  employees,
  eventTracks,
  events,
  evalsAssessments,
  facilities,
  facilityRooms,
  mentions,
  scheduleChecklistItems,
  scheduleSessionComments,
  scheduleSessionGroups,
  scheduleSessionStaff,
  scheduleSessions,
  users,
  type BootcampStatus,
  type ChecklistPeriod,
  type EvalsAssessmentStage,
  SESSION_AUDIENCES,
  type ScheduleTrack,
  type SessionAudience,
  type SessionColor,
  type SessionKind,
} from "@/db/schema";
import { noteAudit } from "@/lib/audit-context";
import { normalEmail } from "@/lib/evals/history-values";
import { employeeNameOf } from "@/lib/evals/roster";
import { taggerOf } from "@/lib/mention-store";
import { classLists, type ClassLists } from "@/lib/scheduler/attendees";
import { roomsOf as facilityRoomsOf, type RoomRow } from "@/lib/scheduler/facilities";
import { staffPicks } from "@/lib/scheduler/additional-staff";
import { isForeignKeyViolation } from "@/lib/scheduler/pg-errors";
import { sessionLookSchema } from "@/lib/scheduler/session-types";
import {
  TRACK_LABELS,
  audienceClashes,
  busyDuring,
  defaultAudience,
  dropAt,
  fitsDay,
  nextStart,
  place,
  settle,
  stageOf,
  trackDays,
  trackFirstDay,
  type Clash,
} from "@/lib/scheduler/timeline";

export type StaffRow = {
  email: string;
  fullName: string;
  leader: boolean;
  /** A breakout instructor's room; null in any other kind of session. */
  roomId: string | null;
};

export type SessionRow = {
  id: string;
  track: ScheduleTrack;
  day: number;
  /** Minutes after midnight. */
  start: number;
  minutes: number;
  /** 0 for the day's main line; 1 or 2 beside it. */
  lane: number;
  kind: SessionKind;
  /** Who it is taught to; an unstructured session teaches no one, whatever this says. */
  audience: SessionAudience;
  typeId: string | null;
  name: string;
  description: string;
  emoji: string;
  color: SessionColor;
  roomId: string | null;
  /** The assessment a breakout's groups are scored on; null on any other kind. */
  assessmentId: string | null;
  /** A breakout with "No assessment" picked on purpose, which nothing warns about; always so on an event's. */
  noAssessment: boolean;
  /** The leader first, then the other instructors in order. */
  staff: StaffRow[];
  comments: number;
  /** The most attendees any one instructor's breakout group holds; 0 when nobody is assigned. */
  largestGroup: number;
  /** Everyone in its breakout groups, by email. */
  assigned: string[];
  updatedAt: Date;
};

export type ScheduleBootcamp = {
  id: string;
  /** Its first day: the earlier of its classes' first days. */
  startDate: string;
  /** Null when it holds no Bootcamp class. */
  btcDays: number | null;
  intDays: number | null;
  /** The day of the bootcamp each class's day 1 falls on; its SE track's too. */
  btcStartDay: number;
  intStartDay: number;
  status: BootcampStatus;
  facilityId: string | null;
  facilityName: string | null;
};

export type Instructor = {
  email: string;
  fullName: string;
  /** An administrator of the schedule's area, or only on its Additional Staff. */
  role: "administrator" | "staff";
};

/** An assessment a breakout can be scored on. */
export type BreakoutAssessment = { id: string; name: string; stage: EvalsAssessmentStage; active: boolean };

export type Schedule = {
  bootcamp: ScheduleBootcamp;
  /** The facility's rooms, in order; none before a facility is picked. */
  rooms: RoomRow[];
  instructors: Instructor[];
  /** Every active assessment, and any inactive one a breakout here still names. */
  assessments: BreakoutAssessment[];
  /** Each track's days, in order: `days[track][d]` is day d + 1. A track the bootcamp does not hold has none. */
  days: Record<ScheduleTrack, SessionRow[][]>;
  /** Who each class is now, so a breakout can say who it has left out. */
  classes: ClassLists;
  /** Other bootcamps' and events' sessions its people or rooms are in on its days, for clashes across schedules. */
  outside: OutsideSession[];
};

// Spelled out, because Drizzle leaves the table off a column in a one-table
// query, and an unqualified `id` inside these would mean the staff row's own.
// Named as the instructor pool names them: an administrator by their account,
// a judge as the employee list has them.
const staffJson = sql<StaffRow[]>`coalesce((
  select json_agg(json_build_object(
    'email', st.email,
    'fullName', coalesce(
      (select nullif(u.name, '') from users u where lower(u.email) = st.email order by u.id limit 1),
      nullif(${employeeNameOf(sql`st.email`)}, ''),
      st.email),
    'leader', st.leader, 'roomId', st.room_id
  ) order by st.leader desc, st.position, st.email)
  from ${scheduleSessionStaff} st where st.session_id = ${scheduleSessions}.id
), '[]'::json)`;

/** A session's leader, named as `staffJson` names its staff; '' when it has none. */
export const sessionLeaderName = sql<string>`coalesce((
  select coalesce(
    (select nullif(u.name, '') from users u where lower(u.email) = st.email order by u.id limit 1),
    nullif(${employeeNameOf(sql`st.email`)}, ''),
    st.email)
  from ${scheduleSessionStaff} st where st.session_id = ${scheduleSessions}.id and st.leader limit 1
), '')`;

const commentCount = sql<number>`(select count(*)::int from ${scheduleSessionComments} c where c.session_id = ${scheduleSessions}.id)`;

const largestGroup = sql<number>`coalesce((
  select max(n) from (
    select count(*)::int n from ${scheduleSessionGroups} g where g.session_id = ${scheduleSessions}.id group by g.instructor_email
  ) sizes
), 0)`;

const assignedJson = sql<string[]>`coalesce((
  select json_agg(g.email order by g.email) from ${scheduleSessionGroups} g where g.session_id = ${scheduleSessions}.id
), '[]'::json)`;

const SESSION_COLUMNS = {
  id: scheduleSessions.id,
  track: scheduleSessions.track,
  day: scheduleSessions.day,
  start: scheduleSessions.start,
  minutes: scheduleSessions.minutes,
  lane: scheduleSessions.lane,
  kind: scheduleSessions.kind,
  audience: scheduleSessions.audience,
  typeId: sql<string | null>`coalesce(${scheduleSessions.typeId}, ${scheduleSessions.eventTypeId})`,
  name: scheduleSessions.name,
  description: scheduleSessions.description,
  emoji: scheduleSessions.emoji,
  color: scheduleSessions.color,
  roomId: scheduleSessions.roomId,
  assessmentId: scheduleSessions.assessmentId,
  noAssessment: scheduleSessions.noAssessment,
  staff: staffJson,
  comments: commentCount,
  largestGroup,
  assigned: assignedJson,
  updatedAt: scheduleSessions.updatedAt,
};

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Pick<typeof db, "select">;

// ─── Whose schedule ─────────────────────────────────────────────────────────

/**
 * The schedule a session is on: a bootcamp's, or an event's. Everything that
 * reads or writes sessions goes through one, so the two share every rule.
 *
 * A track is a key: a bootcamp's are its four fixed ones, an event's are its
 * tracks' ids. `firstDay` is the day of the schedule a track's day 1 falls
 * on. Every bootcamp track starts on day 1, so a bootcamp's track-day and its
 * day are the same number; an event's tracks start on their own days, so two
 * of its sessions clash by the event day they share, not the track day.
 */
export type ScheduleOwner = {
  kind: "bootcamp" | "event";
  id: string;
  /** The date of the schedule's day 1. */
  startDate: string;
  facilityId: string | null;
  /** Who can run a session on it. */
  pool: () => Promise<Instructor[]>;
  tracks: { key: string; days: number; firstDay: number }[];
  /** How the audit trail names one of its sessions. */
  label: (s: { name: string; track: string; day: number }) => string;
  /** How the audit trail names the schedule as a whole. */
  scheduleLabel: string;
};

export function bootcampOwner(bootcamp: ScheduleBootcamp): ScheduleOwner {
  return {
    kind: "bootcamp",
    id: bootcamp.id,
    startDate: bootcamp.startDate,
    facilityId: bootcamp.facilityId,
    pool: () => instructorPool(bootcamp.id),
    tracks: SCHEDULE_TRACKS.map((key) => ({ key, days: trackDays(key, bootcamp) ?? 0, firstDay: trackFirstDay(key, bootcamp) })),
    label: (s) => `${s.name} (bootcamp starting ${bootcamp.startDate}, ${s.track} day ${s.day})`,
    scheduleLabel: `Schedule of the bootcamp starting ${bootcamp.startDate}`,
  };
}

/** The sessions of `owner`'s schedule, as SQL. */
const ownedBy = (owner: ScheduleOwner) =>
  owner.kind === "bootcamp" ? eq(scheduleSessions.bootcampId, owner.id) : eq(scheduleSessions.eventId, owner.id);

/** The column a raw statement narrows to `owner` by. */
const ownerColumn = (owner: ScheduleOwner) => (owner.kind === "bootcamp" ? sql`s.bootcamp_id` : sql`s.event_id`);

/** How many days `track` runs on `owner`'s schedule; 0 when it holds no such track. */
export const daysOn = (owner: ScheduleOwner, track: string) => owner.tracks.find((t) => t.key === track)?.days ?? 0;

/** The day of `owner`'s schedule that day `day` of `track` falls on. */
export const scheduleDayOf = (owner: ScheduleOwner, track: string, day: number) =>
  (owner.tracks.find((t) => t.key === track)?.firstDay ?? 1) + day - 1;

/** One track-day's sessions in start order. */
async function loadDay(reader: Reader, owner: ScheduleOwner, track: string, day: number): Promise<SessionRow[]> {
  return reader
    .select(SESSION_COLUMNS)
    .from(scheduleSessions)
    .where(and(ownedBy(owner), eq(scheduleSessions.track, track as ScheduleTrack), eq(scheduleSessions.day, day)))
    .orderBy(scheduleSessions.start, scheduleSessions.lane, scheduleSessions.createdAt, scheduleSessions.id)
    .limit(SCHEDULE_LIMITS.sessionsPerDay);
}

/** Every track-day of `owner`'s schedule, by track key: `days[track][d]` is day d + 1. */
export async function loadOwnedDays(owner: ScheduleOwner): Promise<Record<string, SessionRow[][]>> {
  const perTrack = await Promise.all(
    owner.tracks.map((t) => Promise.all(Array.from({ length: t.days }, (_, d) => loadDay(db, owner, t.key, d + 1)))),
  );
  return Object.fromEntries(owner.tracks.map((t, i) => [t.key, perTrack[i]!]));
}

// ─── Other schedules on the same days ───────────────────────────────────────

/**
 * A session on another bootcamp's or event's schedule, on a day this one runs
 * too, that one of this schedule's people or rooms is in. It is only ever
 * checked against, never drawn or moved: its `day` is this schedule's day it
 * falls on, its `track` is a key no track of this schedule has (so it never
 * shares a class's attendees with one of this schedule's sessions), and
 * `where` names the schedule it is on.
 */
export type OutsideSession = {
  id: string;
  track: ScheduleTrack;
  day: number;
  start: number;
  minutes: number;
  kind: SessionKind;
  audience: SessionAudience;
  name: string;
  roomId: string | null;
  staff: StaffRow[];
  where: string;
};

/** The most other schedules' sessions one schedule is checked against. */
const OUTSIDE_LIMIT = 500;

/**
 * A session's calendar date, whichever kind of schedule it is on: `day`
 * counts from the first day of its bootcamp class, or of its event track.
 */
const sessionDate = sql<string>`coalesce(
  ${bootcamps.startDate}
    + (case when ${scheduleSessions.track} in ('int', 'int_se') then ${bootcamps.intStartDay} else ${bootcamps.btcStartDay} end - 1)
    + (${scheduleSessions.day} - 1),
  ${events.startDate} + (${eventTracks.startDay} - 1) + (${scheduleSessions.day} - 1)
)`;

const DATE_LABEL = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/**
 * The sessions of every other bootcamp and event, from day `from` to day `to`
 * of `owner`'s schedule, that one of `people` leads or instructs in or that
 * takes one of the rooms of `owner`'s facility. What anyone could be added to
 * on this schedule is busy with elsewhere, and nothing more.
 */
export async function outsideSessions(owner: ScheduleOwner, people: string[], from: number, to: number): Promise<OutsideSession[]> {
  const s = scheduleSessions;
  const first = sql`${owner.startDate}::date + ${from - 1}::int`;
  const last = sql`${owner.startDate}::date + ${to - 1}::int`;
  const theirs =
    people.length > 0
      ? sql`exists (select 1 from ${scheduleSessionStaff} st where st.session_id = ${s.id} and st.email in ${people})`
      : sql`false`;
  const rooms = owner.facilityId
    ? sql`exists (
        select 1 from ${facilityRooms} r where r.facility_id = ${owner.facilityId}
           and (r.id = ${s.roomId} or exists (select 1 from ${scheduleSessionStaff} st where st.session_id = ${s.id} and st.room_id = r.id))
      )`
    : sql`false`;
  const rows = await db
    .select({
      id: s.id,
      date: sql<string>`(${sessionDate})::text`,
      start: s.start,
      minutes: s.minutes,
      kind: s.kind,
      audience: s.audience,
      name: s.name,
      roomId: s.roomId,
      staff: staffJson,
      bootcampStart: bootcamps.startDate,
      eventName: events.name,
      owner: sql<string>`coalesce(${s.bootcampId}, ${s.eventId})::text`,
    })
    .from(s)
    .leftJoin(bootcamps, eq(bootcamps.id, s.bootcampId))
    .leftJoin(events, eq(events.id, s.eventId))
    .leftJoin(eventTracks, eq(eventTracks.id, s.eventTrackId))
    .where(
      and(
        // Not `not (owned)`: on the other kind of schedule that column is null, and the test would be too.
        owner.kind === "bootcamp" ? sql`${s.bootcampId} is distinct from ${owner.id}` : sql`${s.eventId} is distinct from ${owner.id}`,
        sql`${s.kind} <> 'unstructured'`,
        sql`${sessionDate} between ${first} and ${last}`,
        or(theirs, rooms),
      ),
    )
    .orderBy(sessionDate, s.start, s.id)
    .limit(OUTSIDE_LIMIT);
  const dayOf = (date: string) =>
    Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${owner.startDate}T00:00:00Z`)) / 86_400_000) + 1;
  return rows.map((r) => ({
    id: r.id,
    track: `outside:${r.owner}` as ScheduleTrack,
    day: dayOf(r.date),
    start: r.start,
    minutes: r.minutes,
    kind: r.kind,
    audience: r.audience,
    name: r.name,
    roomId: r.roomId,
    staff: r.staff,
    where:
      r.eventName ??
      (r.bootcampStart ? `Bootcamp starting ${DATE_LABEL.format(new Date(`${r.bootcampStart}T00:00:00Z`))}` : "Another schedule"),
  }));
}

/** Other schedules' sessions on day `day` of `owner`'s, as the day's other sessions are loaded. */
async function outsideOn(owner: ScheduleOwner, day: number): Promise<SessionRow[]> {
  const people = (await owner.pool()).map((p) => p.email);
  // Shaped as a session row for the clash rules, which read only what an outside session has.
  return (await outsideSessions(owner, people, day, day)) as unknown as SessionRow[];
}

/** The schedule's first and last day. */
function spanOf(owner: ScheduleOwner): { from: number; to: number } {
  const running = owner.tracks.filter((t) => t.days > 0);
  if (running.length === 0) return { from: 1, to: 1 };
  return { from: Math.min(...running.map((t) => t.firstDay)), to: Math.max(...running.map((t) => t.firstDay + t.days - 1)) };
}

/** Every other schedule's session `owner`'s people or rooms are in, on any of its days. */
export async function outsideOf(owner: ScheduleOwner, pool?: Instructor[]): Promise<OutsideSession[]> {
  const { from, to } = spanOf(owner);
  const people = (pool ?? (await owner.pool())).map((p) => p.email);
  return outsideSessions(owner, people, from, to);
}

/**
 * Day `day` of the schedule on every track that runs then, for checking
 * clashes. Each session's `day` is the schedule's day rather than its track's,
 * so sessions on tracks that start on different days are compared by when
 * they really are; on a bootcamp the two are the same.
 */
async function loadDayAcrossTracks(reader: Reader, owner: ScheduleOwner, day: number): Promise<SessionRow[][]> {
  const running = owner.tracks.filter((t) => t.days > 0 && day >= t.firstDay && day < t.firstDay + t.days);
  const days = await Promise.all(running.map((t) => loadDay(reader, owner, t.key, day - t.firstDay + 1)));
  return days.map((sessions) => sessions.map((s) => (s.day === day ? s : { ...s, day })));
}

export async function scheduleBootcamp(id: string): Promise<ScheduleBootcamp | null> {
  const [row] = await db
    .select({
      id: bootcamps.id,
      startDate: bootcamps.startDate,
      btcDays: bootcamps.btcDays,
      intDays: bootcamps.intDays,
      btcStartDay: bootcamps.btcStartDay,
      intStartDay: bootcamps.intStartDay,
      status: bootcamps.status,
      facilityId: bootcamps.facilityId,
      facilityName: facilities.name,
    })
    .from(bootcamps)
    .leftJoin(facilities, eq(facilities.id, bootcamps.facilityId))
    .where(eq(bootcamps.id, id));
  return row ?? null;
}

/** Everyone who can run a session at this bootcamp: Training administrators, then its Additional Staff. */
export async function instructorPool(bootcampId: string): Promise<Instructor[]> {
  const [admins, judges] = await Promise.all([
    db
      .select({ email: sql<string>`lower(${users.email})`, name: users.name })
      .from(users)
      .where(and(sql`${users.email} is not null`, or(eq(users.trainingRole, "administrator"), eq(users.isPlatformAdmin, true))))
      .orderBy(sql`lower(coalesce(nullif(${users.name}, ''), ${users.email}))`)
      .limit(100),
    staffPicks(bootcampId),
  ]);
  const pool = new Map<string, Instructor>();
  for (const a of admins) pool.set(a.email, { email: a.email, fullName: a.name || a.email, role: "administrator" });
  for (const j of judges) {
    if (!pool.has(j.email)) pool.set(j.email, { email: j.email, fullName: j.fullName || j.email, role: "staff" });
  }
  return [...pool.values()];
}

async function breakoutAssessments(bootcampId: string): Promise<BreakoutAssessment[]> {
  const a = evalsAssessments;
  const named = sql`${a.id} in (select s.assessment_id from ${scheduleSessions} s where s.bootcamp_id = ${bootcampId})`;
  return db
    .select({ id: a.id, name: a.name, stage: a.stage, active: a.active })
    .from(a)
    .where(or(eq(a.active, true), named))
    .orderBy(sql`lower(${a.name})`, a.id)
    .limit(100);
}

/** A breakout that names no assessment, so nobody finds its groups under Assigned to me. */
export type UnassignedBreakout = {
  id: string;
  name: string;
  track: ScheduleTrack;
  day: number;
  start: number;
  bootcampId: string;
  bootcampStartDate: string;
  bootcampStatus: BootcampStatus;
};

/**
 * The breakouts at bootcamps still to run, or running now, that name no
 * assessment and do not have "No assessment" picked: the first 100 by bootcamp, then track, day and start, and how
 * many there are in all.
 */
export async function unassignedBreakouts(): Promise<{ rows: UnassignedBreakout[]; total: number }> {
  const s = scheduleSessions;
  const where = and(
    eq(s.kind, "breakout"),
    sql`${s.assessmentId} is null`,
    eq(s.noAssessment, false),
    inArray(bootcamps.status, ["scheduled", "active"]),
  );
  const [rows, [count]] = await Promise.all([
    db
      .select({
        id: s.id,
        name: s.name,
        track: s.track,
        day: s.day,
        start: s.start,
        bootcampId: bootcamps.id,
        bootcampStartDate: bootcamps.startDate,
        bootcampStatus: bootcamps.status,
      })
      .from(s)
      .innerJoin(bootcamps, eq(bootcamps.id, s.bootcampId))
      .where(where)
      .orderBy(bootcamps.startDate, bootcamps.id, s.track, s.day, s.start, s.id)
      .limit(100),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(s)
      .innerJoin(bootcamps, eq(bootcamps.id, s.bootcampId))
      .where(where),
  ]);
  return { rows, total: count?.total ?? 0 };
}

/** The whole schedule, as the schedule page draws it. */
export async function loadSchedule(bootcampId: string): Promise<Schedule | null> {
  const bootcamp = await scheduleBootcamp(bootcampId);
  if (!bootcamp) return null;
  const owner = bootcampOwner(bootcamp);
  const perTrack = SCHEDULE_TRACKS.map((track) => {
    const count = trackDays(track, bootcamp) ?? 0;
    return Promise.all(Array.from({ length: count }, (_, d) => loadDay(db, owner, track, d + 1)));
  });
  const [rooms, instructors, assessments, classes, ...days] = await Promise.all([
    bootcamp.facilityId ? facilityRoomsOf(bootcamp.facilityId) : Promise.resolve([]),
    instructorPool(bootcampId),
    breakoutAssessments(bootcampId),
    classLists(bootcamp.intDays !== null),
    ...perTrack,
  ]);
  return {
    bootcamp,
    rooms,
    instructors,
    assessments,
    days: Object.fromEntries(SCHEDULE_TRACKS.map((t, i) => [t, days[i]!])) as Record<ScheduleTrack, SessionRow[][]>,
    classes,
    outside: await outsideOf(owner, instructors),
  };
}

/** One session of a schedule, or null. */
export async function getOwnedSession(owner: Pick<ScheduleOwner, "kind" | "id">, sessionId: string): Promise<SessionRow | null> {
  const [row] = await db
    .select(SESSION_COLUMNS)
    .from(scheduleSessions)
    .where(and(eq(scheduleSessions.id, sessionId), ownedBy(owner as ScheduleOwner)));
  return row ?? null;
}

/** One session of a bootcamp, or null. */
export async function getSession(bootcampId: string, sessionId: string): Promise<SessionRow | null> {
  return getOwnedSession({ kind: "bootcamp", id: bootcampId }, sessionId);
}

/** Whether the session belongs to the schedule. */
export async function sessionOnSchedule(owner: Pick<ScheduleOwner, "kind" | "id">, sessionId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: scheduleSessions.id })
    .from(scheduleSessions)
    .where(and(eq(scheduleSessions.id, sessionId), ownedBy(owner as ScheduleOwner)));
  return Boolean(row);
}

/** Whether the session belongs to the bootcamp. */
export async function sessionOf(bootcampId: string, sessionId: string): Promise<boolean> {
  return sessionOnSchedule({ kind: "bootcamp", id: bootcampId }, sessionId);
}

// ─── Clashes ────────────────────────────────────────────────────────────────

/** What each person and room is doing on `day` from `start` for `minutes`, leaving out session `excludeId`. */
export async function availability(
  bootcamp: ScheduleBootcamp,
  slot: { day: number; start: number; minutes: number; excludeId?: string },
): Promise<{ people: Record<string, Clash[]>; rooms: Record<string, Clash[]> }> {
  return ownerAvailability(bootcampOwner(bootcamp), slot);
}

/** `availability` for any schedule; `slot.day` is the schedule's day, as `scheduleDayOf` gives it. */
export async function ownerAvailability(
  owner: ScheduleOwner,
  slot: { day: number; start: number; minutes: number; excludeId?: string },
): Promise<{ people: Record<string, Clash[]>; rooms: Record<string, Clash[]> }> {
  const placed = place([...(await loadDayAcrossTracks(db, owner, slot.day)), await outsideOn(owner, slot.day)]);
  const busy = busyDuring(placed, { day: slot.day, start: slot.start, end: slot.start + slot.minutes, excludeId: slot.excludeId });
  return { people: Object.fromEntries(busy.people), rooms: Object.fromEntries(busy.rooms) };
}

/** The clashes of one session as it stands, against the rest of its day. */
export async function clashesOf(bootcamp: ScheduleBootcamp, session: SessionRow): Promise<Clash[]> {
  return ownerClashesOf(bootcampOwner(bootcamp), session);
}

/** `clashesOf` for any schedule. */
export async function ownerClashesOf(owner: ScheduleOwner, session: SessionRow): Promise<Clash[]> {
  const day = scheduleDayOf(owner, session.track, session.day);
  const placed = place([...(await loadDayAcrossTracks(db, owner, day)), await outsideOn(owner, day)]);
  const self = placed.find((s) => s.id === session.id);
  if (!self) return [];
  const busy = busyDuring(placed, { day: self.day, start: self.start, end: self.end, excludeId: self.id });
  const mine = new Set([...(self.kind === "unstructured" ? [] : self.staff.map((p) => p.email))]);
  const rooms = new Set(self.kind === "main" ? [self.roomId] : self.kind === "breakout" ? self.staff.map((p) => p.roomId) : []);
  return [
    ...[...busy.people].filter(([email]) => mine.has(email)).flatMap(([, c]) => c),
    ...[...busy.rooms].filter(([room]) => rooms.has(room)).flatMap(([, c]) => c),
    ...audienceClashes(placed, self, { day: self.day, start: self.start, end: self.end, excludeId: self.id }),
  ];
}

// ─── Editing a session ──────────────────────────────────────────────────────

const staffSchema = z.object({
  email: z.string().max(EVALS_SLACK_CONTACT_LIMITS.email),
  leader: z.boolean().default(false),
  /** In a breakout, the room this instructor takes; ignored in any other kind. */
  roomId: z.string().uuid().nullable().optional(),
});

const sessionFields = {
  ...sessionLookSchema,
  emoji: sessionLookSchema.emoji.default(""),
  color: sessionLookSchema.color.default("slate"),
  description: sessionLookSchema.description.default(""),
  /** Left out, engineers on an SE track and both on a class. */
  audience: z.enum(SESSION_AUDIENCES).optional(),
  /** The session type it was started from, if any. */
  typeId: z.string().uuid().nullable().default(null),
  /** A main session's room. */
  roomId: z.string().uuid().nullable().default(null),
  /** A breakout's assessment, of its track's stage; ignored in any other kind. */
  assessmentId: z.string().uuid().nullable().default(null),
  /** A breakout with "No assessment" picked on purpose, in place of one; ignored in any other kind. */
  noAssessment: z.boolean().default(false),
  /** The leader and the other instructors: exactly one marked leader when there are any. */
  staff: z.array(staffSchema).max(SCHEDULE_LIMITS.staff).default([]),
};

export const sessionInputSchema = z.object({
  track: z.enum(SCHEDULE_TRACKS),
  day: z.number().int().min(1).max(BOOTCAMP_LIMITS.maxDays),
  /** Minutes after midnight; left out, straight after the day's last session. */
  start: z
    .number()
    .int()
    .min(SCHEDULE_LIMITS.dayStart)
    .max(SCHEDULE_LIMITS.latestEnd - SCHEDULE_LIMITS.slot)
    .optional(),
  /** Left out, the main line; 1 or 2 puts it beside the sessions it overlaps. */
  lane: z
    .number()
    .int()
    .min(0)
    .max(SCHEDULE_LIMITS.lanes - 1)
    .optional(),
  ...sessionFields,
});

/** An edit changes only the fields it names. Moving it to another time or day is the layout's job. */
export const sessionPatchSchema = z
  .object({
    kind: sessionLookSchema.kind,
    audience: z.enum(SESSION_AUDIENCES),
    name: sessionLookSchema.name,
    emoji: sessionLookSchema.emoji,
    color: sessionLookSchema.color,
    minutes: sessionLookSchema.minutes,
    description: sessionLookSchema.description,
    typeId: z.string().uuid().nullable(),
    roomId: z.string().uuid().nullable(),
    assessmentId: z.string().uuid().nullable(),
    noAssessment: z.boolean(),
    staff: z.array(staffSchema).max(SCHEDULE_LIMITS.staff),
  })
  .partial();

export type SessionError =
  | "invalid"
  | "not_found"
  | "no_day"
  | "day_full"
  | "past_midnight"
  | "no_room"
  | "no_leader"
  | "not_instructor"
  | "unknown_room"
  | "shared_room"
  | "unknown_type"
  | "unknown_assessment"
  | "clash";

export const SESSION_STATUS_FOR: Record<SessionError, number> = {
  invalid: 400,
  not_found: 404,
  no_day: 400,
  day_full: 409,
  past_midnight: 409,
  no_room: 409,
  no_leader: 400,
  not_instructor: 400,
  unknown_room: 400,
  shared_room: 400,
  unknown_type: 400,
  unknown_assessment: 400,
  clash: 409,
};

export type SessionFailure = {
  ok: false;
  error: SessionError;
  /** For `not_instructor`: who is not one. */
  email?: string;
  /** For `clash`: what the new people or rooms are doing then. */
  clashes?: Clash[];
};

type Staffing = { kind: SessionKind; roomId: string | null; staff: StaffRow[] };

/**
 * The people and rooms a session of `kind` keeps from what was asked: an
 * unstructured one keeps none, a main one has no rooms on its staff, and a
 * breakout has no room of its own. Names come from the pool, or from the
 * session as it was for someone kept who has since left it.
 */
function staffing(
  kind: SessionKind,
  roomId: string | null,
  staff: z.infer<typeof staffSchema>[],
  names: Map<string, string>,
): Staffing | SessionFailure {
  if (kind === "unstructured") return { kind, roomId: null, staff: [] };
  const seen = new Set<string>();
  const out: StaffRow[] = [];
  for (const s of staff) {
    const email = normalEmail(s.email);
    if (!email) return { ok: false, error: "invalid" };
    if (seen.has(email)) continue;
    seen.add(email);
    out.push({ email, fullName: names.get(email) ?? email, leader: s.leader, roomId: kind === "breakout" ? (s.roomId ?? null) : null });
  }
  if (out.length > 0 && out.filter((s) => s.leader).length !== 1) return { ok: false, error: "no_leader" };
  if (kind === "breakout") {
    const rooms = out.flatMap((s) => (s.roomId ? [s.roomId] : []));
    if (new Set(rooms).size !== rooms.length) return { ok: false, error: "shared_room" };
  }
  out.sort((a, b) => Number(b.leader) - Number(a.leader));
  return { kind, roomId: kind === "main" ? roomId : null, staff: out };
}

const roomIdsOf = (s: Staffing) =>
  s.kind === "main" ? (s.roomId ? [s.roomId] : []) : s.staff.flatMap((p) => (p.roomId ? [p.roomId] : []));

/** Whether every room is one of the bootcamp's facility's. */
async function roomsKnown(owner: ScheduleOwner, ids: string[]): Promise<boolean> {
  if (ids.length === 0) return true;
  if (!owner.facilityId) return false;
  const found = await db
    .select({ id: facilityRooms.id })
    .from(facilityRooms)
    .where(and(eq(facilityRooms.facilityId, owner.facilityId), inArray(facilityRooms.id, [...new Set(ids)])));
  return found.length === new Set(ids).size;
}

/** Whether the assessment exists and scores the candidates `track` is taught to. */
async function assessmentFits(track: ScheduleTrack, id: string): Promise<boolean> {
  const [row] = await db.select({ stage: evalsAssessments.stage }).from(evalsAssessments).where(eq(evalsAssessments.id, id));
  return row?.stage === stageOf(track);
}

/** What a foreign key refused: something named here that was removed in between. */
/** A session's type is a bootcamp session type or an Events Settings one, by whose schedule it is on. */
const typeColumn = (owner: Pick<ScheduleOwner, "kind">, id: string | null) =>
  owner.kind === "bootcamp" ? { typeId: id, eventTypeId: null } : { typeId: null, eventTypeId: id };

const missing = (asked: { typeId?: string | null; assessmentId?: string | null }): SessionError =>
  asked.typeId ? "unknown_type" : asked.assessmentId ? "unknown_assessment" : "unknown_room";

/**
 * Drops the breakout groups a session can no longer keep: every one unless it
 * is a breakout, else those of anyone off its staff, and anyone on a track its
 * audience no longer takes in.
 */
async function pruneGroups(tx: Tx, sessionId: string, next: Staffing, audience: SessionAudience): Promise<void> {
  const kept = next.kind === "breakout" ? next.staff.map((s) => s.email) : [];
  // An event audience ("general") draws on no employee track, so leaves out no one.
  const taught = AUDIENCE_TRACKS[audience] ?? ["sales", "engineer"];
  const untaught = (["sales", "engineer"] as const).filter((t) => !taught.includes(t));
  const g = scheduleSessionGroups;
  await tx
    .delete(g)
    .where(
      and(
        eq(g.sessionId, sessionId),
        kept.length > 0
          ? or(
              notInArray(g.instructorEmail, kept),
              untaught.length > 0
                ? inArray(g.email, tx.select({ email: employees.email }).from(employees).where(inArray(employees.track, untaught)))
                : undefined,
            )
          : undefined,
      ),
    );
}

async function writeStaff(tx: Tx, sessionId: string, staff: StaffRow[]): Promise<void> {
  await tx.delete(scheduleSessionStaff).where(eq(scheduleSessionStaff.sessionId, sessionId));
  if (staff.length === 0) return;
  await tx
    .insert(scheduleSessionStaff)
    .values(staff.map(({ email, leader, roomId }, position) => ({ sessionId, email, leader, roomId, position })));
}

/**
 * Adds a session to a track-day at `start`, or straight after its last
 * session, in `lane`, or the main line. Started inside another in that lane,
 * it goes before or after that one as `dropAt` does. It must fit in the time
 * free there: a new session never pushes another later.
 */
export async function createSession(
  actorId: string,
  bootcampId: string,
  input: Omit<z.infer<typeof sessionInputSchema>, "noAssessment"> & { noAssessment?: boolean },
): Promise<{ ok: true; session: SessionRow } | SessionFailure> {
  const bootcamp = await scheduleBootcamp(bootcampId);
  if (!bootcamp) return { ok: false, error: "not_found" };
  return createOwnedSession(actorId, bootcampOwner(bootcamp), await instructorPool(bootcampId), input);
}

/** A session's fields as `createOwnedSession` takes them, its track a key of the schedule's. */
export type OwnedSessionInput = Omit<z.infer<typeof sessionInputSchema>, "track" | "audience" | "noAssessment"> & {
  track: string;
  audience?: string;
  noAssessment?: boolean;
};

/** `createSession` for any schedule, with who may run a session there. */
export async function createOwnedSession(
  actorId: string,
  owner: ScheduleOwner,
  pool: Instructor[],
  input: OwnedSessionInput,
): Promise<{ ok: true; session: SessionRow } | SessionFailure> {
  if (input.day > daysOn(owner, input.track)) return { ok: false, error: "no_day" };

  const names = new Map(pool.map((p) => [p.email, p.fullName]));
  const next = staffing(input.kind, input.roomId, input.staff, names);
  if ("ok" in next) return next;
  const outsider = next.staff.find((s) => !names.has(s.email));
  if (outsider) return { ok: false, error: "not_instructor", email: outsider.email };
  if (!(await roomsKnown(owner, roomIdsOf(next)))) return { ok: false, error: "unknown_room" };
  const { assessmentId, noAssessment } = assessmentOf(owner, next.kind, input.assessmentId, input.noAssessment ?? false);
  if (assessmentId && !(await assessmentFits(input.track as ScheduleTrack, assessmentId)))
    return { ok: false, error: "unknown_assessment" };

  const day = await loadDay(db, owner, input.track, input.day);
  if (day.length >= SCHEDULE_LIMITS.sessionsPerDay) return { ok: false, error: "day_full" };
  const NEW = "new";
  const timed = day.map(({ id, start, minutes, lane }) => ({ id, start, minutes, lane }));
  const laid = dropAt(timed, { id: NEW, start: 0, minutes: input.minutes, lane: 0 }, input.start ?? nextStart(day), input.lane ?? 0);
  if (!fitsDay(laid)) return { ok: false, error: "past_midnight" };
  if (pushed(laid, timed)) return { ok: false, error: "no_room" };
  const { start, lane } = laid.find((s) => s.id === NEW)!;

  const where = owner.kind === "bootcamp" ? { bootcampId: owner.id } : { eventId: owner.id, eventTrackId: input.track };
  const audience = (input.audience ??
    (owner.kind === "bootcamp" ? defaultAudience(input.track as ScheduleTrack) : "both")) as SessionAudience;

  let id: string;
  try {
    id = await db.transaction(async (tx) => {
      await writeStarts(
        tx,
        owner,
        laid.filter((s) => s.id !== NEW),
        day,
      );
      const [made] = await tx
        .insert(scheduleSessions)
        .values({
          ...where,
          track: input.track as ScheduleTrack,
          day: input.day,
          start,
          minutes: input.minutes,
          lane,
          kind: next.kind,
          audience,
          ...typeColumn(owner, input.typeId),
          name: input.name,
          description: input.description,
          emoji: input.emoji,
          color: input.color,
          roomId: next.roomId,
          assessmentId,
          noAssessment,
          createdBy: actorId,
        })
        .returning({ id: scheduleSessions.id });
      await writeStaff(tx, made!.id, next.staff);
      return made!.id;
    });
  } catch (err) {
    if (isForeignKeyViolation(err)) return { ok: false, error: missing({ typeId: input.typeId, assessmentId }) };
    throw err;
  }
  noteAudit({ target: id, targetLabel: owner.label(input) });
  return { ok: true, session: (await getOwnedSession(owner, id))! };
}

/**
 * What a session is scored on: a bootcamp breakout's assessment, or "No
 * assessment" picked in its place; an event's breakouts always have "No
 * assessment", since eVals scores a bootcamp class; any other kind neither.
 */
function assessmentOf(
  owner: Pick<ScheduleOwner, "kind">,
  kind: SessionKind,
  assessmentId: string | null,
  noAssessment: boolean,
): { assessmentId: string | null; noAssessment: boolean } {
  if (kind !== "breakout") return { assessmentId: null, noAssessment: false };
  if (owner.kind === "event") return { assessmentId: null, noAssessment: true };
  return assessmentId ? { assessmentId, noAssessment: false } : { assessmentId: null, noAssessment };
}

/** Whether laying out the day moved any session of `before` to a later start. */
function pushed(laid: readonly { id: string; start: number }[], before: readonly { id: string; start: number }[]): boolean {
  const was = new Map(before.map((s) => [s.id, s.start]));
  return laid.some((s) => s.start > (was.get(s.id) ?? s.start));
}

/** Saves the start and lane of each session in `laid` whose start or lane differs from `before`. */
async function writeStarts(
  tx: Tx,
  owner: ScheduleOwner,
  laid: readonly { id: string; start: number; lane?: number }[],
  before: readonly SessionRow[],
): Promise<void> {
  const was = new Map(before.map((s) => [s.id, s]));
  const moved = laid.filter((s) => was.get(s.id)?.start !== s.start || was.get(s.id)?.lane !== (s.lane ?? 0));
  if (moved.length === 0) return;
  const rows = moved.map((s) => sql`(${s.id}::uuid, ${s.start}::int, ${s.lane ?? 0}::int)`);
  await tx.execute(sql`
    update ${scheduleSessions} s
    set start_minute = v.start_minute, lane = v.lane, updated_at = now()
    from (values ${sql.join(rows, sql`, `)}) as v(id, start_minute, lane)
    where s.id = v.id and ${ownerColumn(owner)} = ${owner.id}
  `);
}

export async function updateSession(
  bootcampId: string,
  sessionId: string,
  patch: z.infer<typeof sessionPatchSchema>,
): Promise<{ ok: true; session: SessionRow } | SessionFailure> {
  const bootcamp = await scheduleBootcamp(bootcampId);
  if (!bootcamp) return { ok: false, error: "not_found" };
  return updateOwnedSession(bootcampOwner(bootcamp), await instructorPool(bootcampId), sessionId, patch);
}

/** A change as `updateOwnedSession` takes it. */
export type OwnedSessionPatch = Omit<z.infer<typeof sessionPatchSchema>, "audience"> & { audience?: string };

/** `updateSession` for any schedule, with who may run a session there. */
export async function updateOwnedSession(
  owner: ScheduleOwner,
  pool: Instructor[],
  sessionId: string,
  patch: OwnedSessionPatch,
): Promise<{ ok: true; session: SessionRow } | SessionFailure> {
  const before = await getOwnedSession(owner, sessionId);
  if (!before) return { ok: false, error: "not_found" };
  noteAudit({ target: sessionId, targetLabel: owner.label({ ...before, name: patch.name ?? before.name }) });

  const names = new Map([...before.staff.map((s) => [s.email, s.fullName] as const), ...pool.map((p) => [p.email, p.fullName] as const)]);
  const kind = patch.kind ?? before.kind;
  const next = staffing(kind, patch.roomId !== undefined ? patch.roomId : before.roomId, patch.staff ?? before.staff, names);
  if ("ok" in next) return next;
  // Someone already on it stays even if no longer an instructor; anyone added must be one.
  const kept = new Set(before.staff.map((s) => s.email));
  const poolEmails = new Set(pool.map((p) => p.email));
  const outsider = next.staff.find((s) => !kept.has(s.email) && !poolEmails.has(s.email));
  if (outsider) return { ok: false, error: "not_instructor", email: outsider.email };
  const oldRooms = new Set(roomIdsOf(before));
  if (
    !(await roomsKnown(
      owner,
      roomIdsOf(next).filter((r) => !oldRooms.has(r)),
    ))
  )
    return { ok: false, error: "unknown_room" };
  // Picking an assessment unpicks "No assessment", and picking "No assessment" drops the assessment.
  const asked =
    patch.assessmentId !== undefined
      ? { id: patch.assessmentId, none: patch.assessmentId ? false : (patch.noAssessment ?? before.noAssessment) }
      : patch.noAssessment !== undefined
        ? { id: patch.noAssessment ? null : before.assessmentId, none: patch.noAssessment }
        : { id: before.assessmentId, none: before.noAssessment };
  const { assessmentId, noAssessment } = assessmentOf(owner, next.kind, asked.id, asked.none);
  if (assessmentId && assessmentId !== before.assessmentId && !(await assessmentFits(before.track, assessmentId))) {
    return { ok: false, error: "unknown_assessment" };
  }

  // It may be made only as long as the time free before the next session in its lane.
  const minutes = patch.minutes ?? before.minutes;
  const day = await loadDay(db, owner, before.track, before.day);
  const laid = settle(
    day.map((s) => (s.id === sessionId ? { ...s, minutes } : s)),
    sessionId,
  );
  if (!fitsDay(laid)) return { ok: false, error: "past_midnight" };
  if (pushed(laid, day)) return { ok: false, error: "no_room" };

  // Kind, room and staff come from `next`, which settled them together.
  const { name, emoji, color, description, typeId } = patch;
  const audience = patch.audience as SessionAudience | undefined;
  const fields = {
    name,
    emoji,
    color,
    minutes: patch.minutes,
    description,
    ...(typeId === undefined ? {} : typeColumn(owner, typeId)),
    audience,
  };
  try {
    await db.transaction(async (tx) => {
      await writeStarts(tx, owner, laid, day);
      await tx
        .update(scheduleSessions)
        .set({ ...fields, kind: next.kind, roomId: next.roomId, assessmentId, noAssessment, updatedAt: new Date() })
        .where(eq(scheduleSessions.id, sessionId));
      const sameStaff = JSON.stringify(next.staff) === JSON.stringify(before.staff);
      if (!sameStaff) await writeStaff(tx, sessionId, next.staff);
      const audienceNow = audience ?? before.audience;
      if (!sameStaff || next.kind !== before.kind || audienceNow !== before.audience) await pruneGroups(tx, sessionId, next, audienceNow);
    });
  } catch (err) {
    if (isForeignKeyViolation(err)) return { ok: false, error: missing({ typeId: patch.typeId, assessmentId }) };
    throw err;
  }
  return { ok: true, session: (await getOwnedSession(owner, sessionId))! };
}

/** Removes a session; its time is unscheduled, and nothing else moves. */
export async function deleteSession(bootcampId: string, sessionId: string): Promise<{ ok: true } | { ok: false; error: "not_found" }> {
  const bootcamp = await scheduleBootcamp(bootcampId);
  if (!bootcamp) return { ok: false, error: "not_found" };
  return deleteOwnedSession(bootcampOwner(bootcamp), sessionId);
}

/** `deleteSession` for any schedule. */
export async function deleteOwnedSession(
  owner: ScheduleOwner,
  sessionId: string,
): Promise<{ ok: true } | { ok: false; error: "not_found" }> {
  const [deleted] = await db
    .delete(scheduleSessions)
    .where(and(eq(scheduleSessions.id, sessionId), ownedBy(owner)))
    .returning({ name: scheduleSessions.name, track: scheduleSessions.track, day: scheduleSessions.day });
  if (!deleted) return { ok: false, error: "not_found" };
  noteAudit({ target: sessionId, targetLabel: owner.label(deleted) });
  return { ok: true };
}

// ─── Rearranging ────────────────────────────────────────────────────────────

const layoutSessionSchema = z.object({
  id: z.string().uuid(),
  start: z.number().int().min(0).max(SCHEDULE_LIMITS.latestEnd),
  minutes: sessionLookSchema.minutes,
  /** Left out, the main line. */
  lane: z
    .number()
    .int()
    .min(0)
    .max(SCHEDULE_LIMITS.lanes - 1)
    .default(0),
});

/** A layout's shape for a schedule whose tracks are named by `track`. */
export function layoutSchemaFor<T extends z.ZodType<string>>(track: T, maxTracks: number) {
  return z.object({
    /** Each track-day that changed, with every session it now holds and when each starts. */
    days: z
      .array(
        z.object({
          track,
          day: z.number().int().min(1).max(BOOTCAMP_LIMITS.maxDays),
          sessions: z.array(layoutSessionSchema).max(SCHEDULE_LIMITS.sessionsPerDay),
        }),
      )
      .min(1)
      .max(maxTracks * BOOTCAMP_LIMITS.maxDays),
  });
}

export const layoutSchema = layoutSchemaFor(z.enum(SCHEDULE_TRACKS), SCHEDULE_TRACKS.length);

/** A layout as `saveOwnedLayout` takes it. */
export type OwnedLayout = { days: { track: string; day: number; sessions: z.infer<typeof layoutSessionSchema>[] }[] };

export type LayoutError = "invalid" | "not_found" | "no_day" | "overlap" | "stale";

export const LAYOUT_STATUS_FOR: Record<LayoutError, number> = { invalid: 400, not_found: 404, no_day: 400, overlap: 400, stale: 409 };

/**
 * Saves the start, length and lane of every session on the track-days named.
 * A session moved between days is listed in its new day, and the day it left
 * must be listed too. Refused as `overlap` if a lane's sessions would run
 * into one another, start off the quarter hour or before `dayStart`, or end
 * after midnight, and as `stale` unless the sessions named are exactly the
 * ones those days hold now, so two people rearranging at once cannot lose or
 * duplicate one.
 */
export async function saveLayout(
  bootcampId: string,
  input: z.infer<typeof layoutSchema>,
): Promise<{ ok: true } | { ok: false; error: LayoutError }> {
  const bootcamp = await scheduleBootcamp(bootcampId);
  if (!bootcamp) return { ok: false, error: "not_found" };
  return saveOwnedLayout(bootcampOwner(bootcamp), input);
}

/** `saveLayout` for any schedule. */
export async function saveOwnedLayout(owner: ScheduleOwner, input: OwnedLayout): Promise<{ ok: true } | { ok: false; error: LayoutError }> {
  noteAudit({ target: owner.id, targetLabel: owner.scheduleLabel });

  const keys = input.days.map((d) => `${d.track}:${d.day}`);
  if (new Set(keys).size !== keys.length) return { ok: false, error: "invalid" };
  if (input.days.some((d) => d.day > daysOn(owner, d.track))) return { ok: false, error: "no_day" };
  const ids = input.days.flatMap((d) => d.sessions.map((s) => s.id));
  if (new Set(ids).size !== ids.length) return { ok: false, error: "invalid" };
  if (input.days.some((d) => !fitsDay(d.sessions))) return { ok: false, error: "overlap" };

  try {
    await db.transaction(async (tx) => {
      // Locks the days' sessions, so a second save waits for this one and then finds it stale.
      const now = await Promise.all(
        input.days.map((d) =>
          tx
            .select({ id: scheduleSessions.id })
            .from(scheduleSessions)
            .where(and(ownedBy(owner), eq(scheduleSessions.track, d.track as ScheduleTrack), eq(scheduleSessions.day, d.day)))
            .limit(SCHEDULE_LIMITS.sessionsPerDay + 1)
            .for("update"),
        ),
      );
      const held = new Set(now.flat().map((r) => r.id));
      if (held.size !== ids.length || ids.some((id) => !held.has(id))) throw new Stale();
      if (ids.length === 0) return;
      const rows = input.days.flatMap((d) =>
        d.sessions.map((s) => sql`(${s.id}::uuid, ${d.track}, ${d.day}::int, ${s.start}::int, ${s.minutes}::int, ${s.lane}::int)`),
      );
      // An event session names its track twice, as `track` and `event_track_id`; a move keeps them equal.
      const eventTrack = owner.kind === "event" ? sql`, event_track_id = v.track::uuid` : sql``;
      await tx.execute(sql`
        update ${scheduleSessions} s
        set track = v.track, day = v.day, start_minute = v.start_minute, minutes = v.minutes, lane = v.lane, updated_at = now()${eventTrack}
        from (values ${sql.join(rows, sql`, `)}) as v(id, track, day, start_minute, minutes, lane)
        where s.id = v.id and ${ownerColumn(owner)} = ${owner.id}
      `);
    });
  } catch (err) {
    if (err instanceof Stale) return { ok: false, error: "stale" };
    throw err;
  }
  return { ok: true };
}

class Stale extends Error {}

// ─── Filling a schedule from another ────────────────────────────────────────

/** A session to write, with its people. */
type NewSession = {
  track: ScheduleTrack;
  day: number;
  start: number;
  minutes: number;
  lane: number;
  kind: SessionKind;
  audience: SessionAudience;
  typeId: string | null;
  name: string;
  description: string;
  emoji: string;
  color: SessionColor;
  roomId: string | null;
  assessmentId: string | null;
  noAssessment: boolean;
  staff: StaffRow[];
};

export type FillError = "not_found" | "has_sessions" | "same_bootcamp" | "nothing_picked";

export const FILL_STATUS_FOR: Record<FillError, number> = {
  not_found: 404,
  has_sessions: 409,
  same_bootcamp: 400,
  nothing_picked: 400,
};

/** A checklist item to copy, to do again, with whom its name tags. */
type NewChecklistItem = {
  track: ScheduleTrack;
  day: number;
  period: ChecklistPeriod;
  name: string;
  alarm: number | null;
  ownerEmail: string | null;
  ownerName: string;
  mentions: { email: string; fullName: string }[];
};

export type FillSummary = { sessions: number; checklistItems: number; notes: string[] };

async function hasSessions(owner: Pick<ScheduleOwner, "kind" | "id">): Promise<boolean> {
  const [row] = await db
    .select({ id: scheduleSessions.id })
    .from(scheduleSessions)
    .where(ownedBy(owner as ScheduleOwner))
    .limit(1);
  return Boolean(row);
}

const INSERT_BATCH = 100;

/** The checklist items of schedule `owner`, as a condition. */
const checklistOf = (owner: Pick<ScheduleOwner, "kind" | "id">) =>
  owner.kind === "bootcamp" ? eq(scheduleChecklistItems.bootcampId, owner.id) : eq(scheduleChecklistItems.eventId, owner.id);

/** What is written to say whose a row is: a bootcamp's, or an event's on its track. */
const ownerValues = (owner: Pick<ScheduleOwner, "kind" | "id">, track: string) =>
  owner.kind === "bootcamp" ? { bootcampId: owner.id } : { eventId: owner.id, eventTrackId: track };

/** One track-day of the source's checklist, each half in its order on the board, with whom each item tags. */
async function loadChecklistDay(owner: Pick<ScheduleOwner, "kind" | "id">, track: string, day: number): Promise<NewChecklistItem[]> {
  const c = scheduleChecklistItems;
  return db
    .select({
      track: c.track,
      day: c.day,
      period: c.period,
      name: c.name,
      alarm: c.alarm,
      ownerEmail: c.ownerEmail,
      ownerName: c.ownerName,
      mentions: sql<{ email: string; fullName: string }[]>`coalesce((
        select json_agg(json_build_object('email', m.email, 'fullName', m.full_name))
        from ${mentions} m where m.checklist_item_id = ${c}.id
      ), '[]'::json)`,
    })
    .from(c)
    .where(and(checklistOf(owner), eq(c.track, track as ScheduleTrack), eq(c.day, day)))
    .orderBy(c.period, c.position, c.createdAt, c.id)
    .limit(CHECKLIST_LIMITS.itemsPerDay);
}

/**
 * Replaces every session of the schedule with `sessions`, and adds `items` to
 * its checklists, all to do, each in the same half of its day and in the
 * source's order, after any already there. Its own items stay: one whose
 * half-day already has an item of the same name is not added again, nor one
 * past a day's limit.
 */
async function writeSchedule(
  actorId: string,
  owner: Pick<ScheduleOwner, "kind" | "id">,
  /** Null keeps the sessions it has. */
  sessions: NewSession[] | null,
  items: NewChecklistItem[],
): Promise<{ added: number; had: number; full: number }> {
  const tagger = items.length > 0 ? await taggerOf(actorId) : null;
  return db.transaction(async (tx) => {
    if (sessions) await tx.delete(scheduleSessions).where(ownedBy(owner as ScheduleOwner));
    for (let i = 0; i < (sessions?.length ?? 0); i += INSERT_BATCH) {
      const batch = sessions!.slice(i, i + INSERT_BATCH);
      const made = await tx
        .insert(scheduleSessions)
        .values(
          batch.map(({ typeId, ...s }) => ({
            ...s,
            staff: undefined,
            ...typeColumn(owner, typeId),
            ...ownerValues(owner, s.track),
            createdBy: actorId,
          })),
        )
        .returning({ id: scheduleSessions.id });
      const staff = batch.flatMap((s, j) =>
        s.staff.map(({ email, leader, roomId }, position) => ({ sessionId: made[j]!.id, email, leader, roomId, position })),
      );
      if (staff.length > 0) await tx.insert(scheduleSessionStaff).values(staff);
    }

    const tally = { added: 0, had: 0, full: 0 };
    if (!tagger) return tally;
    // Held until commit, as adding one item holds it, so no add at once takes a day past its limit.
    if (owner.kind === "bootcamp") await tx.select({ id: bootcamps.id }).from(bootcamps).where(eq(bootcamps.id, owner.id)).for("update");
    else await tx.select({ id: events.id }).from(events).where(eq(events.id, owner.id)).for("update");
    const byDay = new Map<string, NewChecklistItem[]>();
    for (const i of items) {
      const key = `${i.track}:${i.day}`;
      byDay.set(key, [...(byDay.get(key) ?? []), i]);
    }
    // Each a millisecond apart, by the database's clock, so the copies keep the source's order rather than share the transaction's time.
    let at = 0;
    for (const dayItems of byDay.values()) {
      const { track, day } = dayItems[0]!;
      const c = scheduleChecklistItems;
      const existing = await tx
        .select({ name: sql<string>`${c.period} || ':' || lower(${c.name})`, period: c.period, position: c.position })
        .from(c)
        .where(and(checklistOf(owner), eq(c.track, track), eq(c.day, day)))
        .limit(CHECKLIST_LIMITS.itemsPerDay);
      const names = new Set(existing.map((e) => e.name));
      const fresh = dayItems.filter((i) => !names.has(`${i.period}:${i.name.toLowerCase()}`));
      const room = Math.max(0, CHECKLIST_LIMITS.itemsPerDay - existing.length);
      const adding = fresh.slice(0, room);
      tally.had += dayItems.length - fresh.length;
      tally.full += fresh.length - adding.length;
      if (adding.length === 0) continue;
      // Each half carries on after its last item.
      const next = new Map<string, number>();
      for (const e of existing) next.set(e.period, Math.max(next.get(e.period) ?? 0, e.position + 1));
      const placeOf = (period: string) => {
        const place = next.get(period) ?? 0;
        next.set(period, place + 1);
        return place;
      };

      const made = await tx
        .insert(c)
        .values(
          adding.map((i, j) => ({
            ...ownerValues(owner, track),
            track,
            day,
            period: i.period,
            position: placeOf(i.period),
            name: i.name,
            alarm: i.alarm,
            ownerEmail: i.ownerEmail,
            ownerName: i.ownerName,
            createdBy: actorId,
            createdByName: tagger.taggedByName,
            createdByEmail: tagger.taggedByEmail,
            createdAt: sql`now() + ${at + j} * interval '1 millisecond'`,
          })),
        )
        .returning({ id: c.id, createdAt: c.createdAt });
      at += adding.length;
      const scheduleOf = owner.kind === "bootcamp" ? { bootcampId: owner.id } : { eventId: owner.id };
      const tags = adding.flatMap((i, j) =>
        i.mentions.map((m) => ({ checklistItemId: made[j]!.id, ...scheduleOf, ...m, ...tagger, createdAt: made[j]!.createdAt })),
      );
      if (tags.length > 0) await tx.insert(mentions).values(tags);
      tally.added += adding.length;
    }
    return tally;
  });
}

/** "Ana Ruiz, Ben Ode and 2 more". */
function someNames(names: string[]): string {
  const shown = names.slice(0, 5).join(", ");
  return names.length > 5 ? `${shown} and ${names.length - 5} more` : shown;
}

/** Who may run a session on a schedule of this kind, for the notes. */
const POOL_NOUN = {
  bootcamp: "a Training administrator or on this bootcamp's Additional Staff",
  event: "an Events Administrator or on this event's Additional Staff",
} as const;

/** A note naming who was kept on sessions though not an instructor of this schedule. */
function outsiderNote(sessions: NewSession[], pool: Instructor[], kind: ScheduleOwner["kind"]): string | null {
  const inPool = new Set(pool.map((p) => p.email));
  const outside = new Map<string, string>();
  for (const s of sessions) for (const p of s.staff) if (!inPool.has(p.email)) outside.set(p.email, p.fullName);
  if (outside.size === 0) return null;
  return `Kept ${outside.size} ${outside.size === 1 ? "person who is" : "people who are"} not ${POOL_NOUN[kind]}: ${someNames([...outside.values()])}.`;
}

/** One side of a copy: the schedule, who may run its sessions, and what its tracks are called. */
export type CopySide = { owner: ScheduleOwner; pool: () => Promise<Instructor[]>; trackLabel: (track: string) => string };

/**
 * Which of the source's tracks fills each of the target's: on a bootcamp the
 * same one of the four; on an event the one of the same name, or else the one
 * in the same place, if no other track has taken it.
 */
function trackPairs(target: CopySide, source: CopySide): { to: string; from: string }[] {
  if (target.owner.kind === "bootcamp") return SCHEDULE_TRACKS.map((t) => ({ to: t, from: t }));
  const named = (side: CopySide, key: string) => side.trackLabel(key).trim().toLowerCase();
  const taken = new Set<string>();
  const pairs: { to: string; from: string | null }[] = target.owner.tracks.map((t) => {
    const match = source.owner.tracks.find((s) => named(source, s.key) === named(target, t.key));
    if (match) taken.add(match.key);
    return { to: t.key, from: match?.key ?? null };
  });
  return pairs.flatMap((p, i) => {
    if (p.from) return [{ to: p.to, from: p.from }];
    const placed = source.owner.tracks[i];
    if (!placed || taken.has(placed.key)) return [];
    taken.add(placed.key);
    return [{ to: p.to, from: placed.key }];
  });
}

/**
 * Makes schedule `target`'s sessions a copy of `source`'s, which is of the
 * same kind: every session and who runs it, without comments, each track
 * filled from its pair (`trackPairs`). Rooms come too when both are at the
 * same facility. Days the target does not run are left out and said so.
 * Refused as `has_sessions` if it has a schedule already, unless `replace`.
 *
 * The checklists of the days it keeps, and a bootcamp's Prep Day, are added
 * to its own, every item to do. An owner or a tag who may not run a session
 * on the target is left off, and said so.
 *
 * `parts` picks what comes across (`CopyParts`); refused as `nothing_picked` with neither sessions nor checklists.
 */
export async function copyOwnedSchedule(
  actorId: string,
  target: CopySide,
  source: CopySide,
  replace: boolean,
  parts: CopyParts = COPY_ALL,
): Promise<{ ok: true; summary: FillSummary } | { ok: false; error: FillError }> {
  const kind = target.owner.kind;
  if (!parts.sessions && !parts.checklists) return { ok: false, error: "nothing_picked" };
  const noun = kind === "bootcamp" ? "bootcamp" : "event";
  if (source.owner.id === target.owner.id) return { ok: false, error: "same_bootcamp" };
  if (source.owner.kind !== kind) return { ok: false, error: "not_found" };
  noteAudit({ target: target.owner.id, targetLabel: `${target.owner.scheduleLabel}, from ${source.owner.scheduleLabel}` });
  if (parts.sessions && !replace && (await hasSessions(target.owner))) return { ok: false, error: "has_sessions" };

  const sameFacility = Boolean(target.owner.facilityId) && target.owner.facilityId === source.owner.facilityId;
  const keepRooms = parts.rooms && sameFacility;
  const notes: string[] = [];
  const sessions: NewSession[] = [];
  const checklistDays: { from: string; to: string; day: number }[] =
    kind === "bootcamp" ? [{ from: CHECKLIST_PREP_DAY.track, to: CHECKLIST_PREP_DAY.track, day: CHECKLIST_PREP_DAY.day }] : [];
  let hadRooms = false;
  const pairs = trackPairs(target, source);
  for (const { to: toTrack, from: fromTrack } of pairs) {
    const from = daysOn(source.owner, fromTrack);
    const to = daysOn(target.owner, toTrack);
    for (let d = 1; d <= Math.min(from, to); d++) checklistDays.push({ from: fromTrack, to: toTrack, day: d });
    const days = parts.sessions
      ? await Promise.all(Array.from({ length: Math.min(from, to) }, (_, d) => loadDay(db, source.owner, fromTrack, d + 1)))
      : [];
    for (const day of days) {
      for (const s of day) {
        if (s.roomId || s.staff.some((p) => p.roomId)) hadRooms = true;
        sessions.push({
          track: toTrack as ScheduleTrack,
          day: s.day,
          start: s.start,
          minutes: s.minutes,
          lane: s.lane,
          kind: s.kind,
          audience: s.audience,
          typeId: s.typeId,
          name: s.name,
          description: s.description,
          emoji: s.emoji,
          color: s.color,
          roomId: keepRooms ? s.roomId : null,
          assessmentId: kind === "bootcamp" && parts.assessments ? s.assessmentId : null,
          // An event's breakout is always without one, so its mark comes whatever is picked.
          noAssessment: kind === "event" || parts.assessments ? s.noAssessment : false,
          staff: parts.staff ? s.staff.map((p) => ({ ...p, roomId: keepRooms ? p.roomId : null })) : [],
        });
      }
    }
    if (from > to && parts.sessions) {
      const label = source.trackLabel(fromTrack);
      notes.push(
        to === 0
          ? `Left out ${from} day${from === 1 ? "" : "s"} of ${label}: this ${noun} does not hold it.`
          : `Left out ${label} days ${to + 1}–${from}: this ${noun} runs it ${to} day${to === 1 ? "" : "s"}.`,
      );
    }
  }
  const unpaired = source.owner.tracks.filter((t) => t.days > 0 && !pairs.some((p) => p.from === t.key));
  if (unpaired.length > 0 && parts.sessions) {
    notes.push(
      `Left out ${unpaired.map((t) => source.trackLabel(t.key)).join(", ")}: this ${noun} has no track to put ${unpaired.length === 1 ? "it" : "them"} on.`,
    );
  }
  if (hadRooms && parts.rooms && !sameFacility) notes.push(`Rooms were left off: the two ${noun}s are not at the same facility.`);
  const pool = await target.pool();
  const outsiders = outsiderNote(sessions, pool, kind);
  if (outsiders) notes.push(outsiders);

  const inPool = new Set(pool.map((p) => p.email));
  const leftOff = new Map<string, string>();
  const loaded = await Promise.all(
    (parts.checklists ? checklistDays : []).map(async (d) =>
      (await loadChecklistDay(source.owner, d.from, d.day)).map((i) => ({ ...i, track: d.to as ScheduleTrack })),
    ),
  );
  const items = loaded.flat().map((i) => {
    if (i.ownerEmail && !inPool.has(i.ownerEmail)) leftOff.set(i.ownerEmail, i.ownerName || i.ownerEmail);
    for (const m of i.mentions) if (!inPool.has(m.email)) leftOff.set(m.email, m.fullName || m.email);
    const owned = !i.ownerEmail || inPool.has(i.ownerEmail);
    return {
      ...i,
      ownerEmail: owned ? i.ownerEmail : null,
      ownerName: owned ? i.ownerName : "",
      mentions: i.mentions.filter((m) => inPool.has(m.email)),
    };
  });
  if (leftOff.size > 0) {
    notes.push(
      `Left ${leftOff.size} ${leftOff.size === 1 ? "person" : "people"} off checklist items, as owner or tag, who ${leftOff.size === 1 ? "is" : "are"} not ${POOL_NOUN[kind]}: ${someNames([...leftOff.values()])}.`,
    );
  }

  const copied = await writeSchedule(actorId, target.owner, parts.sessions ? sessions : null, items);
  if (copied.had > 0) {
    notes.push(`Left out ${copied.had} checklist item${copied.had === 1 ? "" : "s"} this ${noun} already has on the same half-day.`);
  }
  if (copied.full > 0) {
    notes.push(
      `Left out ${copied.full} checklist item${copied.full === 1 ? "" : "s"}: a day holds at most ${CHECKLIST_LIMITS.itemsPerDay}.`,
    );
  }
  return { ok: true, summary: { sessions: sessions.length, checklistItems: copied.added, notes } };
}

/** `copyOwnedSchedule` between two bootcamps. */
export async function copySchedule(
  actorId: string,
  bootcampId: string,
  sourceId: string,
  replace: boolean,
  parts: CopyParts = COPY_ALL,
): Promise<{ ok: true; summary: FillSummary } | { ok: false; error: FillError }> {
  if (sourceId === bootcampId) return { ok: false, error: "same_bootcamp" };
  const [target, source] = await Promise.all([scheduleBootcamp(bootcampId), scheduleBootcamp(sourceId)]);
  if (!target || !source) return { ok: false, error: "not_found" };
  const side = (b: ScheduleBootcamp): CopySide => ({
    owner: bootcampOwner(b),
    pool: () => instructorPool(b.id),
    trackLabel: (t) => TRACK_LABELS[t as ScheduleTrack] ?? "Track",
  });
  return copyOwnedSchedule(actorId, side(target), side(source), replace, parts);
}

/** An earlier schedule to copy from: a bootcamp, by its start, or an event, by its name too. */
export type CopySource = { id: string; startDate: string; sessions: number; name?: string };

/** The latest bootcamps with a schedule to start from, leaving out `bootcampId`; null for a bootcamp not yet made. */
export async function copySources(bootcampId: string | null): Promise<CopySource[]> {
  const count = sql<number>`(select count(*)::int from ${scheduleSessions} s where s.bootcamp_id = ${bootcamps}.id)`;
  return db
    .select({ id: bootcamps.id, startDate: bootcamps.startDate, sessions: count })
    .from(bootcamps)
    .where(and(bootcampId ? sql`${bootcamps}.id <> ${bootcampId}` : undefined, sql`${count} > 0`))
    .orderBy(sql`${bootcamps.startDate} desc`)
    .limit(20);
}
