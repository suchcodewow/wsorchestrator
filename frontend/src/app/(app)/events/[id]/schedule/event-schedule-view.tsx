"use client";

/**
 * An event's schedule on the Training scheduler's board, with what an event
 * adds to it: an "Assign Surveys" button at the foot of each day of each
 * track, sending that day's survey to everyone on the roster attending the
 * track, and "Send Superlatives" for the whole roster.
 */

import type { ComponentProps } from "react";
import type { EventSchedule } from "@/lib/events/schedule";
import type { SuperlativeStatus } from "@/lib/surveys/superlative-values";
import type { EventSurveyDayStatus } from "@/lib/surveys/survey-values";
import { everyDay } from "../../../scheduler/[id]/days";
import { ScheduleBoard, type Extras, type ExtrasContext } from "../../../scheduler/[id]/schedule-view";
import { SuperlativesButton } from "../../../scheduler/[id]/superlatives-button";
import { useSurveyButtons } from "../../../scheduler/[id]/surveys";

type EventExtrasInput = {
  surveys: EventSurveyDayStatus[];
  /** Whether the event's superlatives are out, and how many superlatives the standing list has to send. */
  superlatives: { status: SuperlativeStatus | null; listed: number };
};

/** An event's surveys and superlatives. Called by the board on every render, as `useExtras`, so its hooks keep their order. */
function useEventExtras(ctx: ExtrasContext, input: unknown): Extras {
  const { event } = ctx.schedule as EventSchedule;
  const { surveys, superlatives } = input as EventExtrasInput;
  const surveyButtons = useSurveyButtons({
    of: { kind: "event", eventId: event.id, days: surveys, trackNames: Object.fromEntries(event.tracks.map((t) => [t.id, t.name])) },
    sessions: everyDay(ctx.days).flat(),
    canManage: ctx.canManage,
    onNotice: ctx.setNotice,
  });
  return {
    footerAction: surveyButtons.dayButton,
    toolbarEnd: (
      <SuperlativesButton
        of={{ kind: "event", id: event.id }}
        initial={superlatives.status}
        listed={superlatives.listed}
        canManage={ctx.canManage}
        onNotice={ctx.setNotice}
      />
    ),
    below: surveyButtons.preview,
  };
}

export function EventScheduleView({
  surveys,
  superlatives,
  ...board
}: Omit<ComponentProps<typeof ScheduleBoard>, "useExtras" | "extrasInput"> & EventExtrasInput) {
  return <ScheduleBoard {...board} useExtras={useEventExtras} extrasInput={{ surveys, superlatives }} />;
}
