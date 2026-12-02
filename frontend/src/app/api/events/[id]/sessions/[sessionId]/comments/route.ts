/** An event session's comments, a page at a time, newest first, and adding one, which can tag the event's people with "@". */

import { NextResponse } from "next/server";
import { z } from "zod";
import { audited } from "@/lib/audit";
import { requireEventLevel } from "@/lib/events/route-gate";
import { eventInstructorPool } from "@/lib/events/schedule";
import { SESSION_COMMENT_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { addOwnedComment, commentInputSchema, listComments } from "@/lib/scheduler/comments";
import { sessionOnSchedule } from "@/lib/scheduler/schedule";

type Params = { params: Promise<{ id: string; sessionId: string }> };

const idSchema = z.string().uuid();

/** The session's id, if it is one of the event's. */
async function sessionOn(eventId: string, sessionId: string): Promise<string | null> {
  if (!idSchema.safeParse(sessionId).success) return null;
  return (await sessionOnSchedule({ kind: "event", id: eventId }, sessionId)) ? sessionId : null;
}

export async function GET(req: Request, { params }: Params) {
  const { id, sessionId } = await params;
  const gate = await requireEventLevel(req, id, "view");
  if (gate.error) return gate.error;

  const session = await sessionOn(gate.eventId, sessionId);
  if (!session) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const { rows, page, hasMore } = await listComments(session, parseListQuery(new URL(req.url).searchParams, SESSION_COMMENT_LIST));
  return NextResponse.json({ comments: rows, page, hasMore });
}

export const POST = audited(async function POST(req: Request, { params }: Params) {
  const { id, sessionId } = await params;
  const gate = await requireEventLevel(req, id, "edit");
  if (gate.error) return gate.error;

  const session = await sessionOn(gate.eventId, sessionId);
  if (!session) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const parsed = commentInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const eventId = gate.eventId;
  const result = await addOwnedComment(
    gate.user.id,
    { kind: "event", id: eventId },
    () => eventInstructorPool(eventId),
    session,
    parsed.data,
  );
  if (!result.ok) return NextResponse.json({ error: result.error, email: result.email }, { status: 400 });
  return NextResponse.json(result.comment, { status: 201 });
});
