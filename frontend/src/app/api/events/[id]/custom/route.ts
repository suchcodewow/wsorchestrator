/** An event's Custom jobs: the list, and adding one (administrators only). */

import { NextResponse } from "next/server";
import { audited, noteAudit } from "@/lib/audit";
import { customJobSchema, listCustomJobs, saveCustomJob } from "@/lib/events/custom-jobs/jobs";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";
import { EVENT_CUSTOM_JOBS_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";

export async function GET(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "view");
  if (gate.error) return gate.error;
  const { rows, page, hasMore } = await listCustomJobs(gate.eventId, parseListQuery(new URL(req.url).searchParams, EVENT_CUSTOM_JOBS_LIST));
  return NextResponse.json({ jobs: rows, page, hasMore });
}

export const POST = audited(async function POST(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "admin");
  if (gate.error) return gate.error;
  const parsed = customJobSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const saved = await saveCustomJob(gate.eventId, null, parsed.data, gate.user.id);
  if (!saved.ok)
    return NextResponse.json(
      { error: saved.error, message: saved.message, index: saved.index },
      { status: saved.error === "limit" ? 409 : 400 },
    );
  noteAudit({ target: saved.id, targetLabel: parsed.data.name, detail: { eventId: gate.eventId } });
  return NextResponse.json({ id: saved.id }, { status: 201 });
});
