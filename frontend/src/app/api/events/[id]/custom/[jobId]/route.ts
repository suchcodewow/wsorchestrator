/** One Custom job: reading it, replacing it, and deleting it with its run history (administrators only to change). */

import { NextResponse } from "next/server";
import { audited, noteAudit } from "@/lib/audit";
import { customJobSchema, deleteCustomJob, getCustomJob, saveCustomJob } from "@/lib/events/custom-jobs/jobs";
import { requireEventLevel } from "@/lib/events/route-gate";

type Params = { params: Promise<{ id: string; jobId: string }> };

export async function GET(req: Request, { params }: Params) {
  const { id, jobId } = await params;
  const gate = await requireEventLevel(req, id, "view");
  if (gate.error) return gate.error;
  const job = await getCustomJob(gate.eventId, jobId);
  return job ? NextResponse.json(job) : NextResponse.json({ error: "not_found" }, { status: 404 });
}

export const PATCH = audited(async function PATCH(req: Request, { params }: Params) {
  const { id, jobId } = await params;
  const gate = await requireEventLevel(req, id, "admin");
  if (gate.error) return gate.error;
  const parsed = customJobSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const saved = await saveCustomJob(gate.eventId, jobId, parsed.data, gate.user.id);
  if (!saved.ok) {
    return NextResponse.json(
      { error: saved.error, message: saved.message, index: saved.index },
      { status: saved.error === "not_found" ? 404 : 400 },
    );
  }
  noteAudit({ target: jobId, targetLabel: parsed.data.name, detail: { eventId: gate.eventId } });
  return NextResponse.json({ id: saved.id });
});

export const DELETE = audited(async function DELETE(req: Request, { params }: Params) {
  const { id, jobId } = await params;
  const gate = await requireEventLevel(req, id, "admin");
  if (gate.error) return gate.error;
  const gone = await deleteCustomJob(gate.eventId, jobId);
  if (!gone) return NextResponse.json({ error: "not_found" }, { status: 404 });
  noteAudit({ target: jobId, targetLabel: gone.name, detail: { eventId: gate.eventId } });
  return NextResponse.json({ ok: true });
});
