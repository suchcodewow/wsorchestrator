/**
 * The active bootcamp: its heading above its tabs, for whichever bootcamp is
 * active when it loads, so a bookmark or a tab left open follows the Scheduler
 * from one to the next. The tabs show with no bootcamp active too, since the
 * Cohort, its channel contacts and Slack's settings outlast any one bootcamp.
 */

import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { CURRENT_TRACKS, currentCohortSummary } from "@/lib/evals/current-cohort";
import { canSeeCurrentCohort, canSeeScheduler } from "@/lib/roles";
import { activeBootcamp } from "@/lib/scheduler/bootcamps";
import { BootcampHeading } from "../[id]/bootcamp-heading";
import { BackToScheduler } from "../[id]/schedule-page";
import { ActiveBootcampTabs } from "./active-tabs";
import { visibleActiveBootcampTabs } from "./tabs";

export const metadata: Metadata = { title: "Active bootcamp" };

export default async function ActiveBootcampLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  if (!canSeeScheduler(session.user.access)) notFound();

  const [active, cohortCount] = await Promise.all([
    activeBootcamp(),
    canSeeCurrentCohort(session.user.access)
      ? currentCohortSummary().then(({ counts }) => CURRENT_TRACKS.reduce((n, t) => n + counts.bootcamp[t] + counts.intermediate[t], 0))
      : 0,
  ]);

  return (
    <div className="space-y-8">
      <div className="space-y-2">
        <BackToScheduler />
        {active ? (
          <BootcampHeading
            id={active.id}
            startDate={active.startDate}
            viewer={{ access: session.user.access, email: session.user.email ?? null }}
          />
        ) : (
          <h1 className="text-3xl font-medium tracking-tight">Active bootcamp</h1>
        )}
      </div>

      <ActiveBootcampTabs hrefs={visibleActiveBootcampTabs(session.user.access).map((t) => t.href)} cohortCount={cohortCount} />

      {children}
    </div>
  );
}
