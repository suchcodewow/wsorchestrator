/** The event's RSVP form: its introduction and questions, */

import { NextResponse } from "next/server";
import { audited } from "@/lib/audit";
import { rsvpFormSchema } from "@/lib/events/questions";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";
import { saveRsvpForm } from "@/lib/events/rsvp";

export const PUT = audited(async function PUT(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "edit");
  if (gate.error) return gate.error;

  const parsed = rsvpFormSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result = await saveRsvpForm(gate.eventId, parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 404 });
  return NextResponse.json({ updatedAt: result.updatedAt });
});
