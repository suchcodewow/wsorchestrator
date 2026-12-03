/**
 * The page around one bootcamp's schedule, once it is loaded: shown at
 * /scheduler/{id}, and at /scheduler/active for whichever bootcamp is active.
 * It spans the width beside the sidebar, so each track's column has room.
 */

import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { WideView } from "@/components/wide-view";
import { canManageTrainingSettings, type Access } from "@/lib/roles";
import { mayEditBootcamp } from "@/lib/scheduler/staff-access";
import type { Schedule } from "@/lib/scheduler/schedule";
import { ScheduleScreen } from "./schedule-screen";

const MONTH_YEAR = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

export async function SchedulePage({ schedule, viewer }: { schedule: Schedule; viewer: { id: string; email: string; access: Access } }) {
  const { bootcamp } = schedule;
  return (
    <WideView className="space-y-6">
      <div className="space-y-2">
        <BackToScheduler />
        <h1 className="text-3xl font-medium tracking-tight">{MONTH_YEAR.format(new Date(`${bootcamp.startDate}T00:00:00Z`))} Bootcamp</h1>
      </div>
      <ScheduleScreen
        schedule={schedule}
        // A Training administrator, or Edit on its Additional Staff; only the administrator changes who is on it.
        canManage={await mayEditBootcamp(viewer, bootcamp.id)}
        canManageStaff={canManageTrainingSettings(viewer.access)}
        viewer={viewer}
      />
    </WideView>
  );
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
