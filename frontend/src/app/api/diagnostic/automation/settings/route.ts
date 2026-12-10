/** Turns a subject's Mindtickle assigning on or off. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCaller } from "@/lib/api-auth";
import { audited, noteAudit } from "@/lib/audit";
import { automationEnabled, setAutomationEnabled } from "@/lib/iris/automation";
import { SUBJECTS, SUBJECT_KEYS } from "@/lib/iris/subjects";
import { canManageIris } from "@/lib/roles";

const bodySchema = z.object({ subject: z.enum(SUBJECT_KEYS), enabled: z.boolean() }).strict();

export const PUT = audited(async function PUT(req: Request) {
  const { error, user } = await requireCaller(req, canManageIris);
  if (error) return error;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_body" }, { status: 400 });

  const { subject, enabled } = parsed.data;
  noteAudit({
    target: subject,
    targetLabel: `Diagnostic automation ${enabled ? "on" : "off"}: ${SUBJECTS[subject].short}`,
    detail: { subject, enabled },
  });
  await setAutomationEnabled(user.id, subject, enabled);
  return NextResponse.json({ subject, enabled: await automationEnabled(subject) });
});
