/** An event's Surveys tab: each daily survey it has sent, with how it was answered, and its superlatives. */

import { NextResponse } from "next/server";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";
import { listEventSurveyResults } from "@/lib/surveys/event-surveys";

export async function GET(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "view");
  if (gate.error) return gate.error;
  return NextResponse.json(await listEventSurveyResults(gate.eventId));
}
