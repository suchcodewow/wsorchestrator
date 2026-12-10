/** Takes one Mindtickle module out of a Diagnostic placement's list. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCaller } from "@/lib/api-auth";
import { audited, noteAudit } from "@/lib/audit";
import { getAutomationModule, removeAutomationModule } from "@/lib/iris/automation";
import { SUBJECTS, isSubjectKey } from "@/lib/iris/subjects";
import { canManageIris } from "@/lib/roles";

const idSchema = z.string().uuid();

export const DELETE = audited(async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await requireCaller(req, canManageIris);
  if (error) return error;
  const id = idSchema.safeParse((await params).id);
  const row = id.success ? await getAutomationModule(id.data) : null;
  if (!row) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const subject = isSubjectKey(row.subject) ? SUBJECTS[row.subject].short : row.subject;
  noteAudit({
    target: row.id,
    targetLabel: `${row.moduleName}: ${subject} ${row.track} ${row.level}01`,
    detail: { subject: row.subject, track: row.track, level: row.level, seriesId: row.seriesId, moduleId: row.moduleId },
  });
  await removeAutomationModule(row.id);
  return NextResponse.json({ ok: true });
});
