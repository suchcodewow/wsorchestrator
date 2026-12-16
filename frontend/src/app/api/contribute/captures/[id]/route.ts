/** One of the caller's captures, and its My Content card's name and switch. */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { audited, noteAudit } from "@/lib/audit";
import { CONTRIBUTE_STATUS, getCapture, readCaptureUpdate, updateCapture } from "@/lib/contribute/captures";
import { canUseWorkshops } from "@/lib/roles";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { error, user } = await requireCaller(req, canUseWorkshops);
  if (error) return error;
  const detail = await getCapture(user.id, (await params).id);
  if (!detail) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json(detail);
}

export const PATCH = audited(async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { error, user } = await requireCaller(req, canUseWorkshops);
  if (error) return error;

  const { id } = await params;
  noteAudit({ target: id });

  const parsed = readCaptureUpdate(await req.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: CONTRIBUTE_STATUS[parsed.error] });

  const capture = await updateCapture(user.id, id, parsed.input);
  if (!capture) return NextResponse.json({ error: "not_found" }, { status: 404 });
  noteAudit({ targetLabel: capture.myContentName ?? capture.workshopName });
  return NextResponse.json({ capture });
});
