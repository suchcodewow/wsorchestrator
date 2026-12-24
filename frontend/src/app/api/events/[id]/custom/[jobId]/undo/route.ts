/** Undoes the latest run of a Custom job: puts back the Roster as that run found it. Slack posts are not taken back (administrators only). */

import { NextResponse } from "next/server";
import { audited, noteAudit } from "@/lib/audit";
import { undoLatestRun } from "@/lib/events/custom-jobs/history";
import { getCustomJob } from "@/lib/events/custom-jobs/jobs";
import { requireEventLevel } from "@/lib/events/route-gate";

export const maxDuration = 120;

export const POST = audited(async function POST(req: Request, { params }: { params: Promise<{ id: string; jobId: string }> }) {
  const { id, jobId } = await params;
  const gate = await requireEventLevel(req, id, "admin");
  if (gate.error) return gate.error;
  const job = await getCustomJob(gate.eventId, jobId);
  if (!job) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const result = await undoLatestRun(gate.eventId, jobId, { id: gate.user.id });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 409 });
  noteAudit({ target: jobId, targetLabel: job.name, detail: { undone: result.undone, skipped: result.skipped } });
  return NextResponse.json(result);
});
