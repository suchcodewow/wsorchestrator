/** A Custom job's runs, newest first, a page at a time, each with the changes it made. */

import { NextResponse } from "next/server";
import { listCustomRuns } from "@/lib/events/custom-jobs/jobs";
import { requireEventLevel } from "@/lib/events/route-gate";
import { EVENT_CUSTOM_RUNS_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";

export async function GET(req: Request, { params }: { params: Promise<{ id: string; jobId: string }> }) {
  const { id, jobId } = await params;
  const gate = await requireEventLevel(req, id, "view");
  if (gate.error) return gate.error;
  const page = await listCustomRuns(gate.eventId, jobId, parseListQuery(new URL(req.url).searchParams, EVENT_CUSTOM_RUNS_LIST));
  if (!page) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ runs: page.rows, page: page.page, hasMore: page.hasMore });
}
