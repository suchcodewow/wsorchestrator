/**
 * The active bootcamp's Cohort tab: the org members still to
 * train. Someone who has not attended a BTC class is a bootcamp candidate;
 * someone who has, and has not attended an INT class, is an intermediate
 * candidate (`lib/evals/attendance.ts`). Anyone on the ignored or
 * exempt track is left out; a title on no list is listed as undecided until
 * someone sorts it, and someone who started too close to the next bootcamp is
 * deferred, which leaves them off the Cohort tab until Show Deferred is on. Read from `employees.track`, so it is as fresh as the last
 * sync or the last change that retracked anyone, whichever came later. Only
 * those recent enough by the candidate cutoffs count; see
 * `getCandidateCutoffs`.
 */

import "server-only";

import { and, eq, gt, gte, inArray, isNotNull, isNull, not, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { cohortAdditions, employees, intakeResponses, type Employee } from "@/db/schema";
import { officialNameSql } from "@/lib/evals/official-name-sql";
import { attended, classDate } from "@/lib/evals/attendance";
import { registeredForNext } from "@/lib/cohorts/registrations";
import { getCandidateCutoffs, getDeferralDays, type CandidateCutoffs } from "@/lib/evals/settings";
import { nextBootcampStart } from "@/lib/evals/tracks";
import type { CurrentCohortSort } from "@/lib/list-specs";
import { pageWindow, toPage, type ListQuery, type Page } from "@/lib/paging";
import { blankAsNull, orderFor, searchAny } from "@/lib/paging-sql";

export const CANDIDATE_STAGES = ["bootcamp", "intermediate"] as const;
export type CandidateStage = (typeof CANDIDATE_STAGES)[number];

export function isCandidateStage(value: unknown): value is CandidateStage {
  return CANDIDATE_STAGES.includes(value as CandidateStage);
}

/**
 * A candidate's track: `undecided` for a title on no list; `other` only for
 * someone added by hand who is neither Sales nor Engineer, who registers and
 * is catered for but is not assessed.
 */
export const CANDIDATE_TRACKS = ["sales", "engineer", "other", "undecided", "deferred"] as const;
export type CandidateTrack = (typeof CANDIDATE_TRACKS)[number];

export function isCandidateTrack(value: unknown): value is CandidateTrack {
  return CANDIDATE_TRACKS.includes(value as CandidateTrack);
}

/** The tracks on the Cohort tab; the deferred have a tab of their own. */
export const CURRENT_TRACKS = ["sales", "engineer", "other", "undecided"] as const;
export type CurrentTrack = (typeof CURRENT_TRACKS)[number];

export function isCurrentTrack(value: unknown): value is CurrentTrack {
  return CURRENT_TRACKS.includes(value as CurrentTrack);
}

/**
 * At most one stage and one track; null for the stage shows both, and for the
 * track every one but deferred, or the deferred too with `deferred`. `unanswered` keeps only those who have not
 * RSVP'd: registered for the next class of their stage by saving its form;
 * `rsvped` only those who have. `manages` keeps only those someone active
 * reports to in the last HiBob sync, or with false only those no one does.
 */
export type CurrentCohortFilter = {
  stage: CandidateStage | null;
  track: CandidateTrack | null;
  unanswered?: boolean;
  rsvped?: boolean;
  deferred?: boolean;
  manages?: boolean;
};

export type CurrentCohortMember = Pick<
  Employee,
  "id" | "email" | "fullName" | "title" | "department" | "site" | "reportsToEmail" | "reportsToName" | "startDate" | "activeEffectiveDate"
> & {
  track: CandidateTrack;
  /** Whether an administrator set that track by hand. */
  overridden: boolean;
  /** Whether they are in the cohort because a Training administrator added them by hand. */
  added: boolean;
  stage: CandidateStage;
  /** Their employee id, for their Reporting → Live Sessions page; null for someone who has attended no class. */
  recordKey: string | null;
  /** The day of the BTC class they attended; null for a bootcamp candidate. */
  btcDate: string | null;
};

/** How many candidates are in each stage on each track, whatever the search or filter. */
export type CurrentCohortCounts = Record<CandidateStage, Record<CandidateTrack, number>>;

export type CurrentCohortSummary = {
  counts: CurrentCohortCounts;
  /** The same, of only those who have not RSVP'd. */
  unanswered: CurrentCohortCounts;
  /** When the sync that set those tracks ran; null if none has stored anyone. */
  syncedAt: Date | null;
  /** The cutoffs the counts and lists were drawn with. */
  cutoffs: CandidateCutoffs;
  /** The deferral window, and the start of the bootcamp it counts back from, if any. */
  deferral: { days: number; bootcampStart: string | null };
};

const e = employees;

const candidateTrack = sql<CandidateTrack>`coalesce(${e.track}, 'undecided')`;
const attendedBtc = attended("bootcamp", sql`${e.email}`);
const attendedInt = attended("intermediate", sql`${e.email}`);
const candidateStage = sql<CandidateStage>`(case when ${attendedBtc} then 'intermediate' else 'bootcamp' end)`;
const btcDate = classDate("bootcamp", sql`${e.email}`);
/**
 * `employees.email`, lowercased, written in for a subquery's outer reference.
 * In a single-table select, drizzle writes `${e.email}` as a bare `"email"`,
 * which a subquery over a table with its own `email` column reads as that one.
 */
const employeeEmail = sql.raw(`lower("employees"."email")`);
/**
 * They registered for the next class of their stage by saving its form, as
 * the RSVP mark beside their name shows (`registeredForNext`): a registration
 * for an earlier class they did not attend no longer counts.
 */
const rsvped = registeredForNext(candidateStage, employeeEmail);
/** Someone active reports to them in the last HiBob sync, as `isManagerNow` reads it. */
const managesPeople = sql`exists (select 1 from ${employees} r where r.active and r.reports_to_email = ${employeeEmail})`;

const SORT_COLUMNS = {
  fullName: sql`lower(${e.fullName})`,
  email: e.email,
  title: sql`lower(${blankAsNull(e.title)})`,
  track: candidateTrack,
  btcDate,
} as const;

/** Which stage a candidate is in, by the classes they have attended. */
export const IN_STAGE: Record<CandidateStage, SQL> = {
  bootcamp: not(attendedBtc),
  intermediate: and(attendedBtc, not(attendedInt))!,
};

/** The tracks that are asked to register and are catered for: everyone attending, assessed or not. */
const ATTENDING = ["sales", "engineer", "other"] as const;

/** Sales or Engineer: the tracks that are scored in eVals and invited to the Google Meetings. */
export type AssessedTrack = "sales" | "engineer";

/**
 * Whose assessments score someone and whose meetings invite them: their own
 * track on Sales or Engineer; on Other, the track their addition says they
 * follow, once their latest answer to their stage's form says Yes to
 * attending; otherwise null, not assessed. `alias` is how the surrounding
 * query names `employees`, written in so a subquery's own columns are never
 * mistaken for it.
 */
export function assessedTrackOf(alias = "employees"): SQL<AssessedTrack | null> {
  const track = sql.raw(`"${alias}"."track"`);
  const email = sql.raw(`lower("${alias}"."email")`);
  return sql<AssessedTrack | null>`(case
      when ${track} in ('sales', 'engineer') then ${track}
      when ${track} = 'other' then (
        select ca.follows from ${cohortAdditions} ca
         where ca.email = ${email}
           and coalesce((
             select r.answers ->> 'attend' from ${intakeResponses} r
              where r.email = ${email} and r.form = ca.stage
              order by r.submitted_at desc limit 1
           ), '') ilike 'yes%'
      )
    end)`;
}

/** `employees` row's assessed track, for a query that names the table itself. */
export const assessedTrack = assessedTrackOf();

/** Assessed on one of `tracks`: Sales and Engineer as they are, and an Other who confirmed and follows one. */
export function assessedOn(tracks: readonly AssessedTrack[]): SQL {
  return sql`${assessedTrack} in (${sql.join(
    tracks.map((t) => sql`${t}`),
    sql`, `,
  )})`;
}

const ON_TRACK: Record<CandidateTrack, SQL> = {
  sales: eq(e.track, "sales"),
  engineer: eq(e.track, "engineer"),
  other: eq(e.track, "other"),
  undecided: isNull(e.track),
  deferred: eq(e.track, "deferred"),
};

/**
 * Added to the current cohort by hand, and still in a stage of it: someone
 * added to Bootcamp moves on to Intermediate once they attend its class, as
 * anyone else does, and someone added to Intermediate is in it until they
 * attend that. Either way, attending an INT class takes them out.
 */
const addedToStage = sql<boolean>`(exists (select 1 from ${cohortAdditions} ca where ca.email = ${employeeEmail} and (ca.stage = 'bootcamp' or ca.stage = ${candidateStage})) and ${or(IN_STAGE.bootcamp, IN_STAGE.intermediate)})`;

/**
 * In the org, in a stage, on a track still to train or none yet, and recent
 * enough by the cutoffs; or added to the cohort by hand, still in a stage of
 * it, whatever the org, the cutoffs or their title say. Reads
 * `employees` and who attended what; eVals scoring draws its attendees with it
 * too. `additions: false` asks only the rules, as adding someone does.
 */
export function isCandidate(
  { startDateOnOrAfter, activeEffectiveDateAfter }: CandidateCutoffs,
  { additions = true }: { additions?: boolean } = {},
) {
  const byRules = and(
    isNotNull(e.orgDepth),
    or(IN_STAGE.bootcamp, IN_STAGE.intermediate),
    or(isNull(e.track), inArray(e.track, ["sales", "engineer", "deferred"])),
    startDateOnOrAfter ? or(isNull(e.startDate), gte(e.startDate, startDateOnOrAfter)) : undefined,
    activeEffectiveDateAfter ? gt(e.activeEffectiveDate, activeEffectiveDateAfter) : undefined,
  );
  return additions ? or(byRules, and(addedToStage, eq(e.active, true))) : byRules;
}

/**
 * A bootcamp candidate on the Sales or Engineer track who has RSVP'd, by
 * saving the Bootcamp form, which registers them for the next Bootcamp class
 * (`registeredForNext`): whom the Diagnostic's Bootcamp Auto-Enroll makes a
 * Participant. A condition on `employees`.
 */
export function rsvpedForBootcamp(cutoffs: CandidateCutoffs): SQL {
  return and(
    isCandidate(cutoffs),
    IN_STAGE.bootcamp,
    assessedOn(["sales", "engineer"]),
    registeredForNext(sql`'bootcamp'`, sql`lower(${e.email})`),
  )!;
}

/** The rows the Cohort tab shows for a filter and a search, before paging; shared by the table and its email list. */
function currentCohortWhere(filter: CurrentCohortFilter, q: string, cutoffs: CandidateCutoffs): SQL | undefined {
  return and(
    isCandidate(cutoffs),
    filter.stage ? IN_STAGE[filter.stage] : undefined,
    filter.track
      ? ON_TRACK[filter.track]
      : or(isNull(e.track), inArray(e.track, filter.deferred ? [...ATTENDING, "deferred"] : [...ATTENDING])),
    filter.unanswered ? not(rsvped) : undefined,
    filter.rsvped ? rsvped : undefined,
    filter.manages === undefined ? undefined : filter.manages ? managesPeople : not(managesPeople),
    searchAny(q, [e.fullName, officialNameSql, e.email, e.title, candidateTrack]),
  );
}

/**
 * Every email address on the Cohort tab for a filter and a search, across all
 * pages, in the table's name order: what its copy button puts on the clipboard.
 * Only the address is read, so the 100-row limit on a table does not apply.
 */
export async function listCurrentCohortEmails(filter: CurrentCohortFilter, q: string): Promise<string[]> {
  const cutoffs = await getCandidateCutoffs();
  const rows = await db
    .select({ email: e.email })
    .from(e)
    .where(currentCohortWhere(filter, q, cutoffs))
    .orderBy(sql`lower(${e.fullName})`, e.id);
  return rows.map((r) => r.email.trim()).filter(Boolean);
}

/**
 * One page of candidates, in one stage and on one track when the filter
 * names them; without a track, everyone not deferred. The search matches the name, email, title or track. No
 * scores: Cohorts shows who is in them, and eVals and Reporting show how they did.
 */
export async function listCurrentCohort(
  filter: CurrentCohortFilter,
  query: ListQuery<CurrentCohortSort>,
): Promise<Page<CurrentCohortMember>> {
  const { limit, offset } = pageWindow(query.page);
  const cutoffs = await getCandidateCutoffs();
  const rows = await db
    .select({
      id: e.id,
      email: e.email,
      fullName: e.fullName,
      title: e.title,
      department: e.department,
      site: e.site,
      reportsToEmail: e.reportsToEmail,
      reportsToName: e.reportsToName,
      startDate: e.startDate,
      activeEffectiveDate: e.activeEffectiveDate,
      track: candidateTrack,
      overridden: e.trackPinned,
      added: addedToStage,
      stage: candidateStage,
      recordKey: sql<string | null>`case when ${attendedBtc} then ${e.id} end`,
      btcDate,
    })
    .from(e)
    .where(currentCohortWhere(filter, query.q, cutoffs))
    .orderBy(...orderFor(SORT_COLUMNS[query.sort], query.dir, sql`lower(${e.fullName})`, e.id))
    .limit(limit)
    .offset(offset);
  return toPage(rows, query.page);
}

/** How many candidates a filter and a search keep, across all pages. */
export async function countCurrentCohort(filter: CurrentCohortFilter, q = ""): Promise<number> {
  const cutoffs = await getCandidateCutoffs();
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(e)
    .where(currentCohortWhere(filter, q, cutoffs));
  return row?.count ?? 0;
}

/**
 * Everyone on the Cohort tab on the Sales or Engineer track, by stage, for
 * the Slack channel sync and the intake form's reminders: the undecided and
 * the deferred are left out. Not a
 * page, since the sync needs all of them; it is one email per candidate.
 */
export async function currentCohortEmails(): Promise<
  {
    email: string;
    fullName: string;
    stage: CandidateStage;
    track: "sales" | "engineer" | "other";
    assessed: AssessedTrack | null;
    timezone: string | null;
    startDate: string | null;
  }[]
> {
  const cutoffs = await getCandidateCutoffs();
  return db
    .select({
      email: sql<string>`lower(${e.email})`,
      fullName: e.fullName,
      stage: candidateStage,
      track: sql<"sales" | "engineer" | "other">`${e.track}`,
      /** Whose meetings invite them: their own track, or an Other's, once confirmed; null for not yet. */
      assessed: assessedTrack,
      timezone: e.timezone,
      startDate: e.startDate,
    })
    .from(e)
    .where(and(isCandidate(cutoffs), inArray(e.track, [...ATTENDING])));
}

/**
 * Everyone on the Cohort tab with no track yet, the "Not on a track" filter,
 * with their stage and email, by stage then name. One row per candidate, not
 * a page: the team's daily Slack message names all of them.
 */
export async function currentCohortUntracked(): Promise<{ email: string; fullName: string; stage: CandidateStage }[]> {
  const cutoffs = await getCandidateCutoffs();
  return db
    .select({ email: sql<string>`lower(${e.email})`, fullName: e.fullName, stage: candidateStage })
    .from(e)
    .where(and(isCandidate(cutoffs), isNull(e.track)))
    .orderBy(candidateStage, sql`lower(${e.fullName})`, e.id);
}

/**
 * Each current-cohort candidate a Google meeting for `stage` and on `track`
 * ("both" for either) is for, with the time zone on record, null for those
 * with none: the names behind the time zone map on the Google meetings tab.
 * An Intermediate meeting is also for those in the Bootcamp stage who have
 * RSVP'd, by saving the Bootcamp intake form.
 */
export async function currentCohortPeople(
  stage: CandidateStage,
  track: "sales" | "engineer" | "both",
): Promise<{ fullName: string; timezone: string | null }[]> {
  const cutoffs = await getCandidateCutoffs();
  return db
    .select({ fullName: e.fullName, timezone: e.timezone })
    .from(e)
    .where(
      and(
        isCandidate(cutoffs),
        stage === "intermediate"
          ? or(IN_STAGE.intermediate, and(IN_STAGE.bootcamp, registeredForNext(sql`'bootcamp'`, sql`lower(${e.email})`, false)))
          : IN_STAGE[stage],
        track === "both" ? assessedOn(["sales", "engineer"]) : assessedOn([track]),
      ),
    )
    .orderBy(sql`lower(${e.fullName})`)
    .limit(1_000);
}

/**
 * `currentCohortEmails` as a subquery to join on, one row per candidate: their
 * lowercased email as `email` and their stage as `stage`. For queries that
 * narrow something to the current cohort without fetching it first.
 */
export async function currentCohortSubquery() {
  const cutoffs = await getCandidateCutoffs();
  return db
    .select({
      email: sql<string>`lower(${e.email})`.as("cohort_email"),
      stage: candidateStage.as("cohort_stage"),
    })
    .from(e)
    .where(and(isCandidate(cutoffs), inArray(e.track, [...ATTENDING])))
    .as("cohort");
}

/**
 * The stage `email` is in, if they are one of `currentCohortEmails` — on the
 * Cohort tab on the Sales or Engineer track — else null. The intake form at
 * /intake is theirs to fill in by it.
 */
export async function cohortStageOf(email: string): Promise<CandidateStage | null> {
  const cutoffs = await getCandidateCutoffs();
  const [row] = await db
    .select({ stage: candidateStage })
    .from(e)
    .where(and(sql`lower(${e.email}) = ${email.trim().toLowerCase()}`, isCandidate(cutoffs), inArray(e.track, [...ATTENDING])))
    .limit(1);
  return row?.stage ?? null;
}

/**
 * Everyone on the Cohort tab, whatever its filter, for their name cards:
 * bootcamp first, then intermediate, by name within each. Not a page, since
 * every one of them gets a card; it is one name per candidate.
 */
export async function currentCohortNames(): Promise<{ fullName: string; stage: CandidateStage }[]> {
  const cutoffs = await getCandidateCutoffs();
  return db
    .select({ fullName: e.fullName, stage: candidateStage })
    .from(e)
    .where(and(isCandidate(cutoffs), or(isNull(e.track), inArray(e.track, [...ATTENDING]))))
    .orderBy(candidateStage, sql`lower(${e.fullName})`, e.id);
}

/** How many are in each stage on each track, as of which sync, and the rules that drew them. */
export async function currentCohortSummary(): Promise<CurrentCohortSummary> {
  const cutoffs = await getCandidateCutoffs();
  const [cells, [synced], days, bootcampStart] = await Promise.all([
    db
      .select({
        stage: candidateStage,
        track: candidateTrack,
        count: sql<number>`count(*)::int`,
        unanswered: sql<number>`(count(*) filter (where not ${rsvped}))::int`,
      })
      .from(e)
      .where(isCandidate(cutoffs))
      .groupBy(candidateStage, candidateTrack),
    // A sync stamps every row with the same time.
    db.select({ at: sql<string | null>`max(${e.importedAt})` }).from(e),
    getDeferralDays(),
    nextBootcampStart(),
  ]);
  const zero = () => Object.fromEntries(CANDIDATE_TRACKS.map((t) => [t, 0])) as Record<CandidateTrack, number>;
  const counts: CurrentCohortCounts = { bootcamp: zero(), intermediate: zero() };
  const unanswered: CurrentCohortCounts = { bootcamp: zero(), intermediate: zero() };
  for (const c of cells) {
    counts[c.stage][c.track] = c.count;
    unanswered[c.stage][c.track] = c.unanswered;
  }
  return {
    counts,
    unanswered,
    syncedAt: synced?.at ? new Date(synced.at) : null,
    cutoffs,
    deferral: { days, bootcampStart },
  };
}
