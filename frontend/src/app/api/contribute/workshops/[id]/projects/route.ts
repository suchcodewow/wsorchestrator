/** The Harness projects in one of the caller's capturable workshops, for the Capture dialog. */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { CONTRIBUTE_STATUS, captureProjects } from "@/lib/contribute/captures";
import { canUseWorkshops } from "@/lib/roles";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { error, user } = await requireCaller(req, canUseWorkshops);
  if (error) return error;
  const result = await captureProjects(user.id, (await params).id);
  if (!result.ok) return NextResponse.json({ error: result.error, detail: result.detail }, { status: CONTRIBUTE_STATUS[result.error] });
  return NextResponse.json({ projects: result.projects });
}
