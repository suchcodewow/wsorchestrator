/** An event's daily surveys: which track-days have been sent one, and sending or taking back a track-day's. */

import { NextResponse } from "next/server";
import { audited } from "@/lib/audit";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";
import { assignEventDaySurveys, eventSurveyDays, eventSurveyInputSchema, unassignEventDaySurveys } from "@/lib/surveys/event-surveys";
import { ASSIGN_STATUS_FOR } from "@/lib/surveys/surveys";

export async function GET(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "view");
  if (gate.error) return gate.error;
  return NextResponse.json({ days: await eventSurveyDays(gate.eventId) });
}

export const POST = audited(async function POST(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "edit");
  if (gate.error) return gate.error;

  const input = eventSurveyInputSchema.safeParse(await req.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result = await assignEventDaySurveys(gate.user.id, gate.eventId, input.data.track, input.data.day);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: ASSIGN_STATUS_FOR[result.error] });
  // An event has no cohort channel to announce it in; the roster finds it at /intake.
  return NextResponse.json({ surveys: [result.value], slack: null, days: await eventSurveyDays(gate.eventId) });
});

export const DELETE = audited(async function DELETE(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "edit");
  if (gate.error) return gate.error;

  const input = eventSurveyInputSchema.safeParse(await req.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result = await unassignEventDaySurveys(gate.eventId, input.data.track, input.data.day);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: ASSIGN_STATUS_FOR[result.error] });
  return NextResponse.json({ ...result.value, days: await eventSurveyDays(gate.eventId) });
});
