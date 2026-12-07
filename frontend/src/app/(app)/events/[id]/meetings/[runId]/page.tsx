/** One of an event's Meetings syncs: its result, then what it did, and to whom, a page at a time. */

import { notFound } from "next/navigation";
import { z } from "zod";
import { getEventMeetingRun, listEventMeetingChanges } from "@/lib/events/meetings";
import { eventPageGate } from "@/lib/events/page-gate";
import { EVENT_MEETING_CHANGE_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { EventMeetingRunView } from "./run-view";

export default async function EventMeetingRunPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; runId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id, runId } = await params;
  await eventPageGate(id);
  const run = z.string().uuid().safeParse(runId).success ? await getEventMeetingRun(runId) : null;
  if (!run || run.eventId !== id) notFound();
  const query = parseListQuery(await searchParams, EVENT_MEETING_CHANGE_LIST);
  const page = await listEventMeetingChanges(run.id, query);
  return (
    <EventMeetingRunView
      eventId={id}
      run={{ ...run, startedAt: run.startedAt.toISOString(), finishedAt: run.finishedAt?.toISOString() ?? null }}
      query={query}
      page={{ ...page, rows: page.rows.map((c) => ({ ...c, at: c.at.toISOString() })) }}
    />
  );
}
