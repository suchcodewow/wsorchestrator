/**
 * The active bootcamp's Meetings tab: its switch, off until someone turns it on,
 * a second switch for whether Google emails guests about the invites (off:
 * silent), and a title and description for each class's meetings.
 *
 * Sync now, Preview and the timed Google Meetings sync are `runBootcampMeetingsSync`:
 * for each full day of each class still to come it makes one timed Google
 * meeting, with a Meet link, on the Revenue Enablement calendar and invites
 * everyone in the cohort at that class's stage. A class's first day starts at its
 * "first day start" and its last day ends at its "last day end"; every other
 * start is 7:00 AM and every other end 5:00 PM, in the time zone of the bootcamp's facility (Eastern with none). A later run adds those
 * since put in the cohort, takes off those since gone, follows a changed title
 * or description, and takes off the calendar a meeting whose day or class has
 * gone. It takes off an invite only those it put there.
 *
 * Like the cohort's Google Meetings sync it is a dry run until an administrator
 * puts that sync live (`getMeetingSyncLive`); Preview makes any run a dry run.
 * With the cohort test group on, the group stands in for the cohort.
 *
 * A third switch, Instructor Sessions, adds one meeting for each Main and Breakout session of the bootcamp,
 * for whoever leads or helps with it (its staff), at the session's own day and hours.
 */

import "server-only";

import { and, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  BOOTCAMP_MEETING_CLASSES,
  bootcampMeetingChanges,
  bootcampMeetingClasses,
  bootcampMeetingRuns,
  bootcampMeetings,
  bootcampSessionMeetings,
  bootcamps,
  facilities,
  scheduleSessions,
  scheduleSessionStaff,
  users,
  type BootcampMeetingClass,
  type EventMeetingAction,
  type EventMeetingStatus,
} from "@/db/schema";
import { noteAudit } from "@/lib/audit-context";
import { outboundCohort } from "@/lib/cohorts/test-group";
import { connect, type MeetingSyncError } from "@/lib/evals/meeting-sync";
import { REVENUE_ENABLEMENT_CALENDAR_ID } from "@/lib/evals/meeting-sync";
import { getMeetingSyncLive, SYNC_STALE_MS } from "@/lib/evals/google-meetings";
import { mergeAttendees, sameGuests, type CalendarEvent } from "@/lib/evals/meeting-plan";
import { easternDay } from "@/lib/events/rsvp-reminders";
import {
  DEFAULT_MEETING_ZONE,
  MEETING_DESCRIPTION_MAX,
  MEETING_TIME_PATTERN,
  MEETING_TITLE_MAX,
  meetingTimesValid,
  meetingTiming,
  timeLabel,
  trackMeetingSlots,
} from "@/lib/events/meetings-values";
import { GoogleError, type CalendarClient } from "@/lib/google-calendar";
import type { BootcampMeetingChangeSort, BootcampMeetingRunSort } from "@/lib/list-specs";
import { pageWindow, toPage, type ListQuery, type Page } from "@/lib/paging";
import { orderFor, searchAny } from "@/lib/paging-sql";
import { activeBootcamp } from "@/lib/scheduler/bootcamps";

const enc = encodeURIComponent;
const eventsPath = `/calendars/${enc(REVENUE_ENABLEMENT_CALENDAR_ID)}/events`;

/** What each class is called, in titles and in the run log. */
export const MEETING_CLASS_NAMES: Record<BootcampMeetingClass, string> = { btc: "Bootcamp", int: "Intermediate" };

/** The cohort stage whose members each class's meetings invite. */
const STAGE_OF: Record<BootcampMeetingClass, "bootcamp" | "intermediate"> = { btc: "bootcamp", int: "intermediate" };

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

export type BootcampMeetingClassSettings = {
  class: BootcampMeetingClass;
  name: string;
  /** As set; blank for the class's name. */
  title: string;
  description: string;
  firstDay: string;
  lastDay: string;
  /** `HH:MM`, 24-hour, in the facility's time zone: when its first day's meeting starts. */
  firstDayStart: string;
  /** `HH:MM`: when its last day's meeting ends. */
  lastDayEnd: string;
};

export type BootcampMeetingsSettings = {
  /** The active bootcamp these settings are for; the tab has none without one. */
  bootcampId: string;
  enabled: boolean;
  /** Whether Google emails guests about invites and changes; off, silent. */
  sendUpdates: boolean;
  /** Instructor Sessions: whether each Main and Breakout session also gets a meeting, for whoever leads or helps. */
  sessions: boolean;
  classes: BootcampMeetingClassSettings[];
  /** The IANA time zone the meetings are sent in: its facility's, Eastern with none. */
  timeZone: string;
  /** Whether the Google Meetings sync is live; in dry run, Sync now only logs what it would do. */
  live: boolean;
  /** Whether one of the bootcamp's syncs is under way. */
  running: boolean;
};

type ClassDays = { startDay: number; days: number };

/** The classes a bootcamp holds, with where each sits in it. */
function heldClasses(b: {
  btcDays: number | null;
  intDays: number | null;
  btcStartDay: number;
  intStartDay: number;
}): { class: BootcampMeetingClass; span: ClassDays }[] {
  const out: { class: BootcampMeetingClass; span: ClassDays }[] = [];
  if (b.btcDays !== null) out.push({ class: "btc", span: { startDay: b.btcStartDay, days: b.btcDays } });
  if (b.intDays !== null) out.push({ class: "int", span: { startDay: b.intStartDay, days: b.intDays } });
  return out;
}

/** The zone the bootcamp's meetings are sent in: its facility's, or Eastern with no facility. */
export async function bootcampZone(bootcampId: string): Promise<string> {
  const [row] = await db
    .select({ zone: facilities.timezone })
    .from(bootcamps)
    .innerJoin(facilities, eq(facilities.id, bootcamps.facilityId))
    .where(eq(bootcamps.id, bootcampId));
  return row?.zone ?? DEFAULT_MEETING_ZONE;
}

async function classRows(bootcampId: string) {
  const rows = await db.select().from(bootcampMeetingClasses).where(eq(bootcampMeetingClasses.bootcampId, bootcampId)).limit(10);
  return new Map(rows.map((r) => [r.class, r]));
}

const titleOf = (cls: BootcampMeetingClass, title: string) => title.trim() || MEETING_CLASS_NAMES[cls];

/** The active bootcamp's Meetings settings, or null when no bootcamp is active. */
export async function bootcampMeetingsSettings(): Promise<BootcampMeetingsSettings | null> {
  const active = await activeBootcamp();
  if (!active) return null;
  const [[row], saved, live, running] = await Promise.all([
    db
      .select({ enabled: bootcamps.meetingsEnabled, sendUpdates: bootcamps.meetingsSendUpdates, sessions: bootcamps.meetingsSessions })
      .from(bootcamps)
      .where(eq(bootcamps.id, active.id)),
    classRows(active.id),
    getMeetingSyncLive(),
    bootcampMeetingsInProgress(active.id),
  ]);
  return {
    bootcampId: active.id,
    enabled: row?.enabled ?? false,
    sendUpdates: row?.sendUpdates ?? false,
    sessions: row?.sessions ?? false,
    live,
    running,
    timeZone: await bootcampZone(active.id),
    classes: heldClasses(active).map(({ class: cls, span }) => {
      const s = saved.get(cls);
      const firstDayStart = s?.firstDayStart ?? "07:00";
      const lastDayEnd = s?.lastDayEnd ?? "17:00";
      const days = trackMeetingSlots(active.startDate, { ...span, firstDayStart, lastDayEnd });
      return {
        class: cls,
        name: MEETING_CLASS_NAMES[cls],
        title: s?.title ?? "",
        description: s?.description ?? "",
        firstDay: days[0]!.day,
        lastDay: days[days.length - 1]!.day,
        firstDayStart,
        lastDayEnd,
      };
    }),
  };
}

export const bootcampMeetingsPatchSchema = z
  .object({
    enabled: z.boolean().optional(),
    /** `true` to have Google email guests about the invites; `false` for silent. */
    sendUpdates: z.boolean().optional(),
    /** `true` to make a meeting for each session too, for whoever leads or helps; `false` to leave sessions alone. */
    sessions: z.boolean().optional(),
    /** Each named class's meeting title, description and the hours of its first and last day; a class or field left out is unchanged. */
    classes: z
      .array(
        z
          .object({
            class: z.enum(BOOTCAMP_MEETING_CLASSES),
            title: z.string().trim().max(MEETING_TITLE_MAX).optional(),
            description: z.string().trim().max(MEETING_DESCRIPTION_MAX).optional(),
            firstDayStart: z.string().regex(MEETING_TIME_PATTERN).optional(),
            lastDayEnd: z.string().regex(MEETING_TIME_PATTERN).optional(),
          })
          .strict(),
      )
      .max(2)
      .optional(),
  })
  .strict()
  .refine((p) => p.enabled !== undefined || p.sendUpdates !== undefined || p.sessions !== undefined || p.classes !== undefined);

/** Saves the active bootcamp's switches and its classes' titles, descriptions and hours. */
export async function saveBootcampMeetingsSettings(
  patch: z.infer<typeof bootcampMeetingsPatchSchema>,
): Promise<"saved" | "no_active_bootcamp" | "unknown_class" | "invalid_times"> {
  const active = await activeBootcamp();
  if (!active) return "no_active_bootcamp";
  const held = new Map(heldClasses(active).map((c) => [c.class, c.span]));
  const saved = await classRows(active.id);
  for (const c of patch.classes ?? []) {
    const span = held.get(c.class);
    if (!span) return "unknown_class";
    const was = saved.get(c.class);
    if (
      !meetingTimesValid({
        days: span.days,
        firstDayStart: c.firstDayStart ?? was?.firstDayStart ?? "07:00",
        lastDayEnd: c.lastDayEnd ?? was?.lastDayEnd ?? "17:00",
      })
    ) {
      return "invalid_times";
    }
  }
  await db.transaction(async (tx) => {
    if (patch.enabled !== undefined || patch.sendUpdates !== undefined || patch.sessions !== undefined) {
      await tx
        .update(bootcamps)
        .set({
          ...(patch.enabled !== undefined && { meetingsEnabled: patch.enabled }),
          ...(patch.sendUpdates !== undefined && { meetingsSendUpdates: patch.sendUpdates }),
          ...(patch.sessions !== undefined && { meetingsSessions: patch.sessions }),
          updatedAt: new Date(),
        })
        .where(eq(bootcamps.id, active.id));
    }
    for (const c of patch.classes ?? []) {
      const set = {
        ...(c.title !== undefined && { title: c.title }),
        ...(c.description !== undefined && { description: c.description }),
        ...(c.firstDayStart !== undefined && { firstDayStart: c.firstDayStart }),
        ...(c.lastDayEnd !== undefined && { lastDayEnd: c.lastDayEnd }),
      };
      if (Object.keys(set).length === 0) continue;
      await tx
        .insert(bootcampMeetingClasses)
        .values({ bootcampId: active.id, class: c.class, ...set })
        .onConflictDoUpdate({ target: [bootcampMeetingClasses.bootcampId, bootcampMeetingClasses.class], set });
    }
  });
  noteAudit({ target: active.id, detail: patch });
  return "saved";
}

/* ------------------------------------------------------------------ */
/* The run log                                                         */
/* ------------------------------------------------------------------ */

export type BootcampMeetingRunSummary = {
  id: string;
  bootcampId: string;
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
  id: bootcampMeetingRuns.id,
  bootcampId: bootcampMeetingRuns.bootcampId,
  trigger: bootcampMeetingRuns.trigger,
  triggeredByName: users.name,
  triggeredByEmail: users.email,
  status: bootcampMeetingRuns.status,
  dryRun: bootcampMeetingRuns.dryRun,
  startedAt: bootcampMeetingRuns.startedAt,
  finishedAt: bootcampMeetingRuns.finishedAt,
  created: bootcampMeetingRuns.created,
  invited: bootcampMeetingRuns.invited,
  removed: bootcampMeetingRuns.removed,
  failures: bootcampMeetingRuns.failures,
  error: bootcampMeetingRuns.error,
  notes: bootcampMeetingRuns.notes,
};

type RunRow = { triggeredByName: string | null; triggeredByEmail: string | null } & Omit<BootcampMeetingRunSummary, "triggeredBy">;

function summarize({ triggeredByName, triggeredByEmail, ...rest }: RunRow): BootcampMeetingRunSummary {
  const stale = rest.status === "running" && rest.startedAt.getTime() < Date.now() - SYNC_STALE_MS;
  return {
    ...rest,
    triggeredBy: triggeredByName ?? triggeredByEmail,
    ...(stale ? { status: "failed" as const, error: "Did not finish — the server stopped mid-sync." } : {}),
  };
}

const RUN_SORT = {
  startedAt: bootcampMeetingRuns.startedAt,
  triggeredBy: sql`lower(case when ${bootcampMeetingRuns.trigger} = 'schedule' then 'Schedule' else coalesce(nullif(${users.name}, ''), ${users.email}) end)`,
  status: bootcampMeetingRuns.status,
} as const;

/** One page of a bootcamp's runs, newest first unless asked otherwise. */
export async function listBootcampMeetingRuns(
  bootcampId: string,
  query: ListQuery<BootcampMeetingRunSort>,
): Promise<Page<BootcampMeetingRunSummary>> {
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select(runColumns)
    .from(bootcampMeetingRuns)
    .leftJoin(users, eq(users.id, bootcampMeetingRuns.triggeredBy))
    .where(
      and(
        eq(bootcampMeetingRuns.bootcampId, bootcampId),
        searchAny(query.q, [users.name, users.email, bootcampMeetingRuns.trigger, bootcampMeetingRuns.status, bootcampMeetingRuns.error]),
      ),
    )
    .orderBy(...orderFor(RUN_SORT[query.sort], query.dir, desc(bootcampMeetingRuns.startedAt), bootcampMeetingRuns.id))
    .limit(limit)
    .offset(offset);
  return toPage(rows.map(summarize), query.page);
}

/** One run, or null. */
export async function getBootcampMeetingRun(id: string): Promise<BootcampMeetingRunSummary | null> {
  const [row] = await db
    .select(runColumns)
    .from(bootcampMeetingRuns)
    .leftJoin(users, eq(users.id, bootcampMeetingRuns.triggeredBy))
    .where(eq(bootcampMeetingRuns.id, id));
  return row ? summarize(row) : null;
}

/** Whether one of the bootcamp's runs is under way: one marked running that has not gone stale. */
export async function bootcampMeetingsInProgress(bootcampId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: bootcampMeetingRuns.id })
    .from(bootcampMeetingRuns)
    .where(
      and(
        eq(bootcampMeetingRuns.bootcampId, bootcampId),
        eq(bootcampMeetingRuns.status, "running"),
        sql`${bootcampMeetingRuns.startedAt} >= ${new Date(Date.now() - SYNC_STALE_MS)}`,
      ),
    )
    .limit(1);
  return Boolean(row);
}

export type BootcampMeetingChangeRow = {
  id: string;
  className: string;
  day: string | null;
  action: EventMeetingAction;
  email: string;
  detail: string | null;
  at: Date;
};

const CHANGE_SORT = {
  at: bootcampMeetingChanges.at,
  className: bootcampMeetingChanges.className,
  action: bootcampMeetingChanges.action,
  email: bootcampMeetingChanges.email,
} as const;

/** One page of what a run did, in the order it happened unless asked otherwise. */
export async function listBootcampMeetingChanges(
  runId: string,
  query: ListQuery<BootcampMeetingChangeSort>,
): Promise<Page<BootcampMeetingChangeRow>> {
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select({
      id: bootcampMeetingChanges.id,
      className: bootcampMeetingChanges.className,
      day: sql<string | null>`${bootcampMeetingChanges.day}::text`,
      action: bootcampMeetingChanges.action,
      email: bootcampMeetingChanges.email,
      detail: bootcampMeetingChanges.detail,
      at: bootcampMeetingChanges.at,
    })
    .from(bootcampMeetingChanges)
    .where(
      and(
        eq(bootcampMeetingChanges.runId, runId),
        searchAny(query.q, [
          bootcampMeetingChanges.className,
          bootcampMeetingChanges.action,
          bootcampMeetingChanges.email,
          bootcampMeetingChanges.detail,
        ]),
      ),
    )
    .orderBy(...orderFor(CHANGE_SORT[query.sort], query.dir, bootcampMeetingChanges.at, bootcampMeetingChanges.id))
    .limit(limit)
    .offset(offset);
  return toPage(rows, query.page);
}

/* ------------------------------------------------------------------ */
/* The sync                                                            */
/* ------------------------------------------------------------------ */

export type BootcampMeetingsError = MeetingSyncError | "no_active_bootcamp" | "off";

export const BOOTCAMP_MEETINGS_STATUS_FOR: Record<BootcampMeetingsError, number> = {
  already_running: 409,
  not_configured: 409,
  not_connected: 409,
  revoked: 409,
  google_error: 502,
  no_active_bootcamp: 409,
  off: 409,
};

export type BootcampMeetingsResult =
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
  | { ok: false; runId: string | null; error: BootcampMeetingsError; detail?: string };

type Tally = { created: number; invited: number; removed: number; failures: number };

class RunLog {
  readonly tally: Tally = { created: 0, invited: 0, removed: 0, failures: 0 };
  private pending: (typeof bootcampMeetingChanges.$inferInsert)[] = [];
  private lastAt = 0;
  constructor(readonly runId: string) {}

  note(row: { className: string; day?: string | null; action: EventMeetingAction; email?: string; detail?: string | null }): void {
    this.lastAt = Math.max(Date.now(), this.lastAt + 1);
    this.pending.push({
      runId: this.runId,
      className: row.className,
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
    for (let i = 0; i < rows.length; i += 500) await db.insert(bootcampMeetingChanges).values(rows.slice(i, i + 500));
  }
}

async function startRun(
  bootcampId: string,
  trigger: "schedule" | "manual",
  actorId: string | null,
  dryRun: boolean,
): Promise<string | null> {
  await db
    .update(bootcampMeetingRuns)
    .set({ status: "failed", finishedAt: new Date(), error: "Did not finish — the server stopped mid-sync." })
    .where(and(eq(bootcampMeetingRuns.status, "running"), lt(bootcampMeetingRuns.startedAt, new Date(Date.now() - SYNC_STALE_MS))));
  const [run] = await db
    .insert(bootcampMeetingRuns)
    .values({ bootcampId, trigger, triggeredBy: actorId, dryRun })
    .onConflictDoNothing()
    .returning({ id: bootcampMeetingRuns.id });
  return run?.id ?? null;
}

async function finishRun(
  runId: string,
  status: Exclude<EventMeetingStatus, "running">,
  fields: Partial<Tally> & { error?: string | null; notes?: string[] },
): Promise<void> {
  await db
    .update(bootcampMeetingRuns)
    .set({ status, finishedAt: new Date(), ...fields })
    .where(eq(bootcampMeetingRuns.id, runId));
}

const normal = (email: string) => email.trim().toLowerCase();

/** A meeting the sync made, as either kind of store keeps it. */
type Stored = { id: string; googleEventId: string; guests: string[]; title: string; description: string; timing: string };

type StoredValues = Omit<Stored, "id"> & { updatedAt: Date };

/** Where the meetings of one kind are recorded: a class's days, or the sessions. */
type Store = {
  insert(w: Wanted, values: StoredValues): Promise<void>;
  update(id: string, values: StoredValues): Promise<void>;
};

const classStore = (bootcampId: string): Store => ({
  insert: async (w, values) => void (await db.insert(bootcampMeetings).values({ bootcampId, class: w.class!, day: w.day, ...values })),
  update: async (id, values) => void (await db.update(bootcampMeetings).set(values).where(eq(bootcampMeetings.id, id))),
});

const sessionStore = (bootcampId: string): Store => ({
  insert: async (w, values) =>
    void (await db.insert(bootcampSessionMeetings).values({ bootcampId, sessionId: w.sessionId!, day: w.day, ...values })),
  update: async (id, values) => void (await db.update(bootcampSessionMeetings).set(values).where(eq(bootcampSessionMeetings.id, id))),
});

type Wanted = {
  /** Set on a class's meeting. */
  class?: BootcampMeetingClass;
  /** Set on a session's meeting. */
  sessionId?: string;
  /** What `stored.timing` holds when the calendar is as wanted, so a change of hours or day shows. */
  timing: string;
  className: string;
  day: string;
  /** `HH:MM` in `zone`. */
  start: string;
  end: string;
  zone: string;
  title: string;
  description: string;
  guests: string[];
};

const timingOf = (w: Wanted): string => w.timing;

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
  store: Store,
  w: Wanted,
  sendUpdates: "all" | "none",
  log: RunLog,
  replacing: Stored | null,
): Promise<void> {
  const target = { className: w.className, day: w.day };
  if (calendar) {
    const made = await calendar.call<CalendarEvent>("POST", eventsPath, {
      query: { sendUpdates, conferenceDataVersion: "1" },
      body: {
        ...meetingBody(
          w,
          w.guests.map((email) => ({ email })),
        ),
        conferenceData: { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: "hangoutsMeet" } } },
      },
    });
    const values = {
      googleEventId: made.id,
      guests: w.guests,
      title: w.title,
      description: w.description,
      timing: timingOf(w),
      updatedAt: new Date(),
    };
    if (replacing) await store.update(replacing.id, values);
    else await store.insert(w, values);
  }
  log.note({ ...target, action: "created", detail: `${w.title}, ${timeLabel(w.start)} to ${timeLabel(w.end)}` });
  for (const email of w.guests) log.note({ ...target, action: "invited", email });
}

/** Brings one existing meeting in line with what is wanted. */
async function updateMeeting(
  calendar: CalendarClient | null,
  store: Store,
  stored: Stored,
  w: Wanted,
  sendUpdates: "all" | "none",
  log: RunLog,
  recreate: (replacing: Stored) => Promise<void>,
): Promise<void> {
  const target = { className: w.className, day: w.day };
  const before = new Set(stored.guests);
  const want = new Set(w.guests);
  const text = stored.title !== w.title || stored.description !== w.description;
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
    await store.update(stored.id, {
      googleEventId: stored.googleEventId,
      guests,
      title: w.title,
      description: w.description,
      timing: timingOf(w),
      updatedAt: new Date(),
    });
  }
  if (text) log.note({ ...target, action: "updated", detail: w.title });
  if (retimed) log.note({ ...target, action: "updated", detail: `${timeLabel(w.start)} to ${timeLabel(w.end)}` });
  for (const email of w.guests) if (!before.has(email)) log.note({ ...target, action: "invited", email });
  for (const email of stored.guests) if (!want.has(email)) log.note({ ...target, action: "removed", email });
}

/**
 * Each class's guests: the cohort at its stage, with the test group standing in while it is on, as lowercased emails.
 * `testEmails` is the test group's members while it is on, null otherwise: it stands in for every session's staff too.
 */
async function guestsByClass(): Promise<{ byClass: Record<BootcampMeetingClass, string[]>; testEmails: string[] | null }> {
  const { cohort, group } = await outboundCohort();
  const out = { btc: new Set<string>(), int: new Set<string>() };
  for (const m of cohort) {
    const email = normal(m.email);
    if (!email) continue;
    for (const cls of BOOTCAMP_MEETING_CLASSES) if (m.stage === STAGE_OF[cls]) out[cls].add(email);
  }
  return {
    byClass: { btc: [...out.btc].sort(), int: [...out.int].sort() },
    testEmails: group.on ? [...new Set(group.members.map((m) => normal(m.email)).filter(Boolean))].sort() : null,
  };
}

const SESSION_TRACK_NAMES: Record<string, string> = {
  btc: "Bootcamp",
  btc_se: "SE Bootcamp",
  int: "Intermediate",
  int_se: "SE Intermediate",
};

const hhmm = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

const dayAfter = (iso: string, n: number): string => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * One meeting for each Main and Breakout session of the bootcamp that has anyone leading or helping and is still
 * to come: everyone on its staff, or while the test group is on, the group in their place. Unstructured sessions
 * (breaks, meals) teach no one and have no meeting.
 */
async function sessionWants(
  active: NonNullable<Awaited<ReturnType<typeof activeBootcamp>>>,
  today: string,
  testEmails: string[] | null,
  zone: string,
): Promise<Wanted[]> {
  const s = scheduleSessions;
  const rows = await db
    .select({
      id: s.id,
      track: s.track,
      day: s.day,
      start: s.start,
      minutes: s.minutes,
      name: s.name,
      description: s.description,
      staff: sql<string[]>`array_agg(distinct ${scheduleSessionStaff.email})`,
    })
    .from(s)
    .innerJoin(scheduleSessionStaff, eq(scheduleSessionStaff.sessionId, s.id))
    .where(and(eq(s.bootcampId, active.id), inArray(s.kind, ["main", "breakout"])))
    .groupBy(s.id)
    .orderBy(s.day, s.start, s.id)
    .limit(2000);
  const out: Wanted[] = [];
  for (const r of rows) {
    const classStart = r.track === "int" || r.track === "int_se" ? active.intStartDay : active.btcStartDay;
    const day = dayAfter(active.startDate, classStart - 1 + (r.day - 1));
    if (day < today) continue;
    const start = hhmm(r.start);
    const end = hhmm(Math.min(r.start + r.minutes, 1439));
    out.push({
      sessionId: r.id,
      className: SESSION_TRACK_NAMES[r.track] ?? r.track,
      day,
      start,
      end,
      zone,
      timing: `${day} ${meetingTiming(start, end, zone)}`,
      title: `${SESSION_TRACK_NAMES[r.track] ?? r.track}: ${r.name}`,
      description: r.description.trim(),
      guests: (testEmails ?? r.staff.map(normal)).slice().sort(),
    });
  }
  return out;
}

/**
 * One run for the active bootcamp. `actorId` is whoever pressed the button,
 * null for the schedule; `deadline` is when it must stop by, as `Date.now()`
 * counts. `preview` makes it a dry run whether or not the sync is live, and
 * lets it run while the bootcamp's switch is off. With `quietWhenOver`, a
 * bootcamp with no day left to come is skipped without a run.
 */
export async function runBootcampMeetingsSync(
  actorId: string | null,
  deadline: number,
  { preview = false, quietWhenOver = false }: { preview?: boolean; quietWhenOver?: boolean } = {},
): Promise<BootcampMeetingsResult> {
  const active = await activeBootcamp();
  if (!active) return { ok: false, runId: null, error: "no_active_bootcamp" };
  const bootcampId = active.id;
  const [row] = await db
    .select({ enabled: bootcamps.meetingsEnabled, sendUpdates: bootcamps.meetingsSendUpdates, sessions: bootcamps.meetingsSessions })
    .from(bootcamps)
    .where(eq(bootcamps.id, bootcampId));
  if (!row?.enabled && !preview) return { ok: false, runId: null, error: "off" };

  const today = easternDay();
  const zone = await bootcampZone(bootcampId);
  const saved = await classRows(bootcampId);
  const { byClass: guestsOf, testEmails } = await guestsByClass();
  const classWants: Wanted[] = [];
  for (const { class: cls, span } of heldClasses(active)) {
    const s = saved.get(cls);
    const slots = trackMeetingSlots(active.startDate, {
      ...span,
      firstDayStart: s?.firstDayStart ?? "07:00",
      lastDayEnd: s?.lastDayEnd ?? "17:00",
    });
    for (const { day, start, end } of slots) {
      if (day < today) continue;
      classWants.push({
        class: cls,
        className: MEETING_CLASS_NAMES[cls],
        day,
        start,
        end,
        zone,
        timing: meetingTiming(start, end, zone),
        title: titleOf(cls, s?.title ?? ""),
        description: (s?.description ?? "").trim(),
        guests: guestsOf[cls],
      });
    }
  }
  // The Instructor Sessions switch: while off, sessions are left as they are, on the calendar or not.
  const sessionsOn = Boolean(row?.sessions);
  const sessionWanted = sessionsOn ? await sessionWants(active, today, testEmails, zone) : [];

  const classStored = await db
    .select()
    .from(bootcampMeetings)
    .where(and(eq(bootcampMeetings.bootcampId, bootcampId), gte(bootcampMeetings.day, today)))
    .limit(1000);
  const sessionStored = sessionsOn
    ? await db
        .select()
        .from(bootcampSessionMeetings)
        .where(and(eq(bootcampSessionMeetings.bootcampId, bootcampId), gte(bootcampSessionMeetings.day, today)))
        .limit(2000)
    : [];
  const classKey = (c: string | undefined, day: string) => `${c}|${day}`;
  const classWantedKeys = new Set(classWants.map((w) => classKey(w.class, w.day)));
  const sessionWantedKeys = new Set(sessionWanted.map((w) => w.sessionId));
  type Orphan = { className: string; day: string; stored: Stored; remove: () => Promise<unknown> };
  const orphans: Orphan[] = [
    ...classStored
      .filter((c) => !classWantedKeys.has(classKey(c.class, c.day)))
      .map((c) => ({
        className: MEETING_CLASS_NAMES[c.class] ?? c.class,
        day: c.day,
        stored: c,
        remove: () => db.delete(bootcampMeetings).where(eq(bootcampMeetings.id, c.id)),
      })),
    ...sessionStored
      .filter((c) => !c.sessionId || !sessionWantedKeys.has(c.sessionId))
      .map((c) => ({
        className: "Session",
        day: c.day,
        stored: c,
        remove: () => db.delete(bootcampSessionMeetings).where(eq(bootcampSessionMeetings.id, c.id)),
      })),
  ];
  const classByKey = new Map(classStored.map((c) => [classKey(c.class, c.day), c]));
  const sessionByKey = new Map(sessionStored.filter((c) => c.sessionId).map((c) => [c.sessionId!, c]));
  const units = [
    ...classWants.map((w) => ({ w, stored: classByKey.get(classKey(w.class, w.day)), store: classStore(bootcampId) })),
    ...sessionWanted.map((w) => ({ w, stored: sessionByKey.get(w.sessionId!), store: sessionStore(bootcampId) })),
  ];
  if (quietWhenOver && units.length === 0 && orphans.length === 0) {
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
  const runId = await startRun(bootcampId, actorId ? "manual" : "schedule", actorId, dryRun);
  if (!runId) return { ok: false, runId: null, error: "already_running" };

  const log = new RunLog(runId);
  const notes: string[] = [];
  const sendUpdates = row?.sendUpdates ? "all" : "none";
  try {
    const connected = await connect();
    if (!connected.ok && !dryRun) {
      await finishRun(runId, "failed", { error: connected.message });
      return { ok: false, runId, error: connected.error, detail: connected.message };
    }
    // A dry run reads nothing from Google: it compares with what the last live run stored.
    const calendar = dryRun || !connected.ok ? null : connected.calendar;
    if (dryRun && !preview) notes.push("The Google Meetings sync is in dry run, so nothing was made or changed on the calendar.");
    if (classWants.every((w) => w.guests.length === 0)) notes.push("No one in the cohort is in a class still to come.");
    if (sessionsOn && sessionWanted.length === 0) notes.push("No session still to come has anyone leading or helping.");

    let unfinished = false;
    for (const { w, stored, store } of units) {
      if (Date.now() > deadline) {
        unfinished = true;
        break;
      }
      try {
        if (!stored) {
          if (w.guests.length > 0) await createMeeting(calendar, store, w, sendUpdates, log, null);
        } else {
          await updateMeeting(calendar, store, stored, w, sendUpdates, log, (replacing) =>
            createMeeting(calendar, store, w, sendUpdates, log, replacing),
          );
        }
      } catch (err) {
        if (err instanceof GoogleError && err.revoked) {
          await log.flush();
          await finishRun(runId, "failed", { ...log.tally, notes, error: "Google no longer accepts the connected account's token." });
          return { ok: false, runId, error: "revoked", detail: err.message };
        }
        log.note({
          className: w.className,
          day: w.day,
          action: "failed",
          detail: err instanceof Error ? err.message.slice(0, 500) : "Failed",
        });
      }
    }

    for (const o of orphans) {
      try {
        if (calendar) {
          try {
            await calendar.call("DELETE", `${eventsPath}/${enc(o.stored.googleEventId)}`, { query: { sendUpdates } });
          } catch (err) {
            if (!(err instanceof GoogleError && err.gone)) throw err;
          }
          await o.remove();
        }
        log.note({ className: o.className, day: o.day, action: "cancelled", detail: o.stored.title });
      } catch (err) {
        log.note({
          className: o.className,
          day: o.day,
          action: "failed",
          detail: err instanceof Error ? err.message.slice(0, 500) : "Failed",
        });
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

/** The timed job's pass: the active bootcamp's meetings, when its Meetings tab is on. */
export async function runActiveBootcampMeetings(deadline: number): Promise<BootcampMeetingsResult | { skipped: string }> {
  const settings = await bootcampMeetingsSettings();
  if (!settings) return { skipped: "No bootcamp is active." };
  if (!settings.enabled) return { skipped: "Meetings is off for the active bootcamp." };
  return runBootcampMeetingsSync(null, deadline, { quietWhenOver: true });
}
