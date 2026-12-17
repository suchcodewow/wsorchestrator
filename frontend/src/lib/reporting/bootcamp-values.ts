/**
 * Reporting → Bootcamp's shapes and labels, kept apart from `bootcamp.ts` so
 * the page's client components can use them.
 */

import type { EvalsAssessmentStage } from "@/db/schema";

export const RELEASE_STAGES = ["bootcamp", "intermediate"] as const satisfies readonly EvalsAssessmentStage[];
export type ReleaseStage = (typeof RELEASE_STAGES)[number];

export function isReleaseStage(value: unknown): value is ReleaseStage {
  return RELEASE_STAGES.includes(value as ReleaseStage);
}

/** The furthest someone has got: INT, else BTC. */
export const BOOTCAMP_LEVELS = ["intermediate", "bootcamp"] as const;
export type BootcampLevel = (typeof BOOTCAMP_LEVELS)[number];

export const STAGE_CODES: Record<ReleaseStage, string> = { bootcamp: "BTC", intermediate: "INT" };

const COHORT_MONTH = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

/** "Nov 2026", for a bootcamp starting `startDate` (YYYY-MM-DD), as the Scheduler names it. */
export function cohortMonth(startDate: string): string {
  return COHORT_MONTH.format(new Date(`${startDate}T00:00:00Z`));
}

/**
 * True when releasing `stage` leaves none of the bootcamp's classes
 * unreleased: then the release completes the active bootcamp and makes the
 * next scheduled one active.
 */
export function releasesLast(
  bootcamp: { holdsBootcamp: boolean; intermediate: boolean; released: Record<ReleaseStage, unknown> },
  stage: ReleaseStage,
): boolean {
  const held: Record<ReleaseStage, boolean> = { bootcamp: bootcamp.holdsBootcamp, intermediate: bootcamp.intermediate };
  return RELEASE_STAGES.every((s) => s === stage || !held[s] || bootcamp.released[s] !== null);
}

export const RELEASE_LABELS: Record<ReleaseStage, string> = {
  bootcamp: "Release Bootcamp Scores",
  intermediate: "Release Intermediate Scores",
};

/**
 * One class as a manager sees it: when they attended, how they did overall,
 * and how on each exercise. From their submissions at the newest bootcamp
 * they were scored at in that class.
 */
export type ClassSummary = {
  /** The class's day; null for someone who has not attended. */
  date: string | null;
  /** The weighted score, from 1 to 4 to two decimal places (`weightedScore`); null when nothing is in. */
  score: number | null;
  /** The same parts with no weights (`unweightedScore`). */
  unweightedScore: number | null;
  /** The Participation score, from 1 to 4, shown apart and not counted in either score; null before it is scored. */
  participation: number | null;
  /** Percentages; null until entered. */
  entranceExam: number | null;
  exitExam: number | null;
  /** A Bootcamp Sales rep's PG points and their share of the class's top as a percentage; null where PG does not count or none is entered. */
  pg: { points: number; share: number | null } | null;
  /** A rep who should have PG has none yet and the class is not released: the score is provisional, counted without it. */
  pgPending: boolean;
  /**
   * Each assessment's score, with the feedback a manager reads under it: the
   * positive feedback of one that rounds to 4, the constructive of one that
   * rounds to 1 or 2, and null for a 3.
   */
  exercises: { name: string; score: number; feedback: string | null }[];
  /** An administrator's overall feedback and other notes on the class; empty until written. */
  positiveFeedback: string;
  constructiveFeedback: string;
  otherNotes: string;
  /** The mean of the entrance and exit exams, as a percentage; null until both are in. */
  examAverage: number | null;
};

export const NOT_ATTENDED: ClassSummary = {
  date: null,
  score: null,
  unweightedScore: null,
  participation: null,
  entranceExam: null,
  exitExam: null,
  pg: null,
  pgPending: false,
  exercises: [],
  positiveFeedback: "",
  constructiveFeedback: "",
  otherNotes: "",
  examAverage: null,
};

/** The mean of the entrance and exit exams, to one decimal place; null unless both are in. */
export function examAverage(entrance: number | null, exit: number | null): number | null {
  if (entrance === null || exit === null) return null;
  return Math.round((entrance + exit) * 5) / 10;
}

/** An exam average on the 1 to 4 scale: 96% and up is 4, 88% is 3, 80% is 2, anything less 1. */
export function examScore(average: number): number {
  if (average >= 96) return 4;
  if (average >= 88) return 3;
  if (average >= 80) return 2;
  return 1;
}

/**
 * What each part of a class's weighted score counts. Bootcamp Sales have
 * Pipeline Generation (PG); everyone else, Bootcamp Engineers and both tracks
 * of Intermediate, does not. The exams' share is split evenly between the
 * entrance and the exit exam. Participation is not part of the score.
 */
export const CLASS_WEIGHTS = {
  withPg: { assessments: 0.6, entrance: 0.1, exit: 0.1, pg: 0.2 },
  withoutPg: { assessments: 0.6, entrance: 0.2, exit: 0.2, pg: 0 },
} as const;

/** Whether a class's score counts PG: Bootcamp, for a sales rep, or anyone given PG points there. */
export function countsPg(stage: ReleaseStage, track: string | null, pgPoints: number | null): boolean {
  return stage === "bootcamp" && (track === "sales" || pgPoints !== null);
}

/** The parts of one class's score. Scores run from 1 to 4; exams are percentages. */
export type ClassParts = {
  /** Each scored assessment with its weight; Participation left out. */
  assessments: readonly { score: number; weight: number }[];
  entrance: number | null;
  exit: number | null;
  /** This person's PG points, and the most anyone has in their Bootcamp class; PG counts as a share of the top. */
  pgPoints: number | null;
  topPg: number | null;
  withPg: boolean;
  /**
   * Whether the class's scores are final: it has been released. Until then a
   * rep with no PG points yet is pending, and counted without it; once it is,
   * PG still blank counts as 0.
   */
  final: boolean;
};

/** An exam percentage on the 1 to 4 scale the assessments use: 100% is 4. */
export const examOnScale = (percent: number) => percent / 25;

/** PG on the 1 to 4 scale for `parts`: its share of the top, 0 if blank once final, null while pending or where it does not count. */
function pgPart(parts: ClassParts): number | null {
  if (!parts.withPg) return null;
  if (parts.pgPoints === null) return parts.final ? 0 : null;
  return pgOnScale(parts.pgPoints, parts.topPg);
}

/** Whether a rep who should have PG has none yet and the class is not final: their score is provisional. */
export function pgPending(parts: Pick<ClassParts, "withPg" | "pgPoints" | "final">): boolean {
  return parts.withPg && parts.pgPoints === null && !parts.final;
}

/** PG points as a share of the class's top, on that scale; null without points or a top. */
export function pgOnScale(points: number | null, top: number | null): number | null {
  return points !== null && top !== null && top > 0 ? (points / top) * 4 : null;
}

const to2 = (n: number) => Math.round(n * 100) / 100;

/**
 * A class's weighted score on the 1 to 4 scale, to two decimal places: its
 * assessments (their weights deciding how they average), each exam and, for
 * Bootcamp Sales, PG, at `CLASS_WEIGHTS`. A part not in yet is left out and
 * the rest weighed up to fill its place, so a score is provisional until the
 * class is final; PG blank at that point counts as 0. Null while nothing is in.
 */
export function weightedScore(parts: ClassParts): number | null {
  const w = parts.withPg ? CLASS_WEIGHTS.withPg : CLASS_WEIGHTS.withoutPg;
  const totalWeight = parts.assessments.reduce((n, a) => n + a.weight, 0);
  const assessed = totalWeight > 0 ? parts.assessments.reduce((n, a) => n + a.score * a.weight, 0) / totalWeight : null;
  const pg = pgPart(parts);
  const counted: [number | null, number][] = [
    [assessed, w.assessments],
    [parts.entrance === null ? null : examOnScale(parts.entrance), w.entrance],
    [parts.exit === null ? null : examOnScale(parts.exit), w.exit],
    [pg, w.pg],
  ];
  let sum = 0;
  let weight = 0;
  for (const [value, share] of counted) {
    if (value === null || share === 0) continue;
    sum += value * share;
    weight += share;
  }
  return weight === 0 ? null : to2(sum / weight);
}

/**
 * The same parts with no weights: every assessment, each exam and PG count as
 * one item, equally, so the difference from `weightedScore` is the weights.
 */
export function unweightedScore(parts: ClassParts): number | null {
  const items = [
    ...parts.assessments.map((a) => a.score),
    ...(parts.entrance === null ? [] : [examOnScale(parts.entrance)]),
    ...(parts.exit === null ? [] : [examOnScale(parts.exit)]),
    ...[pgPart(parts)].flatMap((x) => (x === null ? [] : [x])),
  ];
  return items.length === 0 ? null : to2(items.reduce((a, b) => a + b, 0) / items.length);
}

/** A score as Live Sessions ranks it: two decimal places, or an em dash for none. */
export function formatRanked(score: number | null): string {
  return score === null ? "—" : score.toFixed(2);
}

/** Which of a class's two scores Live Sessions shows and ranks by. */
export const SCORE_MODES = ["weighted", "unweighted"] as const;
export type ScoreMode = (typeof SCORE_MODES)[number];

export function isScoreMode(value: unknown): value is ScoreMode {
  return SCORE_MODES.includes(value as ScoreMode);
}

/** The two sides of overall feedback Claude can write. */
export const OVERALL_SIDES = ["positive", "constructive"] as const;
export type OverallSide = (typeof OVERALL_SIDES)[number];
