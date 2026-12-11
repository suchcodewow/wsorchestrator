/** An event's Meetings tab: its switches and its tracks' meeting titles, descriptions and hours; and changing them. */

import { NextResponse } from "next/server";
import { audited } from "@/lib/audit";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";
import { eventMeetingsPatchSchema, eventMeetingsSettings, saveEventMeetingsSettings } from "@/lib/events/meetings";

export async function GET(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "view");
  if (gate.error) return gate.error;
  const settings = await eventMeetingsSettings(gate.eventId);
  return settings ? NextResponse.json(settings) : NextResponse.json({ error: "not_found" }, { status: 404 });
}

export const PATCH = audited(async function PATCH(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "edit");
  if (gate.error) return gate.error;
  const parsed = eventMeetingsPatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const saved = await saveEventMeetingsSettings(gate.eventId, parsed.data);
  if (saved === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (saved === "unknown_track") return NextResponse.json({ error: "unknown_track" }, { status: 400 });
  if (saved === "invalid_times") return NextResponse.json({ error: "invalid_times" }, { status: 400 });
  return NextResponse.json(await eventMeetingsSettings(gate.eventId));
});
