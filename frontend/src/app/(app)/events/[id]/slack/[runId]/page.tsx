/** One of an event's Slack syncs: its result, then what it did, and to whom, a page at a time. */

import { notFound } from "next/navigation";
import { z } from "zod";
import { countSlackSyncChanges, getSlackSyncRun, isSlackChangeKind, listSlackSyncChanges } from "@/lib/cohorts/slack-sync";
import { eventPageGate } from "@/lib/events/page-gate";
import { SLACK_SYNC_CHANGE_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { RunDetailView } from "@/app/(app)/scheduler/active/slack/[id]/run-view";

export default async function EventSlackRunPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; runId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id, runId } = await params;
  await eventPageGate(id);
  const run = z.string().uuid().safeParse(runId).success ? await getSlackSyncRun(runId) : null;
  if (!run || run.eventId !== id) notFound();

  const asked = await searchParams;
  const query = parseListQuery(asked, SLACK_SYNC_CHANGE_LIST);
  const kind = isSlackChangeKind(asked.kind) ? asked.kind : null;
  const [page, counts] = await Promise.all([listSlackSyncChanges(run.id, query, kind), countSlackSyncChanges(run.id)]);
  return (
    <RunDetailView
      run={{ ...run, startedAt: run.startedAt.toISOString(), finishedAt: run.finishedAt?.toISOString() ?? null }}
      query={query}
      kind={kind}
      counts={counts}
      page={{ ...page, rows: page.rows.map((c) => ({ ...c, at: c.at.toISOString() })) }}
      back={{ href: `/events/${id}/slack`, label: "Slack" }}
    />
  );
}
