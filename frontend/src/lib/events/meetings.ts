/**
 * An event's Meetings tab: its switch, off until someone at Edit turns it on,
 * a second switch for whether Google emails guests about the invites (off:
 * silent), and a title and description for each track's meetings.
 *
 * Sync now, Preview and the timed Google Meetings sync are `runEventMeetingsSync`:
 * for each full day of each track still to come it makes one timed Google
 * meeting, with no video call attached, on the GTM calendar and invites everyone on the
 * track who has not said they cannot attend. A track's first day starts at its
 * "first day start" and its last day ends at its "last day end"; every other
 * start is 7:00 AM and every other end 5:00 PM, in the event's time zone. A later run adds those since put on
 * the track, takes off those who since declined or left, follows a changed
 * title or description, and takes off the calendar a meeting whose day or
 * track has gone. It takes off an invite only those it put there.
 *
 * Like the cohort's Google Meetings sync it is a dry run until an administrator
 * puts that sync live (`getMeetingSyncLive`); Preview makes any run a dry run.
 */

import "server-only";

import { and, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  eventMeetingChanges,
  eventMeetingRuns,
  eventMeetings,
  eventTracks,
  events,
  users,
  type EventMeetingAction,
  type EventMeetingStatus,
} from "@/db/schema";
import { noteAudit } from "@/lib/audit-context";
import { connect, type MeetingSyncError } from "@/lib/evals/meeting-sync";
import { getMeetingSyncLive, SYNC_STALE_MS } from "@/lib/evals/google-meetings";
import { mergeAttendees, sameGuests, type CalendarEvent } from "@/lib/evals/meeting-plan";
import { easternDay } from "@/lib/events/rsvp-reminders";
import { meetingGuestsByTrack } from "@/lib/events/roster";
import {
  DEFAULT_MEETING_ZONE,
  GTM_CALENDAR_ID,
  MEETING_DESCRIPTION_MAX,
  MEETING_TIME_PATTERN,
  MEETING_TITLE_MAX,
  meetingTimesValid,
  meetingTiming,
  meetingTitleOf,
  timeLabel,
  trackMeetingSlots,
} from "@/lib/events/meetings-values";
import { GoogleError, type CalendarClient } from "@/lib/google-calendar";
import type { EventMeetingChangeSort, EventMeetingRunSort } from "@/lib/list-specs";
import { pageWindow, toPage, type ListQuery, type Page } from "@/lib/paging";
import { orderFor, searchAny } from "@/lib/paging-sql";
import { isTimeZone } from "@/lib/timezones";

const enc = encodeURIComponent;
const eventsPath = `/calendars/${enc(GTM_CALENDAR_ID)}/events`;

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

export type EventMeetingTrack = {
  id: string;
  name: string;
  /** As set; blank for the track's name. */
  title: string;
  description: string;
  firstDay: string;
  lastDay: string;
  /** `HH:MM`, 24-hour, in the event's time zone: when its first day's meeting starts. */
  firstDayStart: string;
  /** `HH:MM`: when its last day's meeting ends. */
  lastDayEnd: string;
};

export type EventMeetingsSettings = {
  enabled: boolean;
  /** Whether Google emails guests about invites and changes; off, silent. */
  sendUpdates: boolean;
  tracks: EventMeetingTrack[];
  /** Whether the Google Meetings sync is live; in dry run, Sync now only logs what it would do. */
  live: boolean;
  /** Whether one of the event's syncs is under way. */
  running: boolean;
};

/** An event's Meetings settings, or null when there is no such event. */
export async function eventMeetingsSettings(eventId: string): Promise<EventMeetingsSettings | null> {
  const [event] = await db
    .select({ enabled: events.meetingsEnabled, sendUpdates: events.meetingsSendUpdates, startDate: events.startDate })
    .from(events)
    .where(eq(events.id, eventId));
  if (!event) return null;
  const [tracks, live, running] = await Promise.all([
    db.select().from(eventTracks).where(eq(eventTracks.eventId, eventId)).orderBy(eventTracks.position).limit(100),
    getMeetingSyncLive(),
    eventMeetingsInProgress(eventId),
  ]);
  return {
    enabled: event.enabled,
    sendUpdates: event.sendUpdates,
    live,
    running,
    tracks: tracks.map((t) => {
      const days = trackMeetingSlots(event.startDate, { ...t, firstDayStart: t.meetingFirstDayStart, lastDayEnd: t.meetingLastDayEnd });
      return {
        id: t.id,
        name: t.name,
        title: t.meetingTitle,
        description: t.meetingDescription,
        firstDay: days[0]!.day,
        lastDay: days[days.length - 1]!.day,
        firstDayStart: t.meetingFirstDayStart,
        lastDayEnd: t.meetingLastDayEnd,
      };
    }),
  };
}

export const eventMeetingsPatchSchema = z
  .object({
    enabled: z.boolean().optional(),
    /** `true` to have Google email guests about the invites; `false` for silent. */
    sendUpdates: z.boolean().optional(),
    /**
     * Each named track's meeting title, description and the hours of its first and last day; a track left out is
     * unchanged, as is a field left out. Blank title is the track's name.
     */
    tracks: z
      .array(
        z
          .object({
            id: z.string().uuid(),
            title: z.string().trim().max(MEETING_TITLE_MAX).optional(),
            description: z.string().trim().max(MEETING_DESCRIPTION_MAX).optional(),
            firstDayStart: z.string().regex(MEETING_TIME_PATTERN).optional(),
            lastDayEnd: z.string().regex(MEETING_TIME_PATTERN).optional(),
          })
          .strict(),
      )
      .max(100)
      .optional(),
  })
  .strict()
  .refine((p) => p.enabled !== undefined || p.sendUpdates !== undefined || p.tracks !== undefined);

/** Saves an event's switches and its tracks' titles, descriptions and hours. */
export async function saveEventMeetingsSettings(
  eventId: string,
  patch: z.infer<typeof eventMeetingsPatchSchema>,
): Promise<"saved" | "not_found" | "unknown_track" | "invalid_times"> {
  const [current] = await db.select({ id: events.id }).from(events).where(eq(events.id, eventId));
  if (!current) return "not_found";
  if (patch.tracks && patch.tracks.length > 0) {
    const mine = await db
      .select({
        id: eventTracks.id,
        days: eventTracks.days,
        firstDayStart: eventTracks.meetingFirstDayStart,
        lastDayEnd: eventTracks.meetingLastDayEnd,
      })
      .from(eventTracks)
      .where(
        and(
          eq(eventTracks.eventId, eventId),
          inArray(
            eventTracks.id,
            patch.tracks.map((t) => t.id),
          ),
        ),
      );
    if (mine.length !== new Set(patch.tracks.map((t) => t.id)).size) return "unknown_track";
    for (const t of patch.tracks) {
      const track = mine.find((m) => m.id === t.id)!;
      if (
        !meetingTimesValid({
          days: track.days,
          firstDayStart: t.firstDayStart ?? track.firstDayStart,
          lastDayEnd: t.lastDayEnd ?? track.lastDayEnd,
        })
      ) {
        return "invalid_times";
      }
    }
  }
  await db.transaction(async (tx) => {
    if (patch.enabled !== undefined || patch.sendUpdates !== undefined) {
      await tx
        .update(events)
        .set({
          ...(patch.enabled !== undefined && { meetingsEnabled: patch.enabled }),
          ...(patch.sendUpdates !== undefined && { meetingsSendUpdates: patch.sendUpdates }),
          updatedAt: new Date(),
        })
        .where(eq(events.id, eventId));
    }
    for (const t of patch.tracks ?? []) {
      if (t.title === undefined && t.description === undefined && t.firstDayStart === undefined && t.lastDayEnd === undefined) continue;
      await tx
        .update(eventTracks)
        .set({
          ...(t.title !== undefined && { meetingTitle: t.title }),
          ...(t.description !== undefined && { meetingDescription: t.description }),
          ...(t.firstDayStart !== undefined && { meetingFirstDayStart: t.firstDayStart }),
          ...(t.lastDayEnd !== undefined && { meetingLastDayEnd: t.lastDayEnd }),
        })
        .where(and(eq(eventTracks.id, t.id), eq(eventTracks.eventId, eventId)));
    }
  });
  noteAudit({ target: eventId, detail: patch });
  return "saved";
}

/* ------------------------------------------------------------------ */
/* The run log                                                         */
/* ------------------------------------------------------------------ */

export type EventMeetingRunSummary = {
  id: string;
  eventId: string;
  trigger: "schedule" | "manual";
  triggeredBy: string | null;
  status: EventMeetingStatus;
  dryRun: boolean;
  startedAt: Date;
  finishedAt: Date | null;
  created: number;
  invited: number;
  removed: number;
  failures: number;
  error: string | null;
  notes: string[];
};

const runColumns = {
  id: eventMeetingRuns.id,
  eventId: eventMeetingRuns.eventId,
  trigger: eventMeetingRuns.trigger,
  triggeredByName: users.name,
  triggeredByEmail: users.email,
  status: eventMeetingRuns.status,
  dryRun: eventMeetingRuns.dryRun,
  startedAt: eventMeetingRuns.startedAt,
  finishedAt: eventMeetingRuns.finishedAt,
  created: eventMeetingRuns.created,
  invited: eventMeetingRuns.invited,
  removed: eventMeetingRuns.removed,
  failures: eventMeetingRuns.failures,
  error: eventMeetingRuns.error,
  notes: eventMeetingRuns.notes,
};

type RunRow = { triggeredByName: string | null; triggeredByEmail: string | null } & Omit<EventMeetingRunSummary, "triggeredBy">;

function summarize({ triggeredByName, triggeredByEmail, ...rest }: RunRow): EventMeetingRunSummary {
  const stale = rest.status === "running" && rest.startedAt.getTime() < Date.now() - SYNC_STALE_MS;
  return {
    ...rest,
    triggeredBy: triggeredByName ?? triggeredByEmail,
    ...(stale ? { status: "failed" as const, error: "Did not finish — the server stopped mid-sync." } : {}),
  };
}

const RUN_SORT = {
  startedAt: eventMeetingRuns.startedAt,
  triggeredBy: sql`lower(case when ${eventMeetingRuns.trigger} = 'schedule' then 'Schedule' else coalesce(nullif(${users.name}, ''), ${users.email}) end)`,
  status: eventMeetingRuns.status,
} as const;

/** One page of an event's runs, newest first unless asked otherwise. */
export async function listEventMeetingRuns(eventId: string, query: ListQuery<EventMeetingRunSort>): Promise<Page<EventMeetingRunSummary>> {
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select(runColumns)
    .from(eventMeetingRuns)
    .leftJoin(users, eq(users.id, eventMeetingRuns.triggeredBy))
    .where(
      and(
        eq(eventMeetingRuns.eventId, eventId),
        searchAny(query.q, [users.name, users.email, eventMeetingRuns.trigger, eventMeetingRuns.status, eventMeetingRuns.error]),
      ),
    )
    .orderBy(...orderFor(RUN_SORT[query.sort], query.dir, desc(eventMeetingRuns.startedAt), eventMeetingRuns.id))
    .limit(limit)
    .offset(offset);
  return toPage(rows.map(summarize), query.page);
}

/** One run, or null. */
export async function getEventMeetingRun(id: string): Promise<EventMeetingRunSummary | null> {
  const [row] = await db
    .select(runColumns)
    .from(eventMeetingRuns)
    .leftJoin(users, eq(users.id, eventMeetingRuns.triggeredBy))
    .where(eq(eventMeetingRuns.id, id));
  return row ? summarize(row) : null;
}

/** Whether one of the event's runs is under way: one marked running that has not gone stale. */
export async function eventMeetingsInProgress(eventId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: eventMeetingRuns.id })
    .from(eventMeetingRuns)
    .where(
      and(
        eq(eventMeetingRuns.eventId, eventId),
        eq(eventMeetingRuns.status, "running"),
        sql`${eventMeetingRuns.startedAt} >= ${new Date(Date.now() - SYNC_STALE_MS)}`,
      ),
    )
    .limit(1);
  return Boolean(row);
}

export type EventMeetingChangeRow = {
  id: string;
  trackName: string;
  day: string | null;
  action: EventMeetingAction;
  email: string;
  detail: string | null;
  at: Date;
};

const CHANGE_SORT = {
  at: eventMeetingChanges.at,
  trackName: eventMeetingChanges.trackName,
  action: eventMeetingChanges.action,
  email: eventMeetingChanges.email,
} as const;

/** One page of what a run did, in the order it happened unless asked otherwise. */
export async function listEventMeetingChanges(
  runId: string,
  query: ListQuery<EventMeetingChangeSort>,
): Promise<Page<EventMeetingChangeRow>> {
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select({
      id: eventMeetingChanges.id,
      trackName: eventMeetingChanges.trackName,
      day: sql<string | null>`${eventMeetingChanges.day}::text`,
      action: eventMeetingChanges.action,
      email: eventMeetingChanges.email,
      detail: eventMeetingChanges.detail,
      at: eventMeetingChanges.at,
    })
    .from(eventMeetingChanges)
    .where(
      and(
        eq(eventMeetingChanges.runId, runId),
        searchAny(query.q, [
          eventMeetingChanges.trackName,
          eventMeetingChanges.action,
          eventMeetingChanges.email,
          eventMeetingChanges.detail,
        ]),
      ),
    )
    .orderBy(...orderFor(CHANGE_SORT[query.sort], query.dir, eventMeetingChanges.at, eventMeetingChanges.id))
    .limit(limit)
    .offset(offset);
  return toPage(rows, query.page);
}

/* ------------------------------------------------------------------ */
/* The sync                                                            */
/* ------------------------------------------------------------------ */

export type EventMeetingsError = MeetingSyncError | "not_found" | "off";

export const EVENT_MEETINGS_STATUS_FOR: Record<EventMeetingsError, number> = {
  already_running: 409,
  not_configured: 409,
  not_connected: 409,
  revoked: 409,
  google_error: 502,
  not_found: 404,
  off: 409,
};

export type EventMeetingsResult =
  | {
      ok: true;
      runId: string | null;
      status: "succeeded" | "skipped";
      dryRun: boolean;
      unfinished: boolean;
      notes: string[];
      created: number;
      invited: number;
      removed: number;
      failures: number;
    }
  | { ok: false; runId: string | null; error: EventMeetingsError; detail?: string };

type Tally = { created: number; invited: number; removed: number; failures: number };

class RunLog {
  readonly tally: Tally = { created: 0, invited: 0, removed: 0, failures: 0 };
  private pending: (typeof eventMeetingChanges.$inferInsert)[] = [];
  private lastAt = 0;
  constructor(readonly runId: string) {}

  note(row: { trackName: string; day?: string | null; action: EventMeetingAction; email?: string; detail?: string | null }): void {
    this.lastAt = Math.max(Date.now(), this.lastAt + 1);
    this.pending.push({
      runId: this.runId,
      trackName: row.trackName,
      day: row.day ?? null,
      action: row.action,
      email: row.email ?? "",
      detail: row.detail ?? null,
      at: new Date(this.lastAt),
    });
    if (row.action === "created") this.tally.created++;
    else if (row.action === "invited") this.tally.invited++;
    else if (row.action === "removed") this.tally.removed++;
    else if (row.action === "failed") this.tally.failures++;
  }

  async flush(): Promise<void> {
    const rows = this.pending;
    this.pending = [];
    for (let i = 0; i < rows.length; i += 500) await db.insert(eventMeetingChanges).values(rows.slice(i, i + 500));
  }
}

async function startRun(eventId: string, trigger: "schedule" | "manual", actorId: string | null, dryRun: boolean): Promise<string | null> {
  await db
    .update(eventMeetingRuns)
    .set({ status: "failed", finishedAt: new Date(), error: "Did not finish — the server stopped mid-sync." })
    .where(and(eq(eventMeetingRuns.status, "running"), lt(eventMeetingRuns.startedAt, new Date(Date.now() - SYNC_STALE_MS))));
  const [run] = await db
    .insert(eventMeetingRuns)
    .values({ eventId, trigger, triggeredBy: actorId, dryRun })
    .onConflictDoNothing()
    .returning({ id: eventMeetingRuns.id });
  return run?.id ?? null;
}

async function finishRun(
  runId: string,
  status: Exclude<EventMeetingStatus, "running">,
  fields: Partial<Tally> & { error?: string | null; notes?: string[] },
): Promise<void> {
  await db
    .update(eventMeetingRuns)
    .set({ status, finishedAt: new Date(), ...fields })
    .where(eq(eventMeetingRuns.id, runId));
}

const normal = (email: string) => email.trim().toLowerCase();

type Stored = typeof eventMeetings.$inferSelect;

type Wanted = {
  trackId: string;
  trackName: string;
  day: string;
  /** `HH:MM` in `zone`. */
  start: string;
  end: string;
  zone: string;
  title: string;
  description: string;
  guests: string[];
};

/** The zone an event is held in: its location when that names one, else Eastern. */
const zoneOf = (location: string): string => (isTimeZone(location) ? location : DEFAULT_MEETING_ZONE);

const timingOf = (w: Wanted): string => meetingTiming(w.start, w.end, w.zone);

/** A meeting's start and end as Google takes them; `date: null` turns an all-day meeting made earlier into a timed one. */
function meetingTimes(w: Wanted) {
  return {
    start: { date: null, dateTime: `${w.day}T${w.start}:00`, timeZone: w.zone },
    end: { date: null, dateTime: `${w.day}T${w.end}:00`, timeZone: w.zone },
  };
}

function meetingBody(w: Wanted, attendees: { email: string }[]) {
  return {
    summary: w.title,
    description: w.description,
    start: { dateTime: `${w.day}T${w.start}:00`, timeZone: w.zone },
    end: { dateTime: `${w.day}T${w.end}:00`, timeZone: w.zone },
    attendees,
  };
}

/** Makes one meeting, or in a dry run only logs it. */
async function createMeeting(
  calendar: CalendarClient | null,
  eventId: string,
  w: Wanted,
  sendUpdates: "all" | "none",
  log: RunLog,
  replacing: Stored | null,
): Promise<void> {
  const target = { trackName: w.trackName, day: w.day };
  if (calendar) {
    const made = await calendar.call<CalendarEvent>("POST", eventsPath, {
      query: { sendUpdates },
      // A plain calendar event: no `conferenceData`, so no Google Meet video call is attached.
      body: meetingBody(
        w,
        w.guests.map((email) => ({ email })),
      ),
    });
    const values = {
      googleEventId: made.id,
      guests: w.guests,
      title: w.title,
      description: w.description,
      timing: timingOf(w),
      updatedAt: new Date(),
    };
    if (replacing) await db.update(eventMeetings).set(values).where(eq(eventMeetings.id, replacing.id));
    else await db.insert(eventMeetings).values({ eventId, trackId: w.trackId, day: w.day, ...values });
  }
  log.note({ ...target, action: "created", detail: `${w.title}, ${timeLabel(w.start)} to ${timeLabel(w.end)}` });
  for (const email of w.guests) log.note({ ...target, action: "invited", email });
}

/** Brings one existing meeting in line with what is wanted. */
async function updateMeeting(
  calendar: CalendarClient | null,
  stored: Stored,
  w: Wanted,
  sendUpdates: "all" | "none",
  log: RunLog,
  recreate: (replacing: Stored) => Promise<void>,
): Promise<void> {
  const target = { trackName: w.trackName, day: w.day };
  const before = new Set(stored.guests);
  const want = new Set(w.guests);
  const text = stored.title !== w.title || stored.description !== w.description;
  // A meeting made all-day, before the hours were set, has no timing stored and is rewritten as a timed one.
  const retimed = stored.timing !== timingOf(w);
  let guests = w.guests;

  if (calendar) {
    let current: CalendarEvent;
    try {
      current = await calendar.call<CalendarEvent>("GET", `${eventsPath}/${enc(stored.googleEventId)}`);
    } catch (err) {
      if (err instanceof GoogleError && err.gone) return recreate(stored);
      throw err;
    }
    if (current.status === "cancelled") return recreate(stored);
    const next = mergeAttendees(current.attendees ?? [], w.guests, stored.guests);
    // Someone invited by hand stays but is not ours; the record holds only whom the sync invited.
    guests = next.map((a) => normal(a.email)).filter((e) => want.has(e));
    const textChanged = (current.summary ?? "") !== w.title || (current.description ?? "") !== w.description;
    const timesChanged = retimed || !current.start?.dateTime;
    if (textChanged || timesChanged || !sameGuests(current.attendees ?? [], next)) {
      await calendar.call("PATCH", `${eventsPath}/${enc(stored.googleEventId)}`, {
        query: { sendUpdates },
        body: { summary: w.title, description: w.description, attendees: next, ...(timesChanged && meetingTimes(w)) },
      });
    }
    await db
      .update(eventMeetings)
      .set({ guests, title: w.title, description: w.description, timing: timingOf(w), updatedAt: new Date() })
      .where(eq(eventMeetings.id, stored.id));
  }
  if (text) log.note({ ...target, action: "updated", detail: w.title });
  if (retimed) log.note({ ...target, action: "updated", detail: `${timeLabel(w.start)} to ${timeLabel(w.end)}` });
  for (const email of w.guests) if (!before.has(email)) log.note({ ...target, action: "invited", email });
  for (const email of stored.guests) if (!want.has(email)) log.note({ ...target, action: "removed", email });
}

/**
 * One run for one event. `actorId` is whoever pressed the button, null for the
 * schedule; `deadline` is when it must stop by, as `Date.now()` counts.
 * `preview` makes it a dry run whether or not the sync is live, and lets it
 * run while the event's switch is off. With `quietWhenOver`, an event with no
 * day left to come is skipped without a run.
 */
export async function runEventMeetingsSync(
  eventId: string,
  actorId: string | null,
  deadline: number,
  { preview = false, quietWhenOver = false }: { preview?: boolean; quietWhenOver?: boolean } = {},
): Promise<EventMeetingsResult> {
  const [event] = await db
    .select({
      enabled: events.meetingsEnabled,
      status: events.status,
      sendUpdates: events.meetingsSendUpdates,
      startDate: events.startDate,
      location: events.location,
    })
    .from(events)
    .where(eq(events.id, eventId));
  if (!event) return { ok: false, runId: null, error: "not_found" };
  // An inactive event is no longer managed: no meetings are made, changed or removed, preview included.
  if (event.status !== "active" || (!event.enabled && !preview)) return { ok: false, runId: null, error: "off" };

  const today = easternDay();
  const tracks = await db.select().from(eventTracks).where(eq(eventTracks.eventId, eventId)).orderBy(eventTracks.position).limit(100);
  const upcoming: Wanted[] = [];
  const guestsOf = await meetingGuestsByTrack(eventId);
  const zone = zoneOf(event.location);
  for (const t of tracks) {
    const slots = trackMeetingSlots(event.startDate, { ...t, firstDayStart: t.meetingFirstDayStart, lastDayEnd: t.meetingLastDayEnd });
    for (const { day, start, end } of slots) {
      if (day < today) continue;
      upcoming.push({
        trackId: t.id,
        trackName: t.name,
        day,
        start,
        end,
        zone,
        title: meetingTitleOf(t),
        description: t.meetingDescription.trim(),
        guests: guestsOf.get(t.id) ?? [],
      });
    }
  }
  const storedRows = await db
    .select()
    .from(eventMeetings)
    .where(and(eq(eventMeetings.eventId, eventId), gte(eventMeetings.day, today)))
    .limit(1000);
  const wantedKeys = new Set(upcoming.map((w) => `${w.trackId}|${w.day}`));
  const orphans = storedRows.filter((s) => !s.trackId || !wantedKeys.has(`${s.trackId}|${s.day}`));
  if (quietWhenOver && upcoming.length === 0 && orphans.length === 0) {
    return {
      ok: true,
      runId: null,
      status: "skipped",
      dryRun: false,
      unfinished: false,
      notes: ["No day left to come."],
      created: 0,
      invited: 0,
      removed: 0,
      failures: 0,
    };
  }

  const dryRun = preview || !(await getMeetingSyncLive());
  const runId = await startRun(eventId, actorId ? "manual" : "schedule", actorId, dryRun);
  if (!runId) return { ok: false, runId: null, error: "already_running" };

  const log = new RunLog(runId);
  const notes: string[] = [];
  const sendUpdates = event.sendUpdates ? "all" : "none";
  try {
    const connected = await connect();
    if (!connected.ok && !dryRun) {
      await finishRun(runId, "failed", { error: connected.message });
      return { ok: false, runId, error: connected.error, detail: connected.message };
    }
    // A dry run reads nothing from Google: it compares with what the last live run stored.
    const calendar = dryRun || !connected.ok ? null : connected.calendar;
    if (dryRun && !preview) notes.push("The Google Meetings sync is in dry run, so nothing was made or changed on the calendar.");
    if (upcoming.every((w) => w.guests.length === 0)) notes.push("No one on the roster is attending any day to come.");

    const byKey = new Map(storedRows.filter((s) => s.trackId).map((s) => [`${s.trackId}|${s.day}`, s]));
    let unfinished = false;
    for (const w of upcoming) {
      if (Date.now() > deadline) {
        unfinished = true;
        break;
      }
      const stored = byKey.get(`${w.trackId}|${w.day}`);
      try {
        if (!stored) {
          if (w.guests.length > 0) await createMeeting(calendar, eventId, w, sendUpdates, log, null);
        } else {
          await updateMeeting(calendar, stored, w, sendUpdates, log, (replacing) =>
            createMeeting(calendar, eventId, w, sendUpdates, log, replacing),
          );
        }
      } catch (err) {
        if (err instanceof GoogleError && err.revoked) {
          await log.flush();
          await finishRun(runId, "failed", { ...log.tally, notes, error: "Google no longer accepts the connected account's token." });
          return { ok: false, runId, error: "revoked", detail: err.message };
        }
        log.note({
          trackName: w.trackName,
          day: w.day,
          action: "failed",
          detail: err instanceof Error ? err.message.slice(0, 500) : "Failed",
        });
      }
    }

    for (const s of orphans) {
      const trackName = tracks.find((t) => t.id === s.trackId)?.name ?? "A removed track";
      try {
        if (calendar) {
          try {
            await calendar.call("DELETE", `${eventsPath}/${enc(s.googleEventId)}`, { query: { sendUpdates } });
          } catch (err) {
            if (!(err instanceof GoogleError && err.gone)) throw err;
          }
          await db.delete(eventMeetings).where(eq(eventMeetings.id, s.id));
        }
        log.note({ trackName, day: s.day, action: "cancelled", detail: s.title });
      } catch (err) {
        log.note({ trackName, day: s.day, action: "failed", detail: err instanceof Error ? err.message.slice(0, 500) : "Failed" });
      }
    }

    if (unfinished) notes.push("It ran out of time; the next run picks up where it left off.");
    await log.flush();
    await finishRun(runId, "succeeded", { ...log.tally, notes });
    return { ok: true, runId, status: "succeeded", dryRun, unfinished, notes, ...log.tally };
  } catch (err) {
    await log.flush().catch(() => {});
    await finishRun(runId, "failed", {
      ...log.tally,
      notes,
      error: err instanceof Error ? err.message.slice(0, 500) : "The sync failed.",
    }).catch(() => {});
    throw err;
  }
}

export type AllEventMeetingsResult = {
  events: number;
  created: number;
  invited: number;
  removed: number;
  failures: number;
  errors: string[];
};

/** The timed job's pass: every active event with Meetings on, one after another, until `deadline`. */
export async function runAllEventMeetings(deadline: number): Promise<AllEventMeetingsResult> {
  const due = await db
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.meetingsEnabled, true), eq(events.status, "active")))
    .orderBy(events.startDate)
    .limit(200);
  // An event switched off still has meetings on the calendar only until its days pass; nothing is taken off by switching off.
  const total: AllEventMeetingsResult = { events: 0, created: 0, invited: 0, removed: 0, failures: 0, errors: [] };
  for (const { id } of due) {
    if (Date.now() > deadline) break;
    const result = await runEventMeetingsSync(id, null, deadline, { quietWhenOver: true }).catch((err: unknown) => ({
      ok: false as const,
      runId: null,
      error: "google_error" as const,
      detail: err instanceof Error ? err.message : String(err),
    }));
    if (!result.ok) {
      total.errors.push(`${id}: ${result.error}${result.detail ? ` — ${result.detail}` : ""}`);
      continue;
    }
    if (result.status === "skipped") continue;
    total.events++;
    total.created += result.created;
    total.invited += result.invited;
    total.removed += result.removed;
    total.failures += result.failures;
  }
  return total;
}
