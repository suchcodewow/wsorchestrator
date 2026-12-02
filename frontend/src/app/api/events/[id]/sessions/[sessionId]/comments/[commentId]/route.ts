/** Removing a comment on an event's session; only the person who wrote it can. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { audited } from "@/lib/audit";
import { requireEventLevel } from "@/lib/events/route-gate";
import { deleteComment } from "@/lib/scheduler/comments";
import { sessionOnSchedule } from "@/lib/scheduler/schedule";

const idSchema = z.string().uuid();

type Params = { params: Promise<{ id: string; sessionId: string; commentId: string }> };

export const DELETE = audited(async function DELETE(req: Request, { params }: Params) {
  const { id, sessionId, commentId } = await params;
  const gate = await requireEventLevel(req, id, "edit");
  if (gate.error) return gate.error;

  const parsed = z.object({ sessionId: idSchema, commentId: idSchema }).safeParse({ sessionId, commentId });
  if (!parsed.success || !(await sessionOnSchedule({ kind: "event", id: gate.eventId }, parsed.data.sessionId))) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const result = await deleteComment(gate.user.id, parsed.data.sessionId, parsed.data.commentId);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.error === "not_found" ? 404 : 403 });
  return NextResponse.json({ ok: true });
});
