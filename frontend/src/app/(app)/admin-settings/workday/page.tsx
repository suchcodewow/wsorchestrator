/** The Workday tab: the sync and its log, a page at a time. */

import { listWorkdaySyncRuns, workdayClientId, workdaySyncInProgress } from "@/lib/evals/workday";
import { WORKDAY_SYNC_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { WorkdaySyncView } from "./sync-view";

export default async function WorkdayPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = parseListQuery(await searchParams, WORKDAY_SYNC_LIST);
  const [page, running] = await Promise.all([listWorkdaySyncRuns(query), workdaySyncInProgress()]);

  return (
    <WorkdaySyncView
      clientId={workdayClientId()}
      query={query}
      running={running}
      page={{
        ...page,
        rows: page.rows.map((run) => ({
          ...run,
          startedAt: run.startedAt.toISOString(),
          finishedAt: run.finishedAt?.toISOString() ?? null,
        })),
      }}
    />
  );
}
