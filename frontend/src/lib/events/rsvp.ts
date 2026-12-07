/**
 * An event's RSVP: its form, everyone's answers, and what they add up to.
 * Every RSVP opens with whether they are coming, saved the moment they say;
 * those coming then answer the dietary checklist every RSVP asks
 * (`RSVP_DIETARY_QUESTION`) and the event's own questions. An answer to a question marked sensitive (a
 * loyalty number, a passport name) is read only at the Admin level: by an
 * Events Administrator, or someone they named at Admin on that event.
 *
 * Every RSVP shows its reader the tracks they are on, with their dates. When
 * Harness books the event's hotel, someone coming may pick the days they
 * check in and out, within the event's hotel dates.
 *
 * Someone required who says they cannot attend gives a reason, whether they
 * say so themselves or someone with Edit records it for them; someone optional
 * gives none.
 */

import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  EVENT_LIMITS,
  employees,
  eventRoster,
  eventRosterTracks,
  eventRsvpResponses,
  eventRsvpTemplates,
  eventTracks,
  events,
  type EventQuestion,
  type RosterAttendance,
} from "@/db/schema";
import { noteAudit } from "@/lib/audit-context";
import { endDate } from "@/lib/events/events";
import { INTERNATIONAL_EARLY_DAYS, isInternational, type EarlyArrival } from "@/lib/events/regions";
import { hotelWindow, trackDatesOf } from "@/lib/events/track-dates";
import { timezoneOnRecord } from "@/lib/evals/timezones";
import { keepAnswersTo, visibleQuestions, withRsvpDietary, type RsvpForm } from "@/lib/events/questions";
import type { EventRsvpSort } from "@/lib/list-specs";
import {
  DIETARY_KEYS,
  HAS_OPTIONS,
  checkAnswers,
  intakeSubmissionSchema,
  isDietaryQuestion,
  type AnswerProblem,
  type IntakeAnswers,
} from "@/lib/logistics/intake-values";
import { PAGE_SIZE, pageWindow, toPage, type ListQuery, type Page } from "@/lib/paging";
import { containsPattern, orderFor } from "@/lib/paging-sql";

export async function saveRsvpForm(
  eventId: string,
  form: RsvpForm,
): Promise<{ ok: true; updatedAt: Date } | { ok: false; error: "not_found" }> {
  const [row] = await db
    .update(events)
    .set({
      rsvpIntroduction: form.introduction,
      rsvpQuestions: form.questions,
      updatedAt: new Date(),
    })
    .where(eq(events.id, eventId))
    .returning({ name: events.name, updatedAt: events.updatedAt });
  if (!row) return { ok: false, error: "not_found" };
  noteAudit({ target: eventId, targetLabel: `RSVP for ${row.name}`, detail: { questions: form.questions.length } });
  return { ok: true, updatedAt: row.updatedAt };
}

/** Replaces the event's form with a copy of a template's; the questions are the event's own from then on. */
export async function applyTemplate(
  eventId: string,
  templateId: string,
): Promise<{ ok: true; form: RsvpForm } | { ok: false; error: "not_found" }> {
  const [template] = await db
    .select({ name: eventRsvpTemplates.name, introduction: eventRsvpTemplates.introduction, questions: eventRsvpTemplates.questions })
    .from(eventRsvpTemplates)
    .where(eq(eventRsvpTemplates.id, templateId));
  if (!template) return { ok: false, error: "not_found" };
  const [row] = await db
    .update(events)
    .set({ rsvpIntroduction: template.introduction, rsvpQuestions: template.questions, rsvpTemplateId: templateId, updatedAt: new Date() })
    .where(eq(events.id, eventId))
    .returning({ name: events.name });
  if (!row) return { ok: false, error: "not_found" };
  noteAudit({ target: eventId, targetLabel: `RSVP for ${row.name}`, detail: { template: template.name } });
  return { ok: true, form: { introduction: template.introduction, questions: template.questions } };
}

// ─── Answering ──────────────────────────────────────────────────────────────

export type MyRsvp = {
  eventId: string;
  name: string;
  location: string;
  startDate: string;
  endDate: string;
  /** The tracks they are on, in the event's order. */
  tracks: { name: string; startDate: string; endDate: string }[];
  /**
   * The first check-in and last check-out they may pick: the day before their first track (two for someone
   * international) to the day after their last, within the hotel Harness books; null if it books none, or none of it suits their tracks.
   */
  hotel: { from: string; to: string } | null;
  form: RsvpForm;
  /** Whether they are required, and so give a reason if they cannot attend. */
  required: boolean;
  attending: boolean | null;
  /** Why they cannot attend, as they last said; blank unless they declined. */
  declineReason: string;
  answers: IntakeAnswers;
  hotelArrival: string | null;
  hotelDeparture: string | null;
  /** The days an organizer set for them to check in and out, which the dates above no longer decide. */
  hotelSet: { arrival: string; departure: string } | null;
  submittedAt: Date | null;
};

/** `email`'s place on an event's roster, unless they are not on it or were taken off. */
async function rosterEntryOf(
  eventId: string,
  email: string,
): Promise<{ id: string; attendance: RosterAttendance; hotelSet: { arrival: string; departure: string } | null } | null> {
  const [row] = await db
    .select({
      id: eventRoster.id,
      attendance: eventRoster.attendance,
      arrival: eventRoster.hotelArrivalOverride,
      departure: eventRoster.hotelDepartureOverride,
    })
    .from(eventRoster)
    .where(and(eq(eventRoster.eventId, eventId), eq(eventRoster.email, email.toLowerCase()), eq(eventRoster.excluded, false)));
  if (!row) return null;
  return {
    id: row.id,
    attendance: row.attendance,
    hotelSet: row.arrival && row.departure ? { arrival: row.arrival, departure: row.departure } : null,
  };
}

/** Marks someone's place on the roster as changed now: an RSVP of theirs is a change to it. */
async function touch(rosterId: string) {
  await db
    .update(eventRoster)
    .set({ updatedAt: sql`now()` })
    .where(eq(eventRoster.id, rosterId));
}

/** A reason as saved: trimmed, and only from someone required who is not coming. */
function reasonFor(attendance: RosterAttendance, attending: boolean, reason: string | undefined): string {
  return attendance === "required" && !attending ? (reason ?? "").trim() : "";
}

/** The tracks one person on the roster is on, with their dates. */
async function tracksOfPerson(rosterId: string, eventStart: string): Promise<MyRsvp["tracks"]> {
  const rows = await db
    .select({ name: eventTracks.name, startDay: eventTracks.startDay, days: eventTracks.days })
    .from(eventRosterTracks)
    .innerJoin(eventTracks, eq(eventTracks.id, eventRosterTracks.trackId))
    .where(eq(eventRosterTracks.rosterId, rosterId))
    .orderBy(eventTracks.position, eventTracks.createdAt)
    .limit(EVENT_LIMITS.tracks);
  return rows.map((t) => ({ name: t.name, ...trackDatesOf(eventStart, t) }));
}

/** How many days before their first track `email` may check in: more for someone outside the event's region's time zones. */
async function earlyDaysFor(email: string, event: EarlyArrival & { location: string; startDate: string }): Promise<number> {
  return isInternational(await timezoneOnRecord(email), event.location, event, event.startDate) ? INTERNATIONAL_EARLY_DAYS : 1;
}

/** Someone's RSVP as they would see it, or null if they are not on the roster. */
export async function myRsvp(eventId: string, email: string): Promise<MyRsvp | null> {
  const entry = await rosterEntryOf(eventId, email);
  if (!entry) return null;
  const rosterId = entry.id;
  const [event] = await db
    .select({
      name: events.name,
      location: events.location,
      earlyArrival: events.earlyArrival,
      earlyArrivalZones: events.earlyArrivalZones,
      startDate: events.startDate,
      endDate,
      introduction: events.rsvpIntroduction,
      questions: events.rsvpQuestions,
      hotelFrom: events.hotelFrom,
      hotelTo: events.hotelTo,
    })
    .from(events)
    .where(eq(events.id, eventId));
  if (!event) return null;
  const tracks = await tracksOfPerson(rosterId, event.startDate);
  const [latest] = await db
    .select({
      attending: eventRsvpResponses.attending,
      declineReason: eventRsvpResponses.declineReason,
      answers: eventRsvpResponses.answers,
      hotelArrival: eventRsvpResponses.hotelArrival,
      hotelDeparture: eventRsvpResponses.hotelDeparture,
      submittedAt: eventRsvpResponses.submittedAt,
    })
    .from(eventRsvpResponses)
    .where(and(eq(eventRsvpResponses.eventId, eventId), eq(eventRsvpResponses.email, email.toLowerCase())))
    .orderBy(sql`${eventRsvpResponses.submittedAt} desc`)
    .limit(1);
  return {
    eventId,
    name: event.name,
    location: event.location,
    startDate: event.startDate,
    endDate: event.endDate,
    tracks,
    hotel: hotelWindow(
      event.hotelFrom && event.hotelTo ? { from: event.hotelFrom, to: event.hotelTo } : null,
      tracks,
      await earlyDaysFor(email, event),
    ),
    form: { introduction: event.introduction, questions: withRsvpDietary(event.questions) },
    required: entry.attendance === "required",
    attending: latest?.attending ?? null,
    declineReason: latest?.attending === false ? latest.declineReason : "",
    answers: latest?.answers ?? {},
    hotelArrival: latest?.hotelArrival ?? null,
    hotelDeparture: latest?.hotelDeparture ?? null,
    hotelSet: entry.hotelSet,
    submittedAt: latest?.submittedAt ?? null,
  };
}

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Why someone required cannot attend; asked of them only, and only when they are not coming. */
const declineReason = z.string().max(EVENT_LIMITS.declineReason).optional();

export const rsvpSubmissionSchema = intakeSubmissionSchema
  .extend({
    attending: z.boolean(),
    declineReason,
    /** The days they check in to and out of the hotel Harness books; both null, or left out, for no room. */
    hotelArrival: isoDay.nullable().default(null),
    hotelDeparture: isoDay.nullable().default(null),
  })
  .strict();

export type RsvpError =
  | AnswerProblem
  | { problem: "not_on_roster" }
  | { problem: "hotel_dates" }
  /** Someone required said they cannot attend without saying why. */
  | { problem: "reason_required" };

/** Whether picked hotel dates fit the person's window (`hotelWindow`): both or neither, checking out after checking in. */
function hotelDatesFit(arrival: string | null, departure: string | null, window: { from: string; to: string } | null): boolean {
  if (arrival === null && departure === null) return true;
  if (arrival === null || departure === null || !window) return false;
  return window.from <= arrival && arrival < departure && departure <= window.to;
}

/**
 * Saves `email`'s RSVP as a new row. Someone coming answers the form as it
 * stands; someone not coming answers nothing more, but says why if they are
 * required. `savedBy` is whoever with Edit saved it for them.
 */
export async function saveRsvp(
  eventId: string,
  email: string,
  input: z.input<typeof rsvpSubmissionSchema>,
  savedBy: string | null = null,
): Promise<{ ok: true } | { ok: false; error: RsvpError }> {
  const address = email.toLowerCase();
  noteAudit({ target: eventId, targetLabel: `RSVP of ${address}`, detail: { attending: input.attending } });
  const entry = await rosterEntryOf(eventId, address);
  if (!entry) return { ok: false, error: { problem: "not_on_roster" } };
  const reason = reasonFor(entry.attendance, input.attending, input.declineReason);
  if (entry.attendance === "required" && !input.attending && !reason) return { ok: false, error: { problem: "reason_required" } };
  const [event] = await db
    .select({
      questions: events.rsvpQuestions,
      location: events.location,
      earlyArrival: events.earlyArrival,
      earlyArrivalZones: events.earlyArrivalZones,
      startDate: events.startDate,
      hotelFrom: events.hotelFrom,
      hotelTo: events.hotelTo,
    })
    .from(events)
    .where(eq(events.id, eventId));
  if (!event) return { ok: false, error: { problem: "not_on_roster" } };
  let answers: IntakeAnswers = {};
  let hotel = { hotelArrival: null as string | null, hotelDeparture: null as string | null };
  if (input.attending) {
    const checked = checkAnswers({ introduction: "", questions: withRsvpDietary(event.questions) }, input.answers);
    if (!checked.ok) return { ok: false, error: checked.error };
    answers = checked.answers;
    hotel = { hotelArrival: input.hotelArrival ?? null, hotelDeparture: input.hotelDeparture ?? null };
    const window = hotelWindow(
      event.hotelFrom && event.hotelTo ? { from: event.hotelFrom, to: event.hotelTo } : null,
      await tracksOfPerson(entry.id, event.startDate),
      await earlyDaysFor(address, event),
    );
    if (!hotelDatesFit(hotel.hotelArrival, hotel.hotelDeparture, window)) return { ok: false, error: { problem: "hotel_dates" } };
  }
  await db
    .insert(eventRsvpResponses)
    .values({ eventId, email: address, attending: input.attending, declineReason: reason, answers, ...hotel, savedBy });
  await touch(entry.id);
  return { ok: true };
}

export const attendanceSchema = z.object({ attending: z.boolean(), declineReason }).strict();

/**
 * Saves only whether `email` is coming, the moment they say so on the form, before they answer the rest:
 * a new row keeping the answers they last saved, which the form then goes on to fill in. Someone not
 * coming keeps none, and gives `declineReason` if they are required.
 */
export async function saveAttendance(
  eventId: string,
  email: string,
  attending: boolean,
  declineReason?: string,
): Promise<{ ok: true } | { ok: false; error: { problem: "not_on_roster" } | { problem: "reason_required" } }> {
  const address = email.toLowerCase();
  noteAudit({ target: eventId, targetLabel: `RSVP of ${address}`, detail: { attending, answersKept: attending } });
  const entry = await rosterEntryOf(eventId, address);
  if (!entry) return { ok: false, error: { problem: "not_on_roster" } };
  const reason = reasonFor(entry.attendance, attending, declineReason);
  if (entry.attendance === "required" && !attending && !reason) return { ok: false, error: { problem: "reason_required" } };
  const [event] = await db.select({ id: events.id }).from(events).where(eq(events.id, eventId));
  if (!event) return { ok: false, error: { problem: "not_on_roster" } };
  const [latest] = await db
    .select({
      answers: eventRsvpResponses.answers,
      hotelArrival: eventRsvpResponses.hotelArrival,
      hotelDeparture: eventRsvpResponses.hotelDeparture,
    })
    .from(eventRsvpResponses)
    .where(and(eq(eventRsvpResponses.eventId, eventId), eq(eventRsvpResponses.email, address)))
    .orderBy(sql`${eventRsvpResponses.submittedAt} desc`)
    .limit(1);
  await db.insert(eventRsvpResponses).values({
    eventId,
    email: address,
    attending,
    declineReason: reason,
    answers: attending ? (latest?.answers ?? {}) : {},
    hotelArrival: attending ? (latest?.hotelArrival ?? null) : null,
    hotelDeparture: attending ? (latest?.hotelDeparture ?? null) : null,
  });
  await touch(entry.id);
  return { ok: true };
}

// ─── Reading everyone's ─────────────────────────────────────────────────────

export type RsvpRow = {
  email: string;
  name: string;
  attending: boolean;
  /** Why someone required cannot attend; blank for anyone else. */
  declineReason: string;
  /** Only the answers the reader may see. */
  answers: IntakeAnswers;
  /** The days they check in to and out of the hotel; null for no room picked. */
  hotelArrival: string | null;
  hotelDeparture: string | null;
  submittedAt: Date;
};

const SORT = {
  submittedAt: sql`x.submitted_at`,
  name: sql`lower(x.name)`,
  attending: sql`x.attending`,
} as const;

/** Each person's latest RSVP and who they are, as SQL rows `x`. */
const latestRsvps = (eventId: string) => sql`
  select distinct on (v.email) v.email, v.attending, v.decline_reason, v.answers, v.hotel_arrival::text as hotel_arrival, v.hotel_departure::text as hotel_departure, v.submitted_at,
         coalesce(
           (select nullif(e.full_name, '') from ${employees} e where e.email = v.email order by e.active desc limit 1),
           (select nullif(trim(r.first_name || ' ' || r.last_name), '') from ${eventRoster} r where r.event_id = v.event_id and r.email = v.email),
           v.email) as name
    from ${eventRsvpResponses} v
   where v.event_id = ${eventId}
   order by v.email, v.submitted_at desc`;

/** The answers `questions` allows: a sensitive question's are left out for anyone below Admin. */
function keepVisible(answers: IntakeAnswers, questions: EventQuestion[]): IntakeAnswers {
  return keepAnswersTo(answers, questions);
}

/** One page of everyone's latest RSVP. `attending` narrows to those coming or not. */
export async function listRsvps(
  eventId: string,
  query: ListQuery<EventRsvpSort>,
  seesSensitive: boolean,
  attending: boolean | null = null,
): Promise<Page<RsvpRow>> {
  const [event] = await db.select({ questions: events.rsvpQuestions }).from(events).where(eq(events.id, eventId));
  const questions = visibleQuestions(withRsvpDietary(event?.questions ?? []), seesSensitive);
  const { limit, offset } = pageWindow(query.page);
  const pattern = query.q ? containsPattern(query.q) : null;
  const { rows } = await db.execute<{
    email: string;
    name: string;
    attending: boolean;
    decline_reason: string;
    answers: IntakeAnswers;
    hotel_arrival: string | null;
    hotel_departure: string | null;
    submitted_at: string | Date;
  }>(sql`
    select * from (${latestRsvps(eventId)}) x
     where true
       ${attending === null ? sql`` : sql`and x.attending = ${attending}`}
       ${pattern ? sql`and (x.name ilike ${pattern} or x.email ilike ${pattern})` : sql``}
     order by ${sql.join(orderFor(SORT[query.sort], query.dir, sql`lower(x.name)`, sql`x.email`), sql`, `)}
     limit ${limit} offset ${offset}`);
  return toPage(
    rows.map((r) => ({
      email: r.email,
      name: r.name,
      attending: r.attending,
      declineReason: r.attending ? "" : r.decline_reason,
      answers: keepVisible(r.answers, questions),
      hotelArrival: r.hotel_arrival,
      hotelDeparture: r.hotel_departure,
      submittedAt: new Date(r.submitted_at),
    })),
    query.page,
  );
}

export type QuestionSummary = {
  id: string;
  title: string;
  kind: EventQuestion["kind"];
  /** How many coming answered it. */
  answered: number;
  /**
   * For a list question, how many picked each option, the options in order and then anything written in. On the
   * dietary checklist, only the needs someone has, each with how many marked it Critical, and "Other" as what was written.
   */
  options: { option: string; count: number; critical?: number }[];
};

export type RsvpSummary = {
  /** On the roster, not taken off and not left. */
  invited: number;
  responded: number;
  attending: number;
  declined: number;
  questions: QuestionSummary[];
};

/** What the RSVPs add up to, question by question, without the sensitive ones below Admin. */
export async function rsvpSummary(eventId: string, seesSensitive: boolean): Promise<RsvpSummary | null> {
  const [event] = await db.select({ questions: events.rsvpQuestions }).from(events).where(eq(events.id, eventId));
  if (!event) return null;
  const questions = visibleQuestions(withRsvpDietary(event.questions), seesSensitive);
  const { rows: totals } = await db.execute<Omit<RsvpSummary, "questions">>(sql`
    select (select count(*)::int from ${eventRoster} r where r.event_id = ${eventId} and not r.excluded and not r."left") as invited,
           count(*)::int as responded,
           count(*) filter (where x.attending)::int as attending,
           count(*) filter (where not x.attending)::int as declined
      from (${latestRsvps(eventId)}) x`);
  const summaries = await Promise.all(
    questions.map(async (q): Promise<QuestionSummary> => {
      if (isDietaryQuestion(q)) return dietarySummary(eventId, q);
      const { rows } = await db.execute<{ option: string; count: number }>(sql`
        select a.option, count(*)::int as count
          from (${latestRsvps(eventId)}) x
          cross join lateral (
            select jsonb_array_elements_text(case jsonb_typeof(x.answers -> ${q.id})
                     when 'array' then x.answers -> ${q.id}
                     when 'string' then jsonb_build_array(x.answers -> ${q.id})
                     else '[]'::jsonb end) as option) a
         where x.attending
         group by a.option
         order by count(*) desc
         limit ${PAGE_SIZE}`);
      const { rows: answered } = await db.execute<{ n: number }>(sql`
        select count(*)::int as n from (${latestRsvps(eventId)}) x where x.attending and x.answers ? ${q.id}`);
      const order = new Map(q.options.map((o, i) => [o, i]));
      const options = HAS_OPTIONS.has(q.kind)
        ? [
            ...q.options.map((o) => ({ option: o, count: rows.find((r) => r.option === o)?.count ?? 0 })),
            ...rows.filter((r) => !order.has(r.option)),
          ]
        : [];
      return { id: q.id, title: q.title, kind: q.kind, answered: answered[0]?.n ?? 0, options };
    }),
  );
  return { ...totals[0]!, questions: summaries };
}

/**
 * The dietary checklist's tally among those coming: each need someone has, in the checklist's order, with how
 * many marked it Critical; what was written in for "Other" stands in its place, one row each.
 */
async function dietarySummary(eventId: string, q: EventQuestion): Promise<QuestionSummary> {
  const { rows } = await db.execute<{ option: string; count: number; critical: number }>(sql`
    select a.option, count(*)::int as count,
           count(*) filter (where coalesce(x.answers -> ${DIETARY_KEYS.critical}, '[]'::jsonb) ? a.option)::int as critical
      from (${latestRsvps(eventId)}) x
      cross join lateral jsonb_array_elements_text(
             case jsonb_typeof(x.answers -> ${DIETARY_KEYS.restrictions}) when 'array' then x.answers -> ${DIETARY_KEYS.restrictions} else '[]'::jsonb end
           ) as a(option)
     where x.attending
     group by a.option`);
  const { rows: written } = await db.execute<{ option: string; count: number; critical: number }>(sql`
    select x.answers ->> ${DIETARY_KEYS.other} as option, count(*)::int as count,
           count(*) filter (where coalesce(x.answers -> ${DIETARY_KEYS.critical}, '[]'::jsonb) ? 'Other')::int as critical
      from (${latestRsvps(eventId)}) x
     where x.attending and x.answers ? ${DIETARY_KEYS.other}
     group by 1
     order by count(*) desc
     limit ${PAGE_SIZE}`);
  const { rows: answered } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from (${latestRsvps(eventId)}) x where x.attending and x.answers ? ${q.id}`);
  const options = [
    ...q.options
      .filter((o) => o !== "Other")
      .flatMap((o) => {
        const row = rows.find((r) => r.option === o);
        return row ? [{ option: o, count: row.count, critical: row.critical }] : [];
      }),
    ...written.map((w) => ({ option: `Other: ${w.option}`, count: w.count, critical: w.critical })),
  ];
  return { id: q.id, title: "Dietary needs", kind: q.kind, answered: answered[0]?.n ?? 0, options };
}
