/** The Workday Employees tab: the workers the last Workday sync stored, a page at a time. */

import { listWorkdayEmployees, workdayEmployeeSummary } from "@/lib/evals/workday";
import { WORKDAY_EMPLOYEE_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { WorkdayEmployeesTable } from "./workday-employees-table";

export default async function WorkdayEmployeesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = parseListQuery(await searchParams, WORKDAY_EMPLOYEE_LIST);
  const [page, { count, syncedAt }] = await Promise.all([listWorkdayEmployees(query), workdayEmployeeSummary()]);
  return <WorkdayEmployeesTable query={query} page={page} count={count} syncedAt={syncedAt?.toISOString() ?? null} />;
}
