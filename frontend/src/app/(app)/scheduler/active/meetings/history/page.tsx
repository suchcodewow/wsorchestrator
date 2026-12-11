/** The Meetings tab's History: every sync and preview of the active bootcamp, a page at a time. */

import { BOOTCAMP_MEETING_RUN_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { listBootcampMeetingRuns } from "@/lib/scheduler/bootcamp-meetings";
import { activeBootcamp } from "@/lib/scheduler/bootcamps";
import { BootcampMeetingsHistoryView } from "../meetings-history-view";
import { activeTabGate } from "../../gate";

export const dynamic = "force-dynamic";

export default async function MeetingsHistoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await activeTabGate("/scheduler/active/meetings");
  const active = await activeBootcamp();
  if (!active) return <p className="text-sm text-muted-foreground">No bootcamp is active in the Scheduler.</p>;
  const query = parseListQuery(await searchParams, BOOTCAMP_MEETING_RUN_LIST);
  const page = await listBootcampMeetingRuns(active.id, query);
  return (
    <BootcampMeetingsHistoryView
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
