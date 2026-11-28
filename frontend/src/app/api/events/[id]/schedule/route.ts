/** One event's schedule: every track's days and their sessions, and the rooms they can use. */

import { NextResponse } from "next/server";
import { loadEventSchedule } from "@/lib/events/schedule";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";

export async function GET(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "view");
  if (gate.error) return gate.error;

  const schedule = await loadEventSchedule(gate.eventId);
  if (!schedule) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json(schedule);
}
