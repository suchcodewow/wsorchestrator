/**
 * The active bootcamp's Meetings Sync now: makes a Google meeting on the Revenue
 * Enablement calendar for each full day of each class still to come and invites
 * the cohort at that stage; with `preview`, a dry run that logs what it would do
 * without doing it.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCaller } from "@/lib/api-auth";
import { audited, noteAudit } from "@/lib/audit";
import { canManageTrainingSettings } from "@/lib/roles";
import { BOOTCAMP_MEETINGS_STATUS_FOR, runBootcampMeetingsSync } from "@/lib/scheduler/bootcamp-meetings";

export const maxDuration = 300;
const DEADLINE_MS = 270_000;

const bodySchema = z.object({ preview: z.boolean().optional() }).strict();

export const POST = audited(async function POST(req: Request) {
  const started = Date.now();
  const { error, user } = await requireCaller(req, canManageTrainingSettings);
  if (error) return error;

  const text = await req.text();
  let raw: unknown = null;
  try {
    raw = text.trim() ? JSON.parse(text) : {};
  } catch {
    raw = null;
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result = await runBootcampMeetingsSync(user.id, started + DEADLINE_MS, { preview: parsed.data.preview === true });
  if (result.runId) noteAudit({ detail: { runId: result.runId } });
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, detail: result.detail, runId: result.runId },
      { status: BOOTCAMP_MEETINGS_STATUS_FOR[result.error] },
    );
  }
  noteAudit({ detail: { ...result } });
  return NextResponse.json(result);
});
