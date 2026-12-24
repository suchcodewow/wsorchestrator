/** The Assessments tab: everything attendees can be scored on, a page at a time, and the breakouts naming none. */

import { assessmentCount, listAssessments } from "@/lib/evals/assessments";
import { ASSESSMENT_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { unassignedBreakouts } from "@/lib/scheduler/schedule";
import { AssessmentsView } from "./assessments-view";

export default async function AssessmentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const query = parseListQuery(params, ASSESSMENT_LIST);
  // On unless the address says "active=0".
  const activeOnly = params.active !== "0";
  const [page, count, unassigned] = await Promise.all([
    listAssessments(query, undefined, activeOnly),
    assessmentCount(),
    unassignedBreakouts(),
  ]);
  return (
    <AssessmentsView
      query={query}
      activeOnly={activeOnly}
      page={{ ...page, rows: page.rows.map((a) => ({ ...a, updatedAt: a.updatedAt.toISOString() })) }}
      count={count}
      unassigned={unassigned}
    />
  );
}
