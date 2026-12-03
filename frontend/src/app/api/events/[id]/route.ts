/** One event, with its tracks and Additional Staff: reading, changing or removing it. */

import { NextResponse } from "next/server";
import { audited } from "@/lib/audit";
import { unreadableSource } from "@/lib/events/copy-check";
import { EVENT_STATUS_FOR, deleteEvent, eventPatchSchema, getEvent, updateEvent } from "@/lib/events/events";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";
import { canManageEvents } from "@/lib/roles";

export async function GET(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "view");
  if (gate.error) return gate.error;

  const event = await getEvent(gate.eventId);
  if (!event) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ ...event, level: gate.level });
}

export const PATCH = audited(async function PATCH(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "edit");
  if (gate.error) return gate.error;

  const parsed = eventPatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  if (parsed.data.tracks && (await unreadableSource(gate.user, parsed.data.tracks))) {
    return NextResponse.json({ error: "unknown_track" }, { status: 400 });
  }

  // Someone at Edit changes everything of an event but who is on its Additional Staff.
  const result = await updateEvent(gate.eventId, gate.user.id, parsed.data, canManageEvents(gate.user.access), gate.level === "admin");
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: EVENT_STATUS_FOR[result.error] });
  return NextResponse.json({ ok: true });
});

export const DELETE = audited(async function DELETE(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "admin");
  if (gate.error) return gate.error;
  if (!canManageEvents(gate.user.access)) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const result = await deleteEvent(gate.eventId);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 404 });
  return NextResponse.json({ ok: true });
});
