/**
 * Any schedule by kind and id: a bootcamp's or an event's, opened as the
 * `ScheduleOwner` the engine in `schedule.ts` works on, with who may run its
 * sessions. Everything that acts on a schedule without caring which kind it
 * is goes through here: the routes in `schedule-routes.ts`, and the tests.
 */

import "server-only";
import { COPY_ALL, type CopyParts } from "./copy-parts";

import { and, sql } from "drizzle-orm";
import type { z } from "zod";
import { db } from "@/db";
import { eventInstructorPool, eventOwner, eventSessionPatchSchema, scheduleEvent } from "@/lib/events/schedule";
import {
  bootcampOwner,
  copyOwnedSchedule,
  copySources,
  createOwnedSession,
  deleteOwnedSession,
  getOwnedSession,
  instructorPool,
  ownerAvailability,
  ownerClashesOf,
  saveOwnedLayout,
  scheduleBootcamp,
  scheduleDayOf,
  sessionPatchSchema,
  updateOwnedSession,
  type CopySource,
  type FillError,
  type FillSummary,
  type Instructor,
  type LayoutError,
  type OwnedLayout,
  type OwnedSessionInput,
  type ScheduleOwner,
  type SessionFailure,
  type SessionRow,
} from "@/lib/scheduler/schedule";
import { events, scheduleSessions, type ScheduleTrack } from "@/db/schema";
import { TRACK_LABELS, type Clash } from "@/lib/scheduler/timeline";

export type ScheduleKind = "bootcamp" | "event";
export type ScheduleRef = { kind: ScheduleKind; id: string };

/** A schedule, ready to act on: the engine's view of it, who may run its sessions, and what its tracks are called. */
export type OpenSchedule = {
  ref: ScheduleRef;
  owner: ScheduleOwner;
  pool: () => Promise<Instructor[]>;
  /** "SE Bootcamp", or an event track's name. */
  trackLabel: (track: string) => string;
};

/** A bootcamp or an event as a string id or a reference; a bare id is a bootcamp's, as every caller before events meant. */
export const refOf = (ref: ScheduleRef | string): ScheduleRef => (typeof ref === "string" ? { kind: "bootcamp", id: ref } : ref);

/** The schedule `ref` names, or null when there is none. */
export async function openOwner(ref: ScheduleRef): Promise<OpenSchedule | null> {
  if (ref.kind === "bootcamp") {
    const bootcamp = await scheduleBootcamp(ref.id);
    if (!bootcamp) return null;
    return {
      ref,
      owner: bootcampOwner(bootcamp),
      pool: () => instructorPool(bootcamp.id),
      trackLabel: (t) => TRACK_LABELS[t as ScheduleTrack] ?? "Track",
    };
  }
  const event = await scheduleEvent(ref.id);
  if (!event) return null;
  const names = new Map(event.tracks.map((t) => [t.id, t.name]));
  return { ref, owner: eventOwner(event), pool: () => eventInstructorPool(event.id), trackLabel: (t) => names.get(t) ?? "Track" };
}

const notFound = { ok: false as const, error: "not_found" as const };

/** Adds a session to schedule `ref`; see `createOwnedSession`. A session given no assessment has none. */
export async function createSessionOn(
  actorId: string,
  ref: ScheduleRef,
  input: Omit<OwnedSessionInput, "assessmentId"> & { assessmentId?: string | null },
): Promise<{ ok: true; session: SessionRow } | SessionFailure> {
  const open = await openOwner(ref);
  return open
    ? createOwnedSession(actorId, open.owner, await open.pool(), { ...input, assessmentId: input.assessmentId ?? null })
    : notFound;
}

/** Changes a session of schedule `ref`; see `updateOwnedSession`. */
export async function updateSessionOn(
  ref: ScheduleRef,
  sessionId: string,
  patch: z.infer<typeof sessionPatchSchema> | z.infer<typeof eventSessionPatchSchema>,
): Promise<{ ok: true; session: SessionRow } | SessionFailure> {
  const open = await openOwner(ref);
  return open ? updateOwnedSession(open.owner, await open.pool(), sessionId, patch) : notFound;
}

/** Removes a session of schedule `ref`; nothing else moves. */
export async function deleteSessionOn(ref: ScheduleRef, sessionId: string): Promise<{ ok: true } | { ok: false; error: "not_found" }> {
  const open = await openOwner(ref);
  return open ? deleteOwnedSession(open.owner, sessionId) : notFound;
}

/** Saves where every session of some days of schedule `ref` sits; see `saveOwnedLayout`. */
export async function saveLayoutOn(ref: ScheduleRef, input: OwnedLayout): Promise<{ ok: true } | { ok: false; error: LayoutError }> {
  const open = await openOwner(ref);
  return open ? saveOwnedLayout(open.owner, input) : notFound;
}

/** One session of schedule `ref` with what it clashes with, or null. */
export async function sessionWithClashesOn(ref: ScheduleRef, sessionId: string): Promise<(SessionRow & { clashes: Clash[] }) | null> {
  const open = await openOwner(ref);
  const session = open ? await getOwnedSession(open.owner, sessionId) : null;
  if (!open || !session) return null;
  return { ...session, clashes: await ownerClashesOf(open.owner, session) };
}

/**
 * Who and which rooms are busy on day `day` of `track` from `start` for
 * `minutes`, on every track of schedule `ref` running then and every other
 * schedule; null when there is no such schedule or track. A bootcamp's
 * tracks all start on its day 1, so its `track` may be left out.
 */
export async function availabilityOn(
  ref: ScheduleRef,
  slot: { track?: string; day: number; start: number; minutes: number; excludeId?: string },
): Promise<{ people: Record<string, Clash[]>; rooms: Record<string, Clash[]> } | null> {
  const open = await openOwner(ref);
  if (!open) return null;
  if (slot.track !== undefined && !open.owner.tracks.some((t) => t.key === slot.track)) return null;
  if (slot.track === undefined && ref.kind === "event") return null;
  const day = slot.track === undefined ? slot.day : scheduleDayOf(open.owner, slot.track, slot.day);
  return ownerAvailability(open.owner, { day, start: slot.start, minutes: slot.minutes, excludeId: slot.excludeId });
}

/** Fills schedule `ref` from `sourceId`, a schedule of the same kind; see `copyOwnedSchedule`. */
export async function copyScheduleOn(
  actorId: string,
  ref: ScheduleRef,
  sourceId: string,
  replace: boolean,
  parts: CopyParts = COPY_ALL,
): Promise<{ ok: true; summary: FillSummary } | { ok: false; error: FillError }> {
  if (sourceId === ref.id) return { ok: false, error: "same_bootcamp" };
  const [target, source] = await Promise.all([openOwner(ref), openOwner({ kind: ref.kind, id: sourceId })]);
  if (!target || !source) return { ok: false, error: "not_found" };
  return copyOwnedSchedule(actorId, target, source, replace, parts);
}

/** The latest schedules of `ref`'s kind with sessions to start from, leaving out `ref` itself. */
export async function copySourcesOn(ref: ScheduleRef): Promise<CopySource[]> {
  if (ref.kind === "bootcamp") return copySources(ref.id);
  const count = sql<number>`(select count(*)::int from ${scheduleSessions} s where s.event_id = ${events}.id)`;
  return db
    .select({ id: events.id, startDate: events.startDate, sessions: count, name: events.name })
    .from(events)
    .where(and(sql`${events}.id <> ${ref.id}`, sql`${count} > 0`))
    .orderBy(sql`${events.startDate} desc`)
    .limit(20);
}
