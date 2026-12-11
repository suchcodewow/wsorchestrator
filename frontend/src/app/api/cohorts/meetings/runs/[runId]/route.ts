/** One of the active bootcamp's Meetings syncs and a page of what it did, and to whom. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCaller } from "@/lib/api-auth";
import { BOOTCAMP_MEETING_CHANGE_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { canManageTrainingSettings } from "@/lib/roles";
import { getBootcampMeetingRun, listBootcampMeetingChanges } from "@/lib/scheduler/bootcamp-meetings";

type Params = { params: Promise<{ runId: string }> };

export async function GET(req: Request, { params }: Params) {
  const { error } = await requireCaller(req, canManageTrainingSettings);
  if (error) return error;
  const { runId } = await params;
  const run = z.string().uuid().safeParse(runId).success ? await getBootcampMeetingRun(runId) : null;
  if (!run) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const { rows, page, hasMore } = await listBootcampMeetingChanges(
    run.id,
    parseListQuery(new URL(req.url).searchParams, BOOTCAMP_MEETING_CHANGE_LIST),
  );
  return NextResponse.json({ run, changes: rows, page, hasMore });
}
