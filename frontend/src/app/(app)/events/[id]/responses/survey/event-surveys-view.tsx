"use client";

/**
 * An event's surveys: its superlatives, then each track-day's survey with how
 * many have answered and the day's average rating. A row opens the survey's
 * results.
 */

import Link from "next/link";
import { motion } from "framer-motion";
import { Trophy } from "lucide-react";
import { HEADER_ROW, LINK_ROW, PlainHeader, useRowLink } from "@/components/data-table";
import { riseChild, staggerParent } from "@/lib/motion";
import type { EventSuperlativesCard, EventSurveyResultCard } from "@/lib/surveys/event-surveys";
import { EVENT_SUPERLATIVES_TITLE } from "@/lib/surveys/superlative-values";
import { formatAverage, surveyDate } from "@/lib/surveys/survey-values";

export function EventSurveysView({
  eventId,
  surveys,
  superlatives,
}: {
  eventId: string;
  surveys: EventSurveyResultCard[];
  superlatives: EventSuperlativesCard | null;
}) {
  const rowLink = useRowLink();
  const base = `/events/${eventId}/responses/survey`;
  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-6">
      {superlatives && (
        <motion.div variants={riseChild}>
          <Link
            href={`${base}/superlatives/${superlatives.id}`}
            className="group flex items-center justify-between gap-3 rounded-2xl border bg-card px-5 py-2.5 shadow-sm transition-colors hover:bg-muted/30"
          >
            <span className="flex items-center gap-1.5 font-medium group-hover:underline">
              <Trophy className="size-4 text-brand" />
              {EVENT_SUPERLATIVES_TITLE}
            </span>
            <span className="text-sm text-muted-foreground tabular-nums">
              {superlatives.responses} of {superlatives.assigned} voted
              {superlatives.unassigned && " · unassigned"}
            </span>
          </Link>
        </motion.div>
      )}

      <motion.div variants={riseChild} className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-140 text-sm">
            <thead>
              <tr className={HEADER_ROW}>
                <PlainHeader>Survey</PlainHeader>
                <PlainHeader className="w-56">Date</PlainHeader>
                <PlainHeader className="w-32">Answered</PlainHeader>
                <PlainHeader className="w-32">Day overall</PlainHeader>
              </tr>
            </thead>
            <tbody>
              {surveys.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-5 py-8 text-center text-muted-foreground">
                    No surveys sent yet.
                  </td>
                </tr>
              )}
              {surveys.map((r) => (
                <tr key={r.id} className={LINK_ROW} onClick={rowLink(`${base}/${r.id}`)}>
                  <td className="px-5 py-2.5">
                    <Link href={`${base}/${r.id}`} className="font-medium group-hover:underline">
                      {r.trackName}, Day {r.day}
                    </Link>
                    {r.unassigned && <span className="ml-2 text-xs text-muted-foreground">Unassigned</span>}
                  </td>
                  <td className="px-5 py-2.5 text-muted-foreground">{surveyDate(r.date)}</td>
                  <td className="px-5 py-2.5 tabular-nums">
                    {r.responses} of {r.assigned}
                  </td>
                  <td className="px-5 py-2.5 tabular-nums">{formatAverage(r.average)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </motion.div>
    </motion.div>
  );
}
