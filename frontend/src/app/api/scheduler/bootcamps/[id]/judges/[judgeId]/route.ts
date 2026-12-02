/** Changes what one of a bootcamp's Additional Staff may do there, or takes them off it. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCaller } from "@/lib/api-auth";
import { audited, noteAudit } from "@/lib/audit";
import { canManageTrainingSettings } from "@/lib/roles";
import { JUDGE_STATUS_FOR, judgeLevelSchema, removeJudge, setJudgeLevel } from "@/lib/scheduler/judges";

const idSchema = z.string().uuid();

export const PATCH = audited(async function PATCH(req: Request, { params }: { params: Promise<{ id: string; judgeId: string }> }) {
  const { error } = await requireCaller(req, canManageTrainingSettings);
  if (error) return error;

  const { id, judgeId } = await params;
  const bootcamp = idSchema.safeParse(id);
  const judge = idSchema.safeParse(judgeId);
  if (!bootcamp.success || !judge.success) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const parsed = judgeLevelSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result = await setJudgeLevel(bootcamp.data, judge.data, parsed.data.level);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: JUDGE_STATUS_FOR[result.error] });
  noteAudit({ target: judge.data, targetLabel: `${result.email}, ${parsed.data.level} on bootcamp ${bootcamp.data}` });
  return NextResponse.json({ ok: true, level: parsed.data.level });
});

export const DELETE = audited(async function DELETE(req: Request, { params }: { params: Promise<{ id: string; judgeId: string }> }) {
  const { error } = await requireCaller(req, canManageTrainingSettings);
  if (error) return error;

  const { id, judgeId } = await params;
  const bootcamp = idSchema.safeParse(id);
  const judge = idSchema.safeParse(judgeId);
  if (!bootcamp.success || !judge.success) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const result = await removeJudge(bootcamp.data, judge.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 404 });
  noteAudit({ target: judge.data, targetLabel: `${result.email}, judging bootcamp ${bootcamp.data}` });
  return NextResponse.json({ ok: true });
});
