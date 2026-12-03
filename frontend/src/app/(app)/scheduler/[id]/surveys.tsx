"use client";

/**
 * The schedule's "Assign Surveys" button, at the foot of each day of each
 * track. A manager presses it, and confirms, to send that day's surveys to the
 * class; it then becomes "Unassign Surveys", which takes the day back from
 * attendees but keeps every answer given. Everyone else sees "Surveys Sent";
 * both say how many have answered on hover. The
 * server announces them in the class's Slack channel; the manager is told
 * only when that did not happen. An eye beside each, for everyone who can
 * see the schedule, previews the survey it sends.
 *
 * An event's schedule has the same buttons, sending a track-day's survey to
 * everyone on the roster attending that track; `kind` says which.
 */

import { useState, type ReactNode } from "react";
import { Check, ClipboardList, Eye, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { confirmDialog } from "@/components/ui/confirm";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { SessionRow } from "@/lib/scheduler/schedule";
import { TRACK_LABELS, stageOf } from "@/lib/scheduler/timeline";
import { trackDaySent, type EventSurveyDayStatus, type SurveyDayStatus, type SurveySlackOutcome } from "@/lib/surveys/survey-values";
import type { BoardColumn } from "./board";
import { SurveyPreview, bootcampSurveyPreview, eventSurveyPreview } from "./survey-preview";

const ERRORS: Record<string, string> = {
  impersonating: "You are viewing the app as someone else, so surveys cannot be sent.",
  no_such_day: "That track no longer runs that day. Refresh the page.",
};

/** Whose schedule the buttons are on, and what each one's surveys are. */
export type SurveyButtonsKind =
  | { kind: "bootcamp"; bootcampId: string; days: SurveyDayStatus[] }
  | { kind: "event"; eventId: string; days: EventSurveyDayStatus[]; trackNames: Record<string, string> };

/** How many a column's surveys went to and how many answered; null while the column has none out. */
function statusOf(
  of: SurveyButtonsKind,
  days: SurveyButtonsKind["days"],
  column: BoardColumn,
): { assigned: number; answered: number } | null {
  if (of.kind === "event") return (days as EventSurveyDayStatus[]).find((d) => d.track === column.track && d.day === column.day) ?? null;
  const bootcampDays = days as SurveyDayStatus[];
  if (!trackDaySent(bootcampDays, column.track, column.day)) return null;
  return bootcampDays.find((d) => d.day === column.day && d.stage === stageOf(column.track)) ?? null;
}

/** Why the channel was not pinged, when it was not. */
function slackNotice({ channel, status, error }: SurveySlackOutcome): string | null {
  switch (status) {
    case "posted":
      return null;
    case "dry_run":
      return `Surveys sent. The Slack sync is in dry run, so #${channel} was not pinged.`;
    case "no_channel":
      return `Surveys sent, but #${channel} has not been made yet, so no one was pinged in Slack.`;
    case "not_connected":
      return `Surveys sent, but Slack is not connected, so #${channel} was not pinged.`;
    case "failed":
      return `Surveys sent, but Slack refused the ping to #${channel} (${error ?? "unknown error"}).`;
  }
}

export function useSurveyButtons({
  of,
  sessions,
  canManage,
  onNotice,
}: {
  of: SurveyButtonsKind;
  /** Every session on the schedule, as it now stands, for the preview. */
  sessions: SessionRow[];
  canManage: boolean;
  onNotice: (message: string) => void;
}): { dayButton: (column: BoardColumn) => ReactNode; preview: ReactNode } {
  const { days } = of;
  const endpoint = of.kind === "bootcamp" ? `/api/scheduler/bootcamps/${of.bootcampId}/surveys` : `/api/events/${of.eventId}/surveys`;
  const trackLabel = (column: BoardColumn) =>
    of.kind === "bootcamp" ? TRACK_LABELS[column.track] : (of.trackNames[column.track] ?? "Track");
  const errors: Record<string, string> = {
    ...ERRORS,
    not_found: of.kind === "bootcamp" ? "This bootcamp no longer exists." : "This event no longer exists.",
  };
  const [sent, setSent] = useState<SurveyButtonsKind["days"]>(days);
  // A refresh of the page brings days that replace what was kept here.
  const [seen, setSeen] = useState(days);
  if (seen !== days) {
    setSeen(days);
    setSent(days);
  }
  const [busy, setBusy] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState<BoardColumn | null>(null);

  async function unassign(column: BoardColumn) {
    const label = `${trackLabel(column)}, Day ${column.day}`;
    const confirmed = await confirmDialog({
      title: "Unassign these surveys?",
      description: `Attendees will no longer see the surveys for ${label}. Answers already given are kept.`,
      confirmLabel: "Unassign",
      destructive: true,
    });
    if (!confirmed) return;
    setBusy(column.key);
    try {
      const res = await fetch(endpoint, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ track: column.track, day: column.day }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        onNotice(errors[body?.error ?? ""] ?? `Could not unassign the surveys (${res.status}).`);
        return;
      }
      setSent(body.days);
    } catch {
      onNotice("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  async function assign(column: BoardColumn) {
    const confirmed = await confirmDialog({
      title: "Do you want to assign this now?",
      description:
        of.kind === "bootcamp"
          ? `The surveys for ${trackLabel(column)}, Day ${column.day} will be sent to the class.`
          : `The survey for ${trackLabel(column)}, Day ${column.day} will be sent to everyone on the roster attending ${trackLabel(column)}.`,
      confirmLabel: "Assign",
    });
    if (!confirmed) return;
    setBusy(column.key);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ track: column.track, day: column.day }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        onNotice(errors[body?.error ?? ""] ?? `Could not send the surveys (${res.status}).`);
        return;
      }
      setSent(body.days);
      const notices = [
        body.surveys.some((s: { hasMore: boolean }) => s.hasMore)
          ? `${trackLabel(column)} has more attendees than a survey takes; some were not sent one.`
          : null,
        body.slack ? slackNotice(body.slack) : null,
      ].filter(Boolean);
      if (notices.length > 0) onNotice(notices.join(" "));
    } catch {
      onNotice("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  const previewButton = (column: BoardColumn, label: string) => (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="size-7 text-muted-foreground"
            aria-label={`Preview the survey for ${label}`}
            onClick={() => setPreviewing(column)}
          >
            <Eye className="size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Preview survey</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );

  return {
    preview: (
      <SurveyPreview
        column={previewing}
        content={
          previewing &&
          (of.kind === "bootcamp"
            ? bootcampSurveyPreview(previewing, sessions)
            : eventSurveyPreview(previewing, sessions, trackLabel(previewing)))
        }
        sent={previewing ? statusOf(of, sent, previewing) !== null : false}
        onClose={() => setPreviewing(null)}
      />
    ),
    dayButton: (column) => {
      const label = `${trackLabel(column)}, Day ${column.day}`;
      const status = statusOf(of, sent, column);
      if (status) {
        const answered = `${status.answered} of ${status.assigned} answered`;
        return (
          <span className="flex items-center gap-1.5">
            {canManage ? (
              // In place of "Surveys Sent": a day column has no room for both.
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs"
                disabled={busy !== null}
                title={answered}
                aria-label={`Unassign surveys for ${label}`}
                onClick={() => void unassign(column)}
              >
                {busy === column.key && <Loader2 className="size-3.5 animate-spin" />}
                Unassign Surveys
              </Button>
            ) : (
              <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground" title={answered}>
                <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                Surveys Sent
              </span>
            )}
            {previewButton(column, label)}
          </span>
        );
      }
      if (!canManage) return previewButton(column, label);
      return (
        <span className="flex items-center gap-1.5">
          <Button
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            disabled={busy !== null}
            aria-label={`Assign surveys for ${label}`}
            onClick={() => void assign(column)}
          >
            {busy === column.key ? <Loader2 className="size-3.5 animate-spin" /> : <ClipboardList className="size-3.5" />}
            Assign Surveys
          </Button>
          {previewButton(column, label)}
        </span>
      );
    },
  };
}
