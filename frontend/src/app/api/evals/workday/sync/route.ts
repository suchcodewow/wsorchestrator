/** The Workday sync history a page at a time, and syncing now — the Workday tab's button. */

import { NextResponse } from "next/server";
import { requirePeopleSourcesAdministrator } from "@/lib/api-auth";
import { audited } from "@/lib/audit";
import { listWorkdaySyncRuns, syncWorkdayEmployees, WORKDAY_STATUS_FOR, workdayClientId, workdaySyncInProgress } from "@/lib/evals/workday";
import { WORKDAY_SYNC_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";

// Workday takes several seconds to send ~1,500 workers.
export const maxDuration = 180;

export async function GET(req: Request) {
  const { error } = await requirePeopleSourcesAdministrator(req);
  if (error) return error;

  const query = parseListQuery(new URL(req.url).searchParams, WORKDAY_SYNC_LIST);
  const [{ rows, page, hasMore }, running] = await Promise.all([listWorkdaySyncRuns(query), workdaySyncInProgress()]);
  return NextResponse.json({ runs: rows, page, hasMore, running, clientId: workdayClientId() });
}

export const POST = audited(async function POST(req: Request) {
  const { error, user } = await requirePeopleSourcesAdministrator(req);
  if (error) return error;

  const result = await syncWorkdayEmployees("manual", user.id);
  if (!result.ok) {
    return NextResponse.json({ error: result.error, detail: result.detail }, { status: WORKDAY_STATUS_FOR[result.error] });
  }
  return NextResponse.json({ count: result.count, skipped: result.skipped });
});
