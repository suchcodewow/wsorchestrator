/**
 * The schedule API, once for every kind of schedule. A bootcamp's routes under
 * `/api/scheduler/bootcamps/{id}/…` and an event's under `/api/events/{id}/…`
 * each hand their request straight here with their kind; nothing about
 * reading, laying out, staffing, commenting on or surveying a schedule is
 * written twice.
 *
 * What differs by kind is only who may open it (`openSchedule`) and the shape
 * of a track: a bootcamp's four fixed tracks, an event's own by id. Each
 * handler gates first, so a caller who may not open the schedule learns
 * nothing about it, then reads the body, then acts through the engine in
 * `schedule.ts` on the schedule's `ScheduleOwner`.
 */

import "server-only";

import { NextResponse } from "next/server";
import { z } from "zod";
import { BOOTCAMP_LIMITS, EVENT_LIMITS, SCHEDULE_LIMITS, SCHEDULE_TRACKS } from "@/db/schema";
import type { Caller } from "@/lib/api-auth";
import { noteAudit } from "@/lib/audit-context";
import { requireEventLevel } from "@/lib/events/route-gate";
import { eventLayoutSchema, eventSessionInputSchema, eventSessionPatchSchema, loadEventSchedule } from "@/lib/events/schedule";
import { SESSION_COMMENT_LIST } from "@/lib/list-specs";
import { appBase } from "@/lib/oauth-callback";
import { parseListQuery } from "@/lib/paging";
import { addOwnedComment, commentInputSchema, deleteComment, listComments } from "@/lib/scheduler/comments";
import { requireBootcampEditor, requireBootcampReader } from "@/lib/scheduler/route-gate";
import {
  LAYOUT_STATUS_FOR,
  SESSION_STATUS_FOR,
  createOwnedSession,
  deleteOwnedSession,
  getOwnedSession,
  layoutSchema,
  loadSchedule,
  ownerClashesOf,
  saveOwnedLayout,
  sessionInputSchema,
  sessionOnSchedule,
  sessionPatchSchema,
  updateOwnedSession,
  type Instructor,
  type ScheduleOwner,
} from "@/lib/scheduler/schedule";
import { availabilityOn, openOwner, type ScheduleKind } from "@/lib/scheduler/schedules";
import { assignEventDaySurveys, eventSurveyDays, eventSurveyInputSchema, unassignEventDaySurveys } from "@/lib/surveys/event-surveys";
import { announceDaySurveys, announceSuperlatives } from "@/lib/surveys/survey-slack";
import { SEND_STATUS_FOR, sendSuperlativesTo, superlativeStatusOf, unassignSuperlativesOf } from "@/lib/surveys/superlatives";
import { ASSIGN_STATUS_FOR, assignDaySurveys, assignSurveysSchema, surveyDays, unassignDaySurveys } from "@/lib/surveys/surveys";

export type { ScheduleKind };

type Params = { params: Promise<{ id: string }> };
type SessionParams = { params: Promise<{ id: string; sessionId: string }> };
type CommentParams = { params: Promise<{ id: string; sessionId: string; commentId: string }> };

const idSchema = z.string().uuid();
const notFound = () => NextResponse.json({ error: "not_found" }, { status: 404 });
const invalid = () => NextResponse.json({ error: "invalid" }, { status: 400 });

/** A schedule the caller has opened: who they are, the schedule, and who may run its sessions. */
type Opened = { kind: ScheduleKind; id: string; user: Caller; owner: ScheduleOwner; pool: () => Promise<Instructor[]> };

/**
 * The caller and the schedule, or the answer that stops them. A bootcamp is
 * read by anyone who can see the scheduler and reaches it, and changed by a
 * Training administrator or Edit on its Additional Staff; an event by View
 * and Edit on it. Then 404 for a schedule that is not there.
 */
async function openSchedule(
  req: Request,
  kind: ScheduleKind,
  rawId: string,
  need: "read" | "edit",
): Promise<{ error: NextResponse; opened: null } | { error: null; opened: Opened }> {
  let user: Caller;
  if (kind === "bootcamp") {
    const gate = need === "edit" ? await requireBootcampEditor(req, rawId) : await requireBootcampReader(req, rawId);
    if (gate.error) return { error: gate.error, opened: null };
    user = gate.user;
  } else {
    const gate = await requireEventLevel(req, rawId, need === "edit" ? "edit" : "view");
    if (gate.error) return { error: gate.error, opened: null };
    user = gate.user;
  }
  const open = idSchema.safeParse(rawId).success ? await openOwner({ kind, id: rawId }) : null;
  if (!open) return { error: notFound(), opened: null };
  return { error: null, opened: { kind, id: open.owner.id, user, owner: open.owner, pool: open.pool } };
}

/** What a body must look like on each kind: a bootcamp's tracks are its four, an event's its own ids. */
const SHAPES = {
  bootcamp: {
    input: sessionInputSchema,
    patch: sessionPatchSchema,
    layout: layoutSchema,
    track: z.enum(SCHEDULE_TRACKS),
    days: BOOTCAMP_LIMITS.maxDays,
  },
  event: {
    input: eventSessionInputSchema,
    patch: eventSessionPatchSchema,
    layout: eventLayoutSchema,
    track: z.string().uuid(),
    days: EVENT_LIMITS.trackDays,
  },
} as const;

const body = (req: Request) => req.json().catch(() => null);

/** The session id, if it is a well-formed one on the schedule. */
async function sessionOn(opened: Opened, sessionId: string): Promise<string | null> {
  if (!idSchema.safeParse(sessionId).success) return null;
  return (await sessionOnSchedule(opened.owner, sessionId)) ? sessionId : null;
}

// ─── The schedule ───────────────────────────────────────────────────────────

/** GET …/schedule: the whole schedule, as its page draws it. */
export async function getSchedule(req: Request, { params }: Params, kind: ScheduleKind) {
  const { error, opened } = await openSchedule(req, kind, (await params).id, "read");
  if (error) return error;
  const schedule = kind === "bootcamp" ? await loadSchedule(opened.id) : await loadEventSchedule(opened.id);
  return schedule ? NextResponse.json(schedule) : notFound();
}

/** PUT …/schedule/layout: where every session of some days sits. */
export async function putLayout(req: Request, { params }: Params, kind: ScheduleKind) {
  const { error, opened } = await openSchedule(req, kind, (await params).id, "edit");
  if (error) return error;
  const parsed = SHAPES[kind].layout.safeParse(await body(req));
  if (!parsed.success) return invalid();
  const result = await saveOwnedLayout(opened.owner, parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: LAYOUT_STATUS_FOR[result.error] });
  return NextResponse.json({ ok: true });
}

/** GET …/availability: who and which rooms are busy during a stretch of one track-day, on every track and every other schedule. */
export async function getAvailability(req: Request, { params }: Params, kind: ScheduleKind) {
  const { error, opened } = await openSchedule(req, kind, (await params).id, "read");
  if (error) return error;
  const slot = z
    .object({
      // A bootcamp's tracks all start on its day 1, so it needs none; an event's day is of one of its tracks.
      track: kind === "event" ? SHAPES.event.track : z.string().optional(),
      day: z.coerce.number().int().min(1).max(SHAPES[kind].days),
      /** Minutes after midnight. */
      start: z.coerce
        .number()
        .int()
        .min(0)
        .max(24 * 60),
      minutes: z.coerce.number().int().min(SCHEDULE_LIMITS.slot).max(SCHEDULE_LIMITS.maxMinutes),
      /** A session to leave out: the one being edited. */
      exclude: z.string().uuid().optional(),
    })
    .safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!slot.success) return invalid();
  const { track, day, start, minutes, exclude } = slot.data;
  const busy = await availabilityOn(opened, { track: kind === "event" ? track : undefined, day, start, minutes, excludeId: exclude });
  if (!busy) return notFound();
  return NextResponse.json({ day, start, end: start + minutes, ...busy });
}

// ─── Sessions ───────────────────────────────────────────────────────────────

function sessionFailure(result: { error: keyof typeof SESSION_STATUS_FOR; email?: string; clashes?: unknown }) {
  const { error, email, clashes } = result;
  return NextResponse.json({ error, email, clashes }, { status: SESSION_STATUS_FOR[error] });
}

/** POST …/sessions: a new session on one track-day. */
export async function postSession(req: Request, { params }: Params, kind: ScheduleKind) {
  const { error, opened } = await openSchedule(req, kind, (await params).id, "edit");
  if (error) return error;
  const parsed = SHAPES[kind].input.safeParse(await body(req));
  if (!parsed.success) return invalid();
  // An event's sessions are scored on nothing.
  const input = kind === "event" ? { ...parsed.data, assessmentId: null } : (parsed.data as z.infer<typeof sessionInputSchema>);
  const result = await createOwnedSession(opened.user.id, opened.owner, await opened.pool(), input);
  return result.ok ? NextResponse.json(result.session, { status: 201 }) : sessionFailure(result);
}

/** GET …/sessions/{sessionId}: one session, with what it clashes with. */
export async function getSession(req: Request, { params }: SessionParams, kind: ScheduleKind) {
  const { id, sessionId } = await params;
  const { error, opened } = await openSchedule(req, kind, id, "read");
  if (error) return error;
  const session = idSchema.safeParse(sessionId).success ? await getOwnedSession(opened.owner, sessionId) : null;
  if (!session) return notFound();
  return NextResponse.json({ ...session, clashes: await ownerClashesOf(opened.owner, session) });
}

/** PATCH …/sessions/{sessionId}: a change to one session. */
export async function patchSession(req: Request, { params }: SessionParams, kind: ScheduleKind) {
  const { id, sessionId } = await params;
  const { error, opened } = await openSchedule(req, kind, id, "edit");
  if (error) return error;
  if (!idSchema.safeParse(sessionId).success) return notFound();
  const parsed = SHAPES[kind].patch.safeParse(await body(req));
  if (!parsed.success) return invalid();
  const result = await updateOwnedSession(opened.owner, await opened.pool(), sessionId, parsed.data);
  return result.ok ? NextResponse.json(result.session) : sessionFailure(result);
}

/** DELETE …/sessions/{sessionId}: removes one session; nothing else moves. */
export async function deleteSession(req: Request, { params }: SessionParams, kind: ScheduleKind) {
  const { id, sessionId } = await params;
  const { error, opened } = await openSchedule(req, kind, id, "edit");
  if (error) return error;
  if (!idSchema.safeParse(sessionId).success) return notFound();
  const result = await deleteOwnedSession(opened.owner, sessionId);
  return result.ok ? NextResponse.json({ ok: true }) : notFound();
}

// ─── Comments ───────────────────────────────────────────────────────────────

/** GET …/sessions/{sessionId}/comments: a page of a session's comments, newest first. */
export async function getComments(req: Request, { params }: SessionParams, kind: ScheduleKind) {
  const { id, sessionId } = await params;
  const { error, opened } = await openSchedule(req, kind, id, "read");
  if (error) return error;
  const session = await sessionOn(opened, sessionId);
  if (!session) return notFound();
  const { rows, page, hasMore } = await listComments(session, parseListQuery(new URL(req.url).searchParams, SESSION_COMMENT_LIST));
  return NextResponse.json({ comments: rows, page, hasMore });
}

/** POST …/sessions/{sessionId}/comments: a comment, which can tag the schedule's people with "@". */
export async function postComment(req: Request, { params }: SessionParams, kind: ScheduleKind) {
  const { id, sessionId } = await params;
  const { error, opened } = await openSchedule(req, kind, id, "edit");
  if (error) return error;
  const session = await sessionOn(opened, sessionId);
  if (!session) return notFound();
  const parsed = commentInputSchema.safeParse(await body(req));
  if (!parsed.success) return invalid();
  const result = await addOwnedComment(opened.user.id, opened.owner, opened.pool, session, parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error, email: result.email }, { status: 400 });
  return NextResponse.json(result.comment, { status: 201 });
}

/** DELETE …/sessions/{sessionId}/comments/{commentId}: its author removes a comment. */
export async function deleteSessionComment(req: Request, { params }: CommentParams, kind: ScheduleKind) {
  const { id, sessionId, commentId } = await params;
  const { error, opened } = await openSchedule(req, kind, id, "edit");
  if (error) return error;
  const session = await sessionOn(opened, sessionId);
  if (!session || !idSchema.safeParse(commentId).success) return notFound();
  const result = await deleteComment(opened.user.id, session, commentId);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.error === "not_found" ? 404 : 403 });
  return NextResponse.json({ ok: true });
}

// ─── Surveys and superlatives ───────────────────────────────────────────────

const daysOf = (opened: Opened) => (opened.kind === "bootcamp" ? surveyDays(opened.id) : eventSurveyDays(opened.id));

/** GET …/surveys: which track-days have their surveys out. */
export async function getSurveys(req: Request, { params }: Params, kind: ScheduleKind) {
  const { error, opened } = await openSchedule(req, kind, (await params).id, "read");
  if (error) return error;
  return NextResponse.json({ days: await daysOf(opened) });
}

/**
 * POST …/surveys: sends a track-day's surveys. A bootcamp's go to its class,
 * one for each group it teaches, and the press that first sends them
 * announces them in the class's cohort Slack channel; an event's go to
 * everyone on the roster attending the track.
 */
export async function postSurveys(req: Request, { params }: Params, kind: ScheduleKind) {
  const { error, opened } = await openSchedule(req, kind, (await params).id, "edit");
  if (error) return error;
  const raw = await body(req);
  if (kind === "bootcamp") {
    const input = assignSurveysSchema.safeParse(raw);
    if (!input.success) return invalid();
    const result = await assignDaySurveys(opened.user.id, opened.id, input.data.track, input.data.day);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: ASSIGN_STATUS_FOR[result.error] });
    // Only the press that first sends a day's survey announces it, so repeating one does not ping the channel again.
    const slack = result.value.some((v) => v.created && v.sent > 0)
      ? await announceDaySurveys(opened.id, input.data.track, input.data.day, `${appBase(req)}/intake`)
      : null;
    if (slack) noteAudit({ detail: { slack } });
    return NextResponse.json({ surveys: result.value, slack, days: await daysOf(opened) });
  }
  const input = eventSurveyInputSchema.safeParse(raw);
  if (!input.success) return invalid();
  const result = await assignEventDaySurveys(opened.user.id, opened.id, input.data.track, input.data.day);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: ASSIGN_STATUS_FOR[result.error] });
  return NextResponse.json({ surveys: [result.value], slack: null, days: await daysOf(opened) });
}

/** DELETE …/surveys: takes a track-day's surveys back, keeping every answer. */
export async function deleteSurveys(req: Request, { params }: Params, kind: ScheduleKind) {
  const { error, opened } = await openSchedule(req, kind, (await params).id, "edit");
  if (error) return error;
  const raw = await body(req);
  const input = (kind === "bootcamp" ? assignSurveysSchema : eventSurveyInputSchema).safeParse(raw);
  if (!input.success) return invalid();
  const result =
    kind === "bootcamp"
      ? await unassignDaySurveys(opened.id, input.data.track as z.infer<typeof assignSurveysSchema>["track"], input.data.day)
      : await unassignEventDaySurveys(opened.id, input.data.track, input.data.day);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: ASSIGN_STATUS_FOR[result.error] });
  return NextResponse.json({ ...result.value, days: await daysOf(opened) });
}

/** GET …/superlatives: whether the superlatives are out, and how many have voted. */
export async function getSuperlatives(req: Request, { params }: Params, kind: ScheduleKind) {
  const { error, opened } = await openSchedule(req, kind, (await params).id, "read");
  if (error) return error;
  return NextResponse.json({ status: await superlativeStatusOf(opened) });
}

/** POST …/superlatives: sends the superlatives; a bootcamp's first send is announced in its class's channel. */
export async function postSuperlatives(req: Request, { params }: Params, kind: ScheduleKind) {
  const { error, opened } = await openSchedule(req, kind, (await params).id, "edit");
  if (error) return error;
  const result = await sendSuperlativesTo(opened.user.id, opened);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: SEND_STATUS_FOR[result.error] });
  // Only the press that first sends it announces it, so sending to latecomers does not ping the channel again.
  const slack =
    kind === "bootcamp" && result.value.created && result.value.sent > 0
      ? await announceSuperlatives(opened.id, `${appBase(req)}/intake`)
      : null;
  if (slack) noteAudit({ detail: { slack } });
  return NextResponse.json({ survey: result.value, slack, status: await superlativeStatusOf(opened) });
}

/** DELETE …/superlatives: takes the superlatives back, keeping every vote. */
export async function deleteSuperlatives(req: Request, { params }: Params, kind: ScheduleKind) {
  const { error, opened } = await openSchedule(req, kind, (await params).id, "edit");
  if (error) return error;
  const result = await unassignSuperlativesOf(opened);
  if (!result.ok) return notFound();
  return NextResponse.json({ ...result.value, status: await superlativeStatusOf(opened) });
}
