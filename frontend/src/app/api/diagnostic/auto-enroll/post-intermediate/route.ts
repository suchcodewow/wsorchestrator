/**
 * Post-Intermediate Auto-Enroll: whether anyone who graduated Intermediate
 * after sitting the Diagnostic before the Bootcamp is a Participant for the
 * retake (Form C).
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCaller } from "@/lib/api-auth";
import { audited, noteAudit } from "@/lib/audit";
import { getPostIntermediateEnroll, participantCounts, setPostIntermediateEnroll } from "@/lib/iris/participants";
import { canManageIris } from "@/lib/roles";

const bodySchema = z.object({ on: z.boolean() });

export async function GET(req: Request) {
  const { error } = await requireCaller(req, canManageIris);
  if (error) return error;
  return NextResponse.json(await getPostIntermediateEnroll());
}

export const PUT = audited(async function PUT(req: Request) {
  const { error, user } = await requireCaller(req, canManageIris);
  if (error) return error;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_body" }, { status: 400 });

  noteAudit({ targetLabel: parsed.data.on ? "Post-Intermediate Auto-Enroll on" : "Post-Intermediate Auto-Enroll off" });
  const autoEnroll = await setPostIntermediateEnroll(user.id, parsed.data.on);
  return NextResponse.json({ ...autoEnroll, counts: await participantCounts() });
});
