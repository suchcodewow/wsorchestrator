/** Adds a session to one day of one of an event's tracks. */

import { NextResponse } from "next/server";
import { audited } from "@/lib/audit";
import { createEventSession, eventSessionInputSchema } from "@/lib/events/schedule";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";
import { SESSION_STATUS_FOR } from "@/lib/scheduler/schedule";

export const POST = audited(async function POST(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "edit");
  if (gate.error) return gate.error;

  const parsed = eventSessionInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result = await createEventSession(gate.user.id, gate.eventId, parsed.data);
  if (!result.ok) {
    const { error, email, clashes } = result;
    return NextResponse.json({ error, email, clashes }, { status: SESSION_STATUS_FOR[error] });
  }
  return NextResponse.json(result.session, { status: 201 });
});
