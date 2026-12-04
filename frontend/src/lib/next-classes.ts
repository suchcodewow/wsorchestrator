/**
 * The Welcome page's "Next Classes" cards, as numbers: for each stage, the
 * Google Meetings picked for the people heading to it, and its next class:
 * when and where it runs, and who in the current cohort is on each track and
 * has registered for it. Only for someone in Assessments.
 */

import "server-only";

import { eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { bootcamps, facilities } from "@/db/schema";
import { CURRENT_TRACKS, currentCohortSummary, type CandidateStage, type CurrentTrack } from "@/lib/evals/current-cohort";
import { meetingSummaries, type MeetingSummary } from "@/lib/evals/google-meetings";
import { addDays } from "@/lib/evals/meeting-plan";
import { nextBootcamp, nextIntermediate } from "@/lib/evals/tracks";

export type NextClass = {
  /** The bootcamp that holds it. */
  bootcampId: string;
  /** The class's first and last days, YYYY-MM-DD. */
  startDate: string;
  endDate: string;
  /** Whether its bootcamp is the active one. */
  active: boolean;
  /** Where its bootcamp is held; null before one is picked. */
  facility: string | null;
  /** The current cohort heading to it, on each track. */
  attendees: Record<CurrentTrack, number>;
  /** How many of those registered for it. */
  registered: number;
};

export type NextClasses = Record<CandidateStage, { meetings: MeetingSummary[]; next: NextClass | null }>;

export async function nextClasses(): Promise<NextClasses> {
  const [bootcampMeetings, intermediateMeetings, btc, int, { counts, unanswered }] = await Promise.all([
    meetingSummaries("bootcamp"),
    meetingSummaries("intermediate"),
    nextBootcamp(),
    nextIntermediate(),
    currentCohortSummary(),
  ]);
  const ids = [btc?.id, int?.id].filter((id): id is string => id !== undefined);
  const held = ids.length
    ? await db
        .select({ id: bootcamps.id, status: bootcamps.status, facility: facilities.name })
        .from(bootcamps)
        .leftJoin(facilities, eq(facilities.id, bootcamps.facilityId))
        .where(inArray(bootcamps.id, ids))
    : [];
  const of = new Map(held.map((b) => [b.id, b]));

  const nextOf = (stage: CandidateStage, cls: { id: string; startDate: string; days: number } | null): NextClass | null => {
    if (!cls) return null;
    const attendees = Object.fromEntries(CURRENT_TRACKS.map((t) => [t, counts[stage][t]])) as Record<CurrentTrack, number>;
    return {
      bootcampId: cls.id,
      startDate: cls.startDate,
      endDate: addDays(cls.startDate, cls.days - 1),
      active: of.get(cls.id)?.status === "active",
      facility: of.get(cls.id)?.facility ?? null,
      attendees,
      registered: CURRENT_TRACKS.reduce((n, t) => n + counts[stage][t] - unanswered[stage][t], 0),
    };
  };

  return {
    bootcamp: { meetings: bootcampMeetings, next: nextOf("bootcamp", btc && { id: btc.id, startDate: btc.startDate, days: btc.btcDays }) },
    intermediate: {
      meetings: intermediateMeetings,
      next: nextOf("intermediate", int && { id: int.id, startDate: int.startDate, days: int.intDays }),
    },
  };
}
