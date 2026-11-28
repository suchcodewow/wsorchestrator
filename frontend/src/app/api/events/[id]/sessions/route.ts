/** Adds a session to one day of one of an event's tracks. */

import { NextResponse } from "next/server";
import { audited } from "@/lib/audit";
import { EVENT_SESSION_STATUS_FOR, createEventSession, eventSessionInputSchema } from "@/lib/events/schedule";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";

export const POST = audited(async function POST(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "edit");
  if (gate.error) return gate.error;

  const parsed = eventSessionInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result = await createEventSession(gate.user.id, gate.eventId, parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: EVENT_SESSION_STATUS_FOR[result.error] });
  return NextResponse.json({ session: result.session }, { status: 201 });
});
