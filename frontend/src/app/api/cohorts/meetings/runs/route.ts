/** The active bootcamp's Meetings syncs and previews, newest first, a page at a time. */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { BOOTCAMP_MEETING_RUN_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { canManageTrainingSettings } from "@/lib/roles";
import { listBootcampMeetingRuns } from "@/lib/scheduler/bootcamp-meetings";
import { activeBootcamp } from "@/lib/scheduler/bootcamps";

export async function GET(req: Request) {
  const { error } = await requireCaller(req, canManageTrainingSettings);
  if (error) return error;
  const active = await activeBootcamp();
  if (!active) return NextResponse.json({ error: "no_active_bootcamp" }, { status: 409 });
  const { rows, page, hasMore } = await listBootcampMeetingRuns(
    active.id,
    parseListQuery(new URL(req.url).searchParams, BOOTCAMP_MEETING_RUN_LIST),
  );
  return NextResponse.json({ runs: rows, page, hasMore });
}
