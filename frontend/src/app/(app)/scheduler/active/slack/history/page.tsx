/** The Slack tab's History: the sync log, a page at a time. */

import { listSlackSyncRuns } from "@/lib/cohorts/slack-sync";
import { SLACK_SYNC_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { SlackHistoryView } from "../slack-history-view";
import { activeTabGate } from "../../gate";

export default async function SlackHistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await activeTabGate("/scheduler/active/slack");
  const query = parseListQuery(await searchParams, SLACK_SYNC_LIST);
  const page = await listSlackSyncRuns(query);

  return (
    <SlackHistoryView
      query={query}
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
