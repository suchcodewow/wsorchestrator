/** An event's Meetings syncs and previews, newest first, a page at a time. */

import { NextResponse } from "next/server";
import { listEventMeetingRuns } from "@/lib/events/meetings";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";
import { EVENT_MEETING_RUN_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";

export async function GET(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "view");
  if (gate.error) return gate.error;
  const { rows, page, hasMore } = await listEventMeetingRuns(
    gate.eventId,
    parseListQuery(new URL(req.url).searchParams, EVENT_MEETING_RUN_LIST),
  );
  return NextResponse.json({ runs: rows, page, hasMore });
}
