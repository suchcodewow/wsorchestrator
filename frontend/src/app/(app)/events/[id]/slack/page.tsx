/** The Slack tab: the event's channel, syncing the roster into it, and every sync and preview. */

import { notFound } from "next/navigation";
import { listSlackSyncRuns } from "@/lib/cohorts/slack-sync";
import { atLeast } from "@/lib/events/levels";
import { eventPageGate } from "@/lib/events/page-gate";
import { eventSlackSettings } from "@/lib/events/slack";
import { SLACK_SYNC_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { EventSlackView } from "./event-slack-view";

export const dynamic = "force-dynamic";

export default async function EventSlackPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { level } = await eventPageGate(id);
  const query = parseListQuery(await searchParams, SLACK_SYNC_LIST);
  const [settings, page] = await Promise.all([eventSlackSettings(id), listSlackSyncRuns(query, id)]);
  if (!settings) notFound();
  return (
    <EventSlackView
      eventId={id}
      settings={settings}
      canManage={atLeast(level, "edit")}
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
