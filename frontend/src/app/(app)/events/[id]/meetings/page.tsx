/** The Meetings tab: the Google meetings made for each day of each track, and every sync and preview. */

import { notFound } from "next/navigation";
import { atLeast } from "@/lib/events/levels";
import { eventMeetingsSettings, listEventMeetingRuns } from "@/lib/events/meetings";
import { eventPageGate } from "@/lib/events/page-gate";
import { EVENT_MEETING_RUN_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { EventMeetingsView } from "./event-meetings-view";

export const dynamic = "force-dynamic";

export default async function EventMeetingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { level } = await eventPageGate(id);
  const query = parseListQuery(await searchParams, EVENT_MEETING_RUN_LIST);
  const [settings, page] = await Promise.all([eventMeetingsSettings(id), listEventMeetingRuns(id, query)]);
  if (!settings) notFound();
  return (
    <EventMeetingsView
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
