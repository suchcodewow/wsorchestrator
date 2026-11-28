/** Replaces the event's RSVP form with a copy of one of Event Settings' templates. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { audited } from "@/lib/audit";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";
import { applyTemplate } from "@/lib/events/rsvp";

const bodySchema = z.object({ templateId: z.string().uuid() }).strict();

export const POST = audited(async function POST(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "edit");
  if (gate.error) return gate.error;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result = await applyTemplate(gate.eventId, parsed.data.templateId);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 404 });
  return NextResponse.json(result.form);
});
