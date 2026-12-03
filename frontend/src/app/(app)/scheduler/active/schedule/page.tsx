/** The active bootcamp's Schedule tab: the same schedule screen as /scheduler/{id}. */

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { WideView } from "@/components/wide-view";
import { activeBootcamp } from "@/lib/scheduler/bootcamps";
import { loadSchedule } from "@/lib/scheduler/schedule";
import { mayReadBootcamp } from "@/lib/scheduler/staff-access";
import { BootcampScheduleScreen } from "../../[id]/schedule-page";
import { activeTabGate } from "../gate";

export const metadata: Metadata = { title: "Schedule" };

export default async function ActiveSchedulePage() {
  const user = await activeTabGate("/scheduler/active/schedule");
  const viewer = { id: user.id, email: user.email ?? "", access: user.access };

  const active = await activeBootcamp();
  if (!active) {
    return (
      <div className="rounded-2xl border bg-card px-5 py-8 text-center text-sm text-muted-foreground shadow-sm">
        No bootcamp is active. Set one to Active in the Scheduler and its schedule shows here.
      </div>
    );
  }
  // Someone on another bootcamp's Additional Staff sees the Scheduler, but not this bootcamp's schedule.
  if (!(await mayReadBootcamp(viewer, active.id))) notFound();
  const schedule = await loadSchedule(active.id);
  if (!schedule) notFound();

  return (
    <WideView>
      <BootcampScheduleScreen schedule={schedule} viewer={viewer} />
    </WideView>
  );
}
