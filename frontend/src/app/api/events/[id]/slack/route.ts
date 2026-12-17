/** An event's Slack tab: its switch and channel name, and where Slack stands; and changing them. */

import { NextResponse } from "next/server";
import { audited } from "@/lib/audit";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";
import { eventSlackPatchSchema, eventSlackSettings, saveEventSlackSettings } from "@/lib/events/slack";

export async function GET(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "view");
  if (gate.error) return gate.error;
  const settings = await eventSlackSettings(gate.eventId);
  return settings ? NextResponse.json(settings) : NextResponse.json({ error: "not_found" }, { status: 404 });
}

export const PATCH = audited(async function PATCH(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "edit");
  if (gate.error) return gate.error;
  const parsed = eventSlackPatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const saved = await saveEventSlackSettings(gate.eventId, parsed.data);
  if (saved === "not_found") return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (saved === "unknown_track") return NextResponse.json({ error: "unknown_track" }, { status: 400 });
  if (saved === "off") return NextResponse.json({ error: "off" }, { status: 409 });
  return NextResponse.json(await eventSlackSettings(gate.eventId));
});
