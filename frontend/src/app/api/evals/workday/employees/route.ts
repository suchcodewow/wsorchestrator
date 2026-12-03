/** The workers stored from the last Workday sync, a page at a time. Read only: nothing else uses them yet. */

import { NextResponse } from "next/server";
import { requirePeopleSourcesAdministrator } from "@/lib/api-auth";
import { listWorkdayEmployees, workdayEmployeeSummary } from "@/lib/evals/workday";
import { WORKDAY_EMPLOYEE_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";

export async function GET(req: Request) {
  const { error } = await requirePeopleSourcesAdministrator(req);
  if (error) return error;

  const query = parseListQuery(new URL(req.url).searchParams, WORKDAY_EMPLOYEE_LIST);
  const [{ rows, page, hasMore }, { count, syncedAt }] = await Promise.all([listWorkdayEmployees(query), workdayEmployeeSummary()]);
  return NextResponse.json({ people: rows, page, hasMore, total: count, syncedAt });
}
