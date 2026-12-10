/** The Mindtickle modules each Diagnostic placement assigns, per subject, track and level. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCaller } from "@/lib/api-auth";
import { audited, noteAudit } from "@/lib/audit";
import { addAutomationModule, automationEnabled, listAutomation } from "@/lib/iris/automation";
import { SUBJECT_KEYS, SUBJECTS, TRACKS, isSubjectKey } from "@/lib/iris/subjects";
import { canManageIris } from "@/lib/roles";

const bodySchema = z
  .object({
    subject: z.enum(SUBJECT_KEYS),
    track: z.enum(TRACKS),
    level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    seriesId: z.string().min(1).max(100),
    moduleId: z.string().min(1).max(100),
  })
  .strict();

const FAILURES = {
  not_configured: 503,
  mindtickle_error: 502,
  unknown_module: 400,
  cell_full: 409,
  already_added: 409,
} as const;

export async function GET(req: Request) {
  const { error } = await requireCaller(req, canManageIris);
  if (error) return error;
  const subject = new URL(req.url).searchParams.get("subject");
  if (!isSubjectKey(subject)) return NextResponse.json({ error: "invalid_subject" }, { status: 400 });
  return NextResponse.json({ subject, enabled: await automationEnabled(subject), modules: await listAutomation(subject) });
}

export const POST = audited(async function POST(req: Request) {
  const { error, user } = await requireCaller(req, canManageIris);
  if (error) return error;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_body" }, { status: 400 });

  const { subject, track, level, seriesId, moduleId } = parsed.data;
  const result = await addAutomationModule(user.id, { subject, track, level }, { seriesId, moduleId });
  if (!result.ok) return NextResponse.json({ error: result.error, detail: result.detail }, { status: FAILURES[result.error] });

  noteAudit({
    target: result.row.id,
    targetLabel: `${result.row.moduleName}: ${SUBJECTS[subject].short} ${track} ${level}01`,
    detail: { subject, track, level, seriesId, moduleId },
  });
  return NextResponse.json({ module: result.row }, { status: 201 });
});
