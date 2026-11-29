/** One session of an event: changing or removing it. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { audited } from "@/lib/audit";
import { EVENT_SESSION_STATUS_FOR, deleteEventSession, eventSessionPatchSchema, updateEventSession } from "@/lib/events/schedule";
import { requireEventLevel } from "@/lib/events/route-gate";

type Params = { params: Promise<{ id: string; sessionId: string }> };

const idSchema = z.string().uuid();

export const PATCH = audited(async function PATCH(req: Request, { params }: Params) {
  const { id, sessionId } = await params;
  const gate = await requireEventLevel(req, id, "edit");
  if (gate.error) return gate.error;
  if (!idSchema.safeParse(sessionId).success) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const parsed = eventSessionPatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result = await updateEventSession(gate.eventId, sessionId, parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: EVENT_SESSION_STATUS_FOR[result.error] });
  return NextResponse.json({ session: result.session });
});

export const DELETE = audited(async function DELETE(req: Request, { params }: Params) {
  const { id, sessionId } = await params;
  const gate = await requireEventLevel(req, id, "edit");
  if (gate.error) return gate.error;
  if (!idSchema.safeParse(sessionId).success) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const result = await deleteEventSession(gate.eventId, sessionId);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 404 });
  return NextResponse.json({ ok: true });
});
