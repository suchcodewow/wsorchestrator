/**
 * The page around one bootcamp's schedule, once it is loaded: shown at
 * /scheduler/{id}, and on the Schedule tab of /scheduler/active for whichever bootcamp is active.
 * It spans the width beside the sidebar, so each track's column has room.
 */

import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { WideView } from "@/components/wide-view";
import type { Access } from "@/lib/roles";
import { mayEditBootcamp } from "@/lib/scheduler/staff-access";
import type { Schedule } from "@/lib/scheduler/schedule";
import { BootcampHeading } from "./bootcamp-heading";
import { ScheduleScreen } from "./schedule-screen";

const MONTH_YEAR = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

export async function SchedulePage({ schedule, viewer }: { schedule: Schedule; viewer: { id: string; email: string; access: Access } }) {
  return (
    <WideView className="space-y-6">
      <div className="space-y-2">
        <BackToScheduler />
        <BootcampHeading id={schedule.bootcamp.id} startDate={schedule.bootcamp.startDate} viewer={viewer} />
      </div>
      <BootcampScheduleScreen schedule={schedule} viewer={viewer} />
    </WideView>
  );
}

/** The schedule screen alone, for the active bootcamp's Schedule tab, whose layout holds the heading. */
export async function BootcampScheduleScreen({
  schedule,
  viewer,
}: {
  schedule: Schedule;
  viewer: { id: string; email: string; access: Access };
}) {
  return (
    <ScheduleScreen
      key={scheduleKey(schedule.bootcamp)}
      schedule={schedule}
      // A Training administrator, or Edit on its Additional Staff; only the administrator changes who is on it.
      canManage={await mayEditBootcamp(viewer, schedule.bootcamp.id)}
      viewer={viewer}
    />
  );
}

/** A bootcamp by the month it starts, as "Jun 2026 Bootcamp". */
export function bootcampTitle(startDate: string): string {
  return `${MONTH_YEAR.format(new Date(`${startDate}T00:00:00Z`))} Bootcamp`;
}

export function BackToScheduler() {
  return (
    <Link
      href="/scheduler"
      className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
    >
      <ChevronLeft className="size-4" />
      Scheduler
    </Link>
  );
}

/** Changes when the bootcamp's dates do, so the board is drawn afresh after its heading's Edit saves them. */
function scheduleKey(b: Schedule["bootcamp"]): string {
  return [b.startDate, b.btcDays, b.intDays, b.btcStartDay, b.intStartDay].join("|");
}
