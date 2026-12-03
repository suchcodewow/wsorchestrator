/** The Schedule tab: the event's tracks on the same schedule screen a bootcamp has. */

import { notFound } from "next/navigation";
import { WideView } from "@/components/wide-view";
import { atLeast } from "@/lib/events/levels";
import { eventPageGate } from "@/lib/events/page-gate";
import { loadEventSchedule } from "@/lib/events/schedule";
import { ScheduleScreen } from "../../../scheduler/[id]/schedule-screen";

export default async function EventSchedulePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { user, level } = await eventPageGate(id);
  const schedule = await loadEventSchedule(id);
  if (!schedule) notFound();
  return (
    <WideView>
      <ScheduleScreen
        schedule={schedule}
        canManage={atLeast(level, "edit")}
        canManageStaff={atLeast(level, "admin")}
        viewer={{ id: user.id, email: user.email ?? "" }}
      />
    </WideView>
  );
}
