/** One person on an event's roster: taking them off or putting them back, picking their tracks, or removing them. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { isoDay } from "@/lib/events/events";
import { EVENT_LIMITS, ROSTER_ATTENDANCE } from "@/db/schema";
import { audited } from "@/lib/audit";
import { ROSTER_STATUS_FOR, getRosterEntry, removeRosterEntry, updateRosterEntry } from "@/lib/events/roster";
import { requireEventLevel } from "@/lib/events/route-gate";

type Params = { params: Promise<{ id: string; rosterId: string }> };

const idSchema = z.string().uuid();

const patchSchema = z
  .object({
    excluded: z.boolean(),
    tracks: z.array(z.string().uuid()).max(EVENT_LIMITS.tracks).nullable(),
    /** Required or optional by hand; null follows the rules again. */
    attendance: z.enum(ROSTER_ATTENDANCE).nullable(),
    /** Required or optional on each of `tracks`, by track id. */
    trackAttendance: z.record(z.string().uuid(), z.enum(ROSTER_ATTENDANCE)),
    notes: z.string().max(EVENT_LIMITS.notes),
    firstName: z.string().trim().min(1).max(EVENT_LIMITS.personName),
    lastName: z.string().trim().min(1).max(EVENT_LIMITS.personName),
    role: z.string().trim().min(1).max(EVENT_LIMITS.role),
    email: z.string().trim().email().max(320).nullable(),
    /** The days they check in and out of the hotel, set by hand: both, or both null to follow what they picked. */
    hotelArrival: isoDay.nullable(),
    hotelDeparture: isoDay.nullable(),
  })
  .partial()
  .strict();

export async function GET(req: Request, { params }: Params) {
  const { id, rosterId } = await params;
  const gate = await requireEventLevel(req, id, "view");
  if (gate.error) return gate.error;

  const entry = idSchema.safeParse(rosterId).success ? await getRosterEntry(gate.eventId, rosterId) : null;
  if (!entry) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json(entry);
}

export const PATCH = audited(async function PATCH(req: Request, { params }: Params) {
  const { id, rosterId } = await params;
  const gate = await requireEventLevel(req, id, "edit");
  if (gate.error) return gate.error;
  if (!idSchema.safeParse(rosterId).success) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result = await updateRosterEntry(gate.eventId, rosterId, parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: ROSTER_STATUS_FOR[result.error] });
  return NextResponse.json({ ok: true });
});

export const DELETE = audited(async function DELETE(req: Request, { params }: Params) {
  const { id, rosterId } = await params;
  const gate = await requireEventLevel(req, id, "edit");
  if (gate.error) return gate.error;
  if (!idSchema.safeParse(rosterId).success) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const result = await removeRosterEntry(gate.eventId, rosterId);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: ROSTER_STATUS_FOR[result.error] });
  return NextResponse.json({ ok: true });
});
