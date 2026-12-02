/** The Schedule tab: each track's days on the Training scheduler's board. */

import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { WideView } from "@/components/wide-view";
import { atLeast } from "@/lib/events/levels";
import { eventPageGate } from "@/lib/events/page-gate";
import { loadEventSchedule } from "@/lib/events/schedule";
import { parseScheduleCondensed, parseScheduleView, SCHEDULE_CONDENSED_COOKIE, SCHEDULE_VIEW_COOKIE } from "@/lib/scheduler/schedule-prefs";
import { allSessionTypes } from "@/lib/scheduler/session-types";
import { ScheduleBoard } from "../../../scheduler/[id]/schedule-view";

export default async function EventSchedulePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { user, level } = await eventPageGate(id);
  const canManage = atLeast(level, "edit");
  const [schedule, types, cookieJar] = await Promise.all([loadEventSchedule(id), canManage ? allSessionTypes() : [], cookies()]);
  if (!schedule) notFound();
  return (
    <WideView>
      <ScheduleBoard
        initial={schedule}
        types={types}
        canManage={canManage}
        viewerId={user.id}
        viewerEmail={user.email ?? ""}
        initialView={parseScheduleView(cookieJar.get(SCHEDULE_VIEW_COOKIE)?.value)}
        initialCondensed={parseScheduleCondensed(cookieJar.get(SCHEDULE_CONDENSED_COOKIE)?.value)}
      />
    </WideView>
  );
}
