/** One of an event's Slack syncs, how many of its changes are of each kind, and a page of them. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { countSlackSyncChanges, getSlackSyncRun, isSlackChangeKind, listSlackSyncChanges } from "@/lib/cohorts/slack-sync";
import { requireEventLevel } from "@/lib/events/route-gate";
import { SLACK_SYNC_CHANGE_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";

type Params = { params: Promise<{ id: string; runId: string }> };

export async function GET(req: Request, { params }: Params) {
  const { id, runId } = await params;
  const gate = await requireEventLevel(req, id, "view");
  if (gate.error) return gate.error;
  const run = z.string().uuid().safeParse(runId).success ? await getSlackSyncRun(runId) : null;
  if (!run || run.eventId !== gate.eventId) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const search = new URL(req.url).searchParams;
  const kind = search.get("kind");
  const [{ rows, page, hasMore }, counts] = await Promise.all([
    listSlackSyncChanges(run.id, parseListQuery(search, SLACK_SYNC_CHANGE_LIST), isSlackChangeKind(kind) ? kind : null),
    countSlackSyncChanges(run.id),
  ]);
  return NextResponse.json({ run, counts, changes: rows, page, hasMore });
}
