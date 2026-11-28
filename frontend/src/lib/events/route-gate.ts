/** The gate every `/api/events/{id}/…` route goes through: who the caller is, and what they may do on that event. */

import "server-only";

import { NextResponse } from "next/server";
import { z } from "zod";
import { type EventAccessLevel } from "@/db/schema";
import { requireCaller, type Caller } from "@/lib/api-auth";
import { noteAudit } from "@/lib/audit-context";
import { eventLevelFor } from "@/lib/events/access";
import { eventName } from "@/lib/events/events";
import { atLeast } from "@/lib/events/levels";
import { canUseEvents } from "@/lib/roles";

const idSchema = z.string().uuid();

export type EventGate =
  { error: NextResponse; user: null; eventId: null; level: null } | { error: null; user: Caller; eventId: string; level: EventAccessLevel };

const refuse = (error: string, status: number): EventGate => ({
  error: NextResponse.json({ error }, { status }),
  user: null,
  eventId: null,
  level: null,
});

/**
 * The caller, the event and their level on it: 401 with no caller, 404 for an
 * event that does not exist or that they cannot open, and 403 below `minimum`.
 */
export async function requireEventLevel(req: Request, rawId: string, minimum: EventAccessLevel): Promise<EventGate> {
  const { error, user } = await requireCaller(req, canUseEvents);
  if (error) {
    // Anyone signed in who cannot use Events cannot open any event.
    return error.status === 403 ? refuse("not_found", 404) : { error, user: null, eventId: null, level: null };
  }
  const id = idSchema.safeParse(rawId);
  if (!id.success) return refuse("not_found", 404);
  const [level, name] = await Promise.all([eventLevelFor(user, id.data), eventName(id.data)]);
  if (!level || name === null) return refuse("not_found", 404);
  noteAudit({ target: id.data, targetLabel: name });
  if (!atLeast(level, minimum)) return refuse("forbidden", 403);
  return { error: null, user, eventId: id.data, level };
}

export type IdParams = { params: Promise<{ id: string }> };
