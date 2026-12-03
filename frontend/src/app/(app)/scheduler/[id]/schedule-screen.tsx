/**
 * The one schedule screen, for a bootcamp or an event: loads what the board
 * needs besides the schedule itself, the session types to add from, the
 * surveys and superlatives out, and whichever of checklists, copying and
 * editing the schedule has, then draws `ScheduleView`. The bootcamp page and
 * an event's Schedule tab each put it in their own frame.
 */

import { cookies } from "next/headers";
import type { EventSchedule } from "@/lib/events/schedule";
import { checklistCounts, checklistMarks } from "@/lib/scheduler/checklist";
import { facilityPicks } from "@/lib/scheduler/facilities";
import { copySources, type Schedule } from "@/lib/scheduler/schedule";
import { parseScheduleCondensed, parseScheduleView, SCHEDULE_CONDENSED_COOKIE, SCHEDULE_VIEW_COOKIE } from "@/lib/scheduler/schedule-prefs";
import { allSessionTypes } from "@/lib/scheduler/session-types";
import { eventSurveyDays } from "@/lib/surveys/event-surveys";
import { getSuperlativeList, superlativeStatusOf } from "@/lib/surveys/superlatives";
import { copySourcesOn } from "@/lib/scheduler/schedules";
import { surveyDays } from "@/lib/surveys/surveys";
import { ScheduleView, type ScheduleFeatures } from "./schedule-view";

export async function ScheduleScreen({
  schedule,
  canManage,
  canManageStaff,
  viewer,
}: {
  schedule: Schedule | EventSchedule;
  /** Whether they may change it: a Training administrator or Edit on a bootcamp, Edit on an event. */
  canManage: boolean;
  /** Whether they may change who is on its Additional Staff too. */
  canManageStaff: boolean;
  viewer: { id: string; email: string };
}) {
  const bootcamp = "bootcamp" in schedule ? schedule.bootcamp : null;
  const ref = bootcamp
    ? ({ kind: "bootcamp", id: bootcamp.id } as const)
    : ({ kind: "event", id: (schedule as EventSchedule).event.id } as const);
  const [types, superlatives, superlativeList, cookieJar] = await Promise.all([
    canManage ? allSessionTypes() : [],
    superlativeStatusOf(ref),
    canManage ? getSuperlativeList() : null,
    cookies(),
  ]);
  const common = { superlatives: { status: superlatives, listed: superlativeList?.superlatives.length ?? 0 } };
  let features: ScheduleFeatures;
  if (bootcamp) {
    const [days, counts, marks, sources, facilities] = await Promise.all([
      surveyDays(bootcamp.id),
      checklistCounts(bootcamp.id),
      checklistMarks(bootcamp.id),
      canManage ? copySources(bootcamp.id) : [],
      canManage ? facilityPicks() : [],
    ]);
    features = {
      ...common,
      surveys: { kind: "bootcamp", bootcampId: bootcamp.id, days },
      checklist: { counts, marks },
      copy: { sources },
      editBootcamp: { facilities, canManageStaff },
    };
  } else {
    const { event } = schedule as EventSchedule;
    const [counts, marks, sources] = await Promise.all([checklistCounts(ref), checklistMarks(ref), canManage ? copySourcesOn(ref) : []]);
    features = {
      ...common,
      checklist: { counts, marks },
      copy: { sources },
      surveys: {
        kind: "event",
        eventId: event.id,
        days: await eventSurveyDays(event.id),
        trackNames: Object.fromEntries(event.tracks.map((t) => [t.id, t.name])),
      },
    };
  }
  return (
    <ScheduleView
      initial={schedule}
      types={types}
      canManage={canManage}
      viewerId={viewer.id}
      viewerEmail={viewer.email}
      initialView={parseScheduleView(cookieJar.get(SCHEDULE_VIEW_COOKIE)?.value)}
      initialCondensed={parseScheduleCondensed(cookieJar.get(SCHEDULE_CONDENSED_COOKIE)?.value)}
      features={features}
    />
  );
}
