/** One session of an event: reading it with what it clashes with, changing it, or removing it. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { audited } from "@/lib/audit";
import { deleteEventSession, eventSessionPatchSchema, eventSessionWithClashes, updateEventSession } from "@/lib/events/schedule";
import { requireEventLevel } from "@/lib/events/route-gate";
import { SESSION_STATUS_FOR } from "@/lib/scheduler/schedule";

type Params = { params: Promise<{ id: string; sessionId: string }> };

const idSchema = z.string().uuid();

export async function GET(req: Request, { params }: Params) {
  const { id, sessionId } = await params;
  const gate = await requireEventLevel(req, id, "view");
  if (gate.error) return gate.error;
  const session = idSchema.safeParse(sessionId).success ? await eventSessionWithClashes(gate.eventId, sessionId) : null;
  if (!session) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json(session);
}

export const PATCH = audited(async function PATCH(req: Request, { params }: Params) {
  const { id, sessionId } = await params;
  const gate = await requireEventLevel(req, id, "edit");
  if (gate.error) return gate.error;
  if (!idSchema.safeParse(sessionId).success) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const parsed = eventSessionPatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result = await updateEventSession(gate.eventId, sessionId, parsed.data);
  if (!result.ok) {
    const { error, email, clashes } = result;
    return NextResponse.json({ error, email, clashes }, { status: SESSION_STATUS_FOR[error] });
  }
  return NextResponse.json(result.session);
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
