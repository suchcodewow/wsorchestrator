/**
 * Any schedule by kind and id: a bootcamp's or an event's, opened as the
 * `ScheduleOwner` the engine in `schedule.ts` works on, with who may run its
 * sessions. Everything that acts on a schedule without caring which kind it
 * is goes through here: the routes in `schedule-routes.ts`, and the tests.
 */

import "server-only";

import type { z } from "zod";
import { eventInstructorPool, eventOwner, eventSessionPatchSchema, scheduleEvent } from "@/lib/events/schedule";
import {
  bootcampOwner,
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
  type Instructor,
  type LayoutError,
  type OwnedLayout,
  type OwnedSessionInput,
  type ScheduleOwner,
  type SessionFailure,
  type SessionRow,
} from "@/lib/scheduler/schedule";
import type { Clash } from "@/lib/scheduler/timeline";

export type ScheduleKind = "bootcamp" | "event";
export type ScheduleRef = { kind: ScheduleKind; id: string };

/** A schedule, ready to act on: the engine's view of it, and who may run its sessions. */
export type OpenSchedule = { ref: ScheduleRef; owner: ScheduleOwner; pool: () => Promise<Instructor[]> };

/** The schedule `ref` names, or null when there is none. */
export async function openOwner(ref: ScheduleRef): Promise<OpenSchedule | null> {
  if (ref.kind === "bootcamp") {
    const bootcamp = await scheduleBootcamp(ref.id);
    return bootcamp ? { ref, owner: bootcampOwner(bootcamp), pool: () => instructorPool(bootcamp.id) } : null;
  }
  const event = await scheduleEvent(ref.id);
  return event ? { ref, owner: eventOwner(event), pool: () => eventInstructorPool(event.id) } : null;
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
