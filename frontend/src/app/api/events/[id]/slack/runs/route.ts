/** An event's Slack syncs and previews, newest first, a page at a time. */

import { NextResponse } from "next/server";
import { listSlackSyncRuns } from "@/lib/cohorts/slack-sync";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";
import { SLACK_SYNC_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";

export async function GET(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "view");
  if (gate.error) return gate.error;
  const { rows, page, hasMore } = await listSlackSyncRuns(parseListQuery(new URL(req.url).searchParams, SLACK_SYNC_LIST), gate.eventId);
  return NextResponse.json({ runs: rows, page, hasMore });
}
