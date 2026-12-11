/** The active bootcamp's Meetings tab: its switches and its classes' meeting titles, descriptions and hours; and changing them. */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { audited } from "@/lib/audit";
import { canManageTrainingSettings } from "@/lib/roles";
import { bootcampMeetingsPatchSchema, bootcampMeetingsSettings, saveBootcampMeetingsSettings } from "@/lib/scheduler/bootcamp-meetings";

export async function GET(req: Request) {
  const { error } = await requireCaller(req, canManageTrainingSettings);
  if (error) return error;
  const settings = await bootcampMeetingsSettings();
  return settings ? NextResponse.json(settings) : NextResponse.json({ error: "no_active_bootcamp" }, { status: 409 });
}

export const PATCH = audited(async function PATCH(req: Request) {
  const { error } = await requireCaller(req, canManageTrainingSettings);
  if (error) return error;
  const parsed = bootcampMeetingsPatchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const saved = await saveBootcampMeetingsSettings(parsed.data);
  if (saved === "no_active_bootcamp") return NextResponse.json({ error: saved }, { status: 409 });
  if (saved !== "saved") return NextResponse.json({ error: saved }, { status: 400 });
  return NextResponse.json(await bootcampMeetingsSettings());
});
