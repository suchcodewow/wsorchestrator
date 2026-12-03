"use client";

/**
 * A read-only look at the survey a track-day's "Assign Surveys" sends, as an
 * attendee would see it: each session of the day on the stage's tracks that
 * their group is taught, or on an event every session of the track's day,
 * then the two questions about the day. Open to anyone who can view the
 * schedule; nothing in it can be answered or saved.
 */

import { useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { SurveySession } from "@/db/schema";
import { Feedback, Rating } from "@/app/intake/surveys/[id]/survey-form";
import type { SessionRow } from "@/lib/scheduler/schedule";
import { TRACK_LABELS, stageOf } from "@/lib/scheduler/timeline";
import {
  SURVEY_AUDIENCE_LABELS,
  SURVEY_QUESTIONS,
  SURVEY_STAGE_LABELS,
  eventSurveySessions,
  surveyAudiencesOf,
  surveyDate,
  surveySessionLine,
  surveySessions,
} from "@/lib/surveys/survey-values";
import type { BoardColumn } from "./board";

const noop = () => {};

/** What a track-day's preview shows: the line under its title, and each group's survey, the sessions it asks about. */
export type SurveyPreviewContent = { subtitle: string; groups: { key: string; label: string; asked: SurveySession[] }[] };

/** The day's sessions with their leaders' names, as a survey copies them. */
const withLeaders = (sessions: SessionRow[], day: number) =>
  sessions.filter((s) => s.day === day).map((s) => ({ ...s, leader: s.staff.find((x) => x.leader)?.fullName }));

/** A bootcamp track-day's surveys: one for each group its class teaches. */
export function bootcampSurveyPreview(column: BoardColumn, sessions: SessionRow[]): SurveyPreviewContent {
  const stage = stageOf(column.track);
  return {
    subtitle: `${SURVEY_STAGE_LABELS[stage]} · ${TRACK_LABELS[column.track]} · ${surveyDate(column.date)}`,
    groups: surveyAudiencesOf(column.track).map((audience) => ({
      key: audience,
      label: SURVEY_AUDIENCE_LABELS[audience],
      asked: surveySessions(withLeaders(sessions, column.day), stage, audience),
    })),
  };
}

/** An event track-day's survey: one, for everyone on the track. */
export function eventSurveyPreview(column: BoardColumn, sessions: SessionRow[], trackName: string): SurveyPreviewContent {
  return {
    subtitle: `${trackName} · ${surveyDate(column.date)}`,
    groups: [{ key: "all", label: trackName, asked: eventSurveySessions(withLeaders(sessions, column.day), column.track) }],
  };
}

export function SurveyPreview({
  column,
  content,
  sent,
  onClose,
}: {
  column: BoardColumn | null;
  /** What the column's surveys ask. */
  content: SurveyPreviewContent | null;
  /** Whether this day's surveys have already gone out, with the sessions they were sent with. */
  sent: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog open={column !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-w-2xl flex-col overflow-hidden">
        {column && content && <Body key={column.key} day={column.day} content={content} sent={sent} />}
      </DialogContent>
    </Dialog>
  );
}

function Body({ day, content, sent }: { day: number; content: SurveyPreviewContent; sent: boolean }) {
  const [shown, setShown] = useState(content.groups[0]!.key);
  const asked = (content.groups.find((g) => g.key === shown) ?? content.groups[0]!).asked;

  return (
    <>
      <DialogHeader>
        <DialogTitle>Day {day} survey preview</DialogTitle>
        <DialogDescription>{content.subtitle}</DialogDescription>
      </DialogHeader>

      {content.groups.length > 1 && (
        <div className="flex gap-2" role="group" aria-label="Who the survey is for">
          {content.groups.map((g) => (
            <Button
              key={g.key}
              type="button"
              size="sm"
              variant={g.key === shown ? "default" : "outline"}
              aria-pressed={g.key === shown}
              onClick={() => setShown(g.key)}
            >
              {g.label}
            </Button>
          ))}
        </div>
      )}
      <div className="min-h-0 divide-y overflow-y-auto rounded-2xl border bg-card">
        {asked.map((s) => (
          <div key={s.id} className="space-y-4 px-5 py-4">
            <div className="space-y-0.5">
              <p className="text-base font-medium">
                {s.emoji && <span className="mr-1.5">{s.emoji}</span>}
                {s.name}
              </p>
              <p className="text-xs text-muted-foreground">{surveySessionLine(s)}</p>
            </div>
            <Rating
              name={`preview-${s.id}`}
              question={SURVEY_QUESTIONS.sessionRating}
              value={undefined}
              missing={false}
              onChange={noop}
              disabled
            />
            <Feedback question={SURVEY_QUESTIONS.sessionFeedback} value="" onChange={noop} disabled />
          </div>
        ))}
        <div className="space-y-4 px-5 py-4">
          <p className="text-base font-medium">The day overall</p>
          <Rating name="preview-day" question={SURVEY_QUESTIONS.dayRating} value={undefined} missing={false} onChange={noop} disabled />
          <Feedback question={SURVEY_QUESTIONS.dayChange} value="" onChange={noop} disabled />
        </div>
      </div>

      <p className="text-xs text-muted-foreground">
        {asked.length === 0
          ? "No sessions are taught to this group that day, so no one would be sent a survey."
          : `${asked.length} session${asked.length === 1 ? "" : "s"} asked about.`}
        {sent && " The surveys already sent keep the sessions they were sent with, whatever the schedule says now."}
      </p>
    </>
  );
}
