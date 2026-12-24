/** Runs a Custom job now: for real (`manual`), or as a test that records what it would change and changes nothing (administrators only). */

import { NextResponse } from "next/server";
import { z } from "zod";
import { audited, noteAudit } from "@/lib/audit";
import { runCustomJob } from "@/lib/events/custom-jobs/engine";
import { requireEventLevel } from "@/lib/events/route-gate";

// A job may read several sheets and make many changes.
export const maxDuration = 300;
const DEADLINE_MS = 270_000;

const bodySchema = z.object({ trigger: z.enum(["manual", "test"]) }).strict();
const STATUS_FOR = { not_found: 404, event_inactive: 409, already_running: 409, not_configured: 503 } as const;

export const POST = audited(async function POST(req: Request, { params }: { params: Promise<{ id: string; jobId: string }> }) {
  const started = Date.now();
  const { id, jobId } = await params;
  const gate = await requireEventLevel(req, id, "admin");
  if (gate.error) return gate.error;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const outcome = await runCustomJob(jobId, { trigger: parsed.data.trigger, startedBy: gate.user.id, deadline: started + DEADLINE_MS });
  if (!("runId" in outcome)) return NextResponse.json({ error: outcome.error }, { status: STATUS_FOR[outcome.error] });
  noteAudit({ target: jobId, detail: { runId: outcome.runId, trigger: parsed.data.trigger, status: outcome.status } });
  return NextResponse.json(outcome);
});
