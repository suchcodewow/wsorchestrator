/** What the RSVPs add up to: who has answered, who is coming, and each question's answers counted. */

import { NextResponse } from "next/server";
import { atLeast } from "@/lib/events/levels";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";
import { rsvpSummary } from "@/lib/events/rsvp";

export async function GET(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "view");
  if (gate.error) return gate.error;

  const summary = await rsvpSummary(gate.eventId, atLeast(gate.level, "admin"));
  if (!summary) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json(summary);
}
