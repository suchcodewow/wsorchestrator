/** One of the active bootcamp's Meetings syncs: its result, then what it did, and to whom, a page at a time. */

import { notFound } from "next/navigation";
import { z } from "zod";
import { BOOTCAMP_MEETING_CHANGE_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { getBootcampMeetingRun, listBootcampMeetingChanges } from "@/lib/scheduler/bootcamp-meetings";
import { BootcampMeetingRunView } from "./run-view";
import { activeTabGate } from "../../gate";

export default async function BootcampMeetingRunPage({
  params,
  searchParams,
}: {
  params: Promise<{ runId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await activeTabGate("/scheduler/active/meetings");
  const { runId } = await params;
  const run = z.string().uuid().safeParse(runId).success ? await getBootcampMeetingRun(runId) : null;
  if (!run) notFound();
  const query = parseListQuery(await searchParams, BOOTCAMP_MEETING_CHANGE_LIST);
  const page = await listBootcampMeetingChanges(run.id, query);
  return (
    <BootcampMeetingRunView
      run={{ ...run, startedAt: run.startedAt.toISOString(), finishedAt: run.finishedAt?.toISOString() ?? null }}
      query={query}
      page={{ ...page, rows: page.rows.map((c) => ({ ...c, at: c.at.toISOString() })) }}
    />
  );
}
