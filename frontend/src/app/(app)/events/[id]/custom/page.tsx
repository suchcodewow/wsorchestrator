/** The Custom tab: the event's custom jobs, what they last did, and (for administrators) adding and running them. */

import { notFound } from "next/navigation";
import { db } from "@/db";
import { events } from "@/db/schema";
import { eq } from "drizzle-orm";
import { listCustomJobs } from "@/lib/events/custom-jobs/jobs";
import { atLeast } from "@/lib/events/levels";
import { eventPageGate } from "@/lib/events/page-gate";
import { EVENT_CUSTOM_JOBS_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { EventCustomView } from "./event-custom-view";

export const dynamic = "force-dynamic";

export default async function EventCustomPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { level } = await eventPageGate(id);
  const query = parseListQuery(await searchParams, EVENT_CUSTOM_JOBS_LIST);
  const [[event], page] = await Promise.all([
    db.select({ status: events.status }).from(events).where(eq(events.id, id)),
    listCustomJobs(id, query),
  ]);
  if (!event) notFound();
  return (
    <EventCustomView
      eventId={id}
      active={event.status === "active"}
      canManage={atLeast(level, "admin")}
      query={query}
      page={{ ...page, rows: page.rows.map((job) => ({ ...job, lastStartedAt: job.lastStartedAt?.toISOString() ?? null })) }}
    />
  );
}
