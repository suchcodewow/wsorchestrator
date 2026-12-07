/** One of an event's Meetings syncs and a page of what it did, and to whom. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { getEventMeetingRun, listEventMeetingChanges } from "@/lib/events/meetings";
import { requireEventLevel } from "@/lib/events/route-gate";
import { EVENT_MEETING_CHANGE_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";

type Params = { params: Promise<{ id: string; runId: string }> };

export async function GET(req: Request, { params }: Params) {
  const { id, runId } = await params;
  const gate = await requireEventLevel(req, id, "view");
  if (gate.error) return gate.error;
  const run = z.string().uuid().safeParse(runId).success ? await getEventMeetingRun(runId) : null;
  if (!run || run.eventId !== gate.eventId) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const { rows, page, hasMore } = await listEventMeetingChanges(
    run.id,
    parseListQuery(new URL(req.url).searchParams, EVENT_MEETING_CHANGE_LIST),
  );
  return NextResponse.json({ run, changes: rows, page, hasMore });
}
