/** The event's RSVP form: its introduction and questions, and whether it is open. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { audited } from "@/lib/audit";
import { rsvpFormSchema } from "@/lib/events/questions";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";
import { saveRsvpForm, setRsvpOpen } from "@/lib/events/rsvp";

const putSchema = z.union([rsvpFormSchema.and(z.object({ open: z.boolean().optional() })), z.object({ open: z.boolean() }).strict()]);

export const PUT = audited(async function PUT(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "edit");
  if (gate.error) return gate.error;

  const parsed = putSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  if (!("questions" in parsed.data)) {
    const result = await setRsvpOpen(gate.eventId, parsed.data.open);
    return result.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: result.error }, { status: 404 });
  }
  const result = await saveRsvpForm(gate.eventId, parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 404 });
  return NextResponse.json({ updatedAt: result.updatedAt });
});
