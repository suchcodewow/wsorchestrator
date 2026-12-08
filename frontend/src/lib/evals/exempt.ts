/**
 * Everyone an administrator exempted from Bootcamp by hand: a track pinned to
 * `exempt` (`lib/evals/tracks.ts`), in the org or not. The Cohort tab leaves
 * them out, so this is where they are seen, a page at a time. Each carries the
 * stage they would be in, by the classes they have attended, as the Cohort tab
 * works it out.
 */

import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { employees } from "@/db/schema";
import { attended } from "@/lib/evals/attendance";
import type { CandidateStage } from "@/lib/evals/current-cohort";
import type { ExemptSort } from "@/lib/list-specs";
import { pageWindow, toPage, type ListQuery, type Page } from "@/lib/paging";
import { blankAsNull, orderFor, searchAny } from "@/lib/paging-sql";

export type ExemptPerson = {
  id: string;
  email: string;
  fullName: string;
  title: string;
  department: string;
  startDate: string | null;
  active: boolean;
  /** The stage they would be in were they not exempt. */
  stage: CandidateStage;
};

const e = employees;
const exempt = and(eq(e.trackPinned, true), eq(e.trackOverride, "exempt"));
const stage = sql<CandidateStage>`(case when ${attended("bootcamp", sql`lower(${e.email})`)} then 'intermediate' else 'bootcamp' end)`;

const SORT_COLUMNS = {
  fullName: sql`lower(${e.fullName})`,
  email: e.email,
  title: sql`lower(${blankAsNull(e.title)})`,
  stage,
} as const;

/** One page of the exempt, searched by name, email or title. */
export async function listExempt(query: ListQuery<ExemptSort>): Promise<Page<ExemptPerson>> {
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select({
      id: e.id,
      email: e.email,
      fullName: e.fullName,
      title: e.title,
      department: e.department,
      startDate: e.startDate,
      active: e.active,
      stage,
    })
    .from(e)
    .where(and(exempt, searchAny(query.q, [e.fullName, e.email, e.title])))
    .orderBy(...orderFor(SORT_COLUMNS[query.sort], query.dir, sql`lower(${e.fullName})`, e.id))
    .limit(limit)
    .offset(offset);
  return toPage(rows, query.page);
}

/** How many are exempt, whatever the search. */
export async function countExempt(): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(e)
    .where(exempt);
  return row?.n ?? 0;
}
