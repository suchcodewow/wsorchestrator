/**
 * Reporting → Live Sessions: everyone's BTC and INT classes, for every
 * signed-in user, each seeing only as much as they may.
 *
 * A record is an eVals submission; a class someone attended is the
 * submissions they have in it. An Assessments Viewer or above sees every
 * submission's scores and comments. Anyone else sees only the people below
 * them in HiBob's reporting lines — read live, so it follows each sync — and
 * of a bootcamp's submissions only the stages an Assessments Administrator
 * has released, which keeps a class still being judged out of view; what they
 * see of a submission is its score, with its positive feedback when it rounds
 * to 4 and its constructive when it rounds to 1 or 2, never its criteria's comments;
 * and of a class, the overall feedback, notes and exam average an
 * administrator entered.
 */

import "server-only";

import { and, asc, desc, eq, inArray, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  BOOTCAMP_EXAM,
  BOOTCAMP_PG,
  BOOTCAMP_SCORE,
  EVALS_ASSESSMENT_LIMITS,
  EVALS_SETTINGS_KEYS,
  bootcampClassReviews,
  bootcamps,
  employees,
  evalsAssessmentCriteria,
  evalsAssessments,
  evalsSettings,
  evalsSubmissionScores,
  evalsSubmissions,
  scorecardViews,
  users,
  type BootcampStatus,
  type Employee,
  type EvalsBuiltInAssessment,
} from "@/db/schema";
import { ORG_ROOT_EMAIL } from "@/lib/evals/org";
import { getLiveSessionsSettings } from "@/lib/reporting/live-sessions-settings";
import { averageScore, requiredFeedback, wholeScore } from "@/lib/evals/assessment-values";
import { assessedTrackOf } from "@/lib/evals/current-cohort";
import { registeredFor } from "@/lib/cohorts/registrations";
import { retrackEmployees } from "@/lib/evals/tracks";
import { activeBootcamp, handOverActive, nextScheduledBootcamp, type Handover } from "@/lib/scheduler/bootcamps";
import {
  isHistoryStatus,
  isLiveSessionsShow,
  isTrackFilter,
  type BootcampCohortSort,
  type BootcampRecordSort,
  type HistoryStatus,
  type LiveSessionsShow,
  type TrackFilter,
} from "@/lib/list-specs";
import { PAGE_SIZE, pageWindow, toPage, type ListQuery, type Page } from "@/lib/paging";
import { orderFor, searchAny } from "@/lib/paging-sql";
import {
  getPersonCoachCanary,
  getPersonDiagnostic,
  userIdOf,
  type PersonCoachCanary,
  type PersonDiagnostic,
} from "@/lib/reporting/person-training";
import {
  CLASS_WEIGHTS,
  NOT_ATTENDED,
  RELEASE_STAGES,
  countsPg,
  examAverage,
  isReleaseStage,
  isScoreMode,
  pgPending,
  releasesLast,
  unweightedScore,
  weightedScore,
  type BootcampLevel,
  type ClassSummary,
  type ReleaseStage,
  type ScoreMode,
} from "@/lib/reporting/bootcamp-values";
import { canUseEvals, type Access } from "@/lib/roles";

/**
 * Who is reading: `all` for an Assessments Viewer or above, who sees every
 * record; anyone else sees the org below `email`, or no one without one.
 * `id` is their user, whose own view of a card shows them who else opened it.
 */
export type BootcampReader = { all: boolean; email: string | null; id: string | null };

export function readerOf(caller: { access: Access; email: string | null; id?: string | null }): BootcampReader {
  return { all: canUseEvals(caller.access), email: caller.email?.trim().toLowerCase() || null, id: caller.id ?? null };
}

/**
 * True when the reader may see the person `email` (lowercased): anyone, for
 * an Assessments Viewer; else someone whose chain of managers in the last
 * HiBob sync reaches the reader, the reader themself left out. Only people
 * HiBob still sends count, so someone who has left reaches no one, and a
 * former report of the reader's is out of reach. `union` stops a loop in the
 * reporting lines. The Organization Leader is the top: the leader and anyone
 * under them reach their reports, and anyone above the leader reaches no one,
 * except the people outside the leader's organization who report to them directly.
 */
function inReach(reader: BootcampReader, email: SQL): SQL {
  if (reader.all) return sql`true`;
  if (!reader.email) return sql`false`;
  const leader = sql`coalesce((select ${evalsSettings.value} from ${evalsSettings} where ${evalsSettings.key} = ${EVALS_SETTINGS_KEYS.orgLeaderEmail}), ${ORG_ROOT_EMAIL})`;
  return sql`(${email} <> ${reader.email} and (
    (
      (${reader.email} = lower(${leader})
        or exists (select 1 from ${employees} h where h.email = ${reader.email} and h.active and h.org_depth is not null))
      and ${email} in (
        with recursive org(email) as (
          select m.email from ${employees} m where m.reports_to_email = ${reader.email} and m.active
          union
          select r.email from ${employees} r join org on r.reports_to_email = org.email where r.active
        )
        select email from org)
    )
    or ${email} in (
      select o.email from ${employees} o where o.reports_to_email = ${reader.email} and o.active and o.org_depth is null
    )))`;
}

/**
 * Every record the reader may see: one row per class someone was scored in,
 * once it is released, or for a viewer also once its bootcamp is finished.
 */
function pastRecords(reader: BootcampReader): SQL {
  const stageReleased = sql`(case a.stage when 'bootcamp' then b.btc_released_at is not null else b.int_released_at is not null end)`;
  return sql`(
    select distinct s.attendee_email as email, a.stage, b.start_date as day, b.id as bootcamp_id
      from ${evalsSubmissions} s
      join ${evalsAssessments} a on a.id = s.assessment_id
      join ${bootcamps} b on b.id = s.bootcamp_id
     where ${reader.all ? sql`(${stageReleased} or b.status = 'complete')` : stageReleased}
  )`;
}

/** Most bootcamps, and most rows, `bootcampScores` reads. */
export const SCORES_MAX_BOOTCAMPS = 6;
export const SCORES_MAX_ROWS = 50;

/** One class someone was scored in, and their score in it as a whole number, the way it is always shown to them. */
export type ClassScoreRow = { name: string; stage: ReleaseStage; bootcampStart: string; score: number };

/**
 * Everyone's score in each class of the last `bootcamps` bootcamps the reader
 * has records of, as Live Sessions shows them: only released classes (or, for
 * an Assessments Viewer, finished ones too) and only people in the reader's
 * reach. Optionally one stage, and a range of whole scores (2.5 is 3).
 * At most `SCORES_MAX_ROWS`; `more` says there were others. For Val (`lib/val/tools.ts`).
 */
export async function bootcampScores(
  reader: BootcampReader,
  filter: { bootcamps: number; stage?: ReleaseStage | null; minScore?: number | null; maxScore?: number | null },
): Promise<{ bootcampStarts: string[]; rows: ClassScoreRow[]; more: boolean }> {
  const n = Math.max(1, Math.min(SCORES_MAX_BOOTCAMPS, Math.floor(filter.bootcamps)));
  const average = classScore(sql`p.bootcamp_id`, sql`p.email`, sql`p.stage`, trackOfEmail(sql`p.email`)).average;
  const whole = sql`round(sc.average::numeric)::int`;
  const { rows: recent } = await db.execute<{ day: string }>(sql`
    select distinct p.bootcamp_id, p.day::text as day from ${pastRecords(reader)} p order by day desc limit ${n}`);
  if (recent.length === 0) return { bootcampStarts: [], rows: [], more: false };
  const { rows } = await db.execute<ClassScoreRow>(sql`
    with recent as (select distinct p.bootcamp_id, p.day from ${pastRecords(reader)} p order by p.day desc limit ${n}),
    scored as (
      select p.email, p.stage, p.day, ${average} as average
        from ${pastRecords(reader)} p
       where p.bootcamp_id in (select bootcamp_id from recent)
         and ${inReach(reader, sql`p.email`)}
         ${filter.stage ? sql`and p.stage = ${filter.stage}` : sql``}
    )
    select coalesce(${nameOf(sql`sc.email`)}, sc.email) as name, sc.stage, sc.day::text as "bootcampStart", ${whole} as score
      from scored sc
     where sc.average is not null
       ${filter.minScore != null ? sql`and ${whole} >= ${filter.minScore}` : sql``}
       ${filter.maxScore != null ? sql`and ${whole} <= ${filter.maxScore}` : sql``}
     order by sc.day desc, score, name
     limit ${SCORES_MAX_ROWS + 1}`);
  return {
    bootcampStarts: recent.map((r) => r.day),
    rows: rows.slice(0, SCORES_MAX_ROWS),
    more: rows.length > SCORES_MAX_ROWS,
  };
}

/** Most viewers a list row names; `viewerCount` counts them all. */
export const VIEWERS_SHOWN = 20;

/** Whether the reader has opened `email`'s card themself; until they have, they see no one who did. */
export const readerViewed = (reader: BootcampReader, email: SQL) =>
  reader.id ? sql`exists (select 1 from ${scorecardViews} w where w.attendee_email = ${email} and w.viewer_id = ${reader.id})` : sql`false`;

/**
 * Who has opened `email`'s card, newest first, as JSON `{ name, at }[]`, at
 * most `VIEWERS_SHOWN`; `viewerCount` is how many in all. Both are empty
 * until the reader has opened it themself.
 */
const viewersOf = (reader: BootcampReader, email: SQL) => sql`(case when ${readerViewed(reader, email)} then coalesce((
  select json_agg(json_build_object('name', v.name, 'at', v.at) order by v.at desc)
    from (select coalesce(nullif(u.name, ''), u.email) as name, w.last_viewed_at as at
            from ${scorecardViews} w join ${users} u on u.id = w.viewer_id
           where w.attendee_email = ${email}
           order by w.last_viewed_at desc
           limit ${VIEWERS_SHOWN}) v), '[]'::json) else '[]'::json end)`;
const viewerCountOf = (reader: BootcampReader, email: SQL) =>
  sql`(case when ${readerViewed(reader, email)} then (select count(*)::int from ${scorecardViews} w where w.attendee_email = ${email}) else 0 end)`;

/** Someone who opened a card, and when they last did. */
export type CardViewer = { name: string; at: string };

export const nameOf = (email: SQL) =>
  sql`(select nullif(n.full_name, '') from ${employees} n where n.email = ${email} order by n.active desc, n.full_name limit 1)`;

/**
 * How a person's page is addressed: their employee id, else, for someone
 * scored at a bootcamp with no employee row, one of their submissions'.
 * `resolvePerson` reads either back.
 */
export const keyOf = (email: SQL) => sql`coalesce(
  (select n.id from ${employees} n where n.email = ${email} order by n.active desc, n.id limit 1),
  (select min(s.id::text) from ${evalsSubmissions} s where s.attendee_email = ${email}))`;

const ATTENDED_INT = sql`bool_or(r.stage = 'intermediate')`;

const weight = (n: number) => sql.raw(String(n));

/** `email`'s track as eVals assesses them, from their employee row; null for someone HiBob does not send. */
const trackOfEmail = (email: SQL) =>
  sql`(select ${assessedTrackOf("n")} from ${employees} n where n.email = ${email} order by n.active desc, n.id limit 1)`;

/**
 * `email`'s class in `stage` at `bootcamp`, on `track`: how many of its
 * assessments are scored, its score as `mode` asks (`weightedScore` or
 * `unweightedScore`, worked out the same way here), and its Participation
 * score. Participation is shown apart and is in neither score. A part not in
 * yet is left out and the rest weighed up to fill its place, so the two
 * agree with the person's card, which the unit tests keep true.
 */
function classScore(
  bootcamp: SQL,
  email: SQL,
  stage: SQL,
  track: SQL,
  mode: ScoreMode = "weighted",
): { scored: SQL; average: SQL; participation: SQL; pgPending: SQL } {
  const submitted = sql`from ${evalsSubmissions} s join ${evalsAssessments} a on a.id = s.assessment_id
    where s.bootcamp_id = ${bootcamp} and s.attendee_email = ${email} and a.stage = ${stage}`;
  const assessed = sql`${submitted} and a.built_in is null and s.average_score is not null`;
  const review = sql`from ${bootcampClassReviews} r
    where r.bootcamp_id = ${bootcamp} and r.attendee_email = ${email} and r.stage = ${stage}`;
  const { withPg, withoutPg } = CLASS_WEIGHTS;
  const inputs = sql`select (select sum(s.average_score * a.weight) / sum(a.weight) ${assessed}) as a_mean,
         (select sum(s.average_score) ${assessed}) as a_sum,
         (select count(*) ${assessed}) as a_n,
         (select r.entrance_exam ${review}) as entrance_pct,
         (select r.exit_exam ${review}) as exit_pct,
         (select r.pg_points ${review}) as points,
         (select max(t.pg_points) from ${bootcampClassReviews} t where t.bootcamp_id = ${bootcamp} and t.stage = 'bootcamp') as top,
         coalesce((select b.btc_released_at is not null from ${bootcamps} b where b.id = ${bootcamp}), false) as final,
         coalesce(${stage} = 'bootcamp' and (${track} = 'sales' or (select r.pg_points ${review}) is not null), false) as with_pg`;
  // The parts on the 1 to 4 scale: an exam percentage over 25, PG points as a share of the top times 4.
  // PG: its share of the top; blank, it is 0 once the class is released and pending (left out) until then.
  const parts = sql`select q.a_mean, q.a_sum, q.a_n, q.entrance_pct / 25 as entrance, q.exit_pct / 25 as exit_,
         (case when q.with_pg and q.points is not null and q.top > 0 then q.points / q.top * 4
               when q.with_pg and q.points is null and q.final then 0 end) as pg,
         (case when q.with_pg then ${weight(withPg.assessments)} else ${weight(withoutPg.assessments)} end) as wa,
         (case when q.with_pg then ${weight(withPg.entrance)} else ${weight(withoutPg.entrance)} end) as we,
         (case when q.with_pg then ${weight(withPg.exit)} else ${weight(withoutPg.exit)} end) as wx,
         (case when q.with_pg then ${weight(withPg.pg)} else ${weight(withoutPg.pg)} end) as wp
      from (${inputs}) q`;
  const weighted = sql`(select (case when o.w = 0 then null else round((o.s / o.w)::numeric, 2)::float8 end)
    from (select coalesce(p.a_mean * p.wa, 0) + coalesce(p.entrance * p.we, 0) + coalesce(p.exit_ * p.wx, 0) + coalesce(p.pg * p.wp, 0) as s,
                 (case when p.a_mean is null then 0 else p.wa end) + (case when p.entrance is null then 0 else p.we end)
                   + (case when p.exit_ is null then 0 else p.wx end) + (case when p.pg is null then 0 else p.wp end) as w
            from (${parts}) p) o)`;
  const unweighted = sql`(select (case when o.n = 0 then null else round((o.s / o.n)::numeric, 2)::float8 end)
    from (select coalesce(p.a_sum, 0) + coalesce(p.entrance, 0) + coalesce(p.exit_, 0) + coalesce(p.pg, 0) as s,
                 coalesce(p.a_n, 0) + (case when p.entrance is null then 0 else 1 end) + (case when p.exit_ is null then 0 else 1 end)
                   + (case when p.pg is null then 0 else 1 end) as n
            from (${parts}) p) o)`;
  return {
    scored: sql`(select count(s.average_score)::int ${assessed})`,
    average: mode === "weighted" ? weighted : unweighted,
    participation: sql`(select max(s.average_score) ${submitted} and a.built_in = 'participation')`,
    // A rep who should have PG has none yet and the class is not released.
    pgPending: sql`(select q.with_pg and q.points is null and not q.final from (${inputs}) q)`,
  };
}

/**
 * The latest bootcamp with a class released, whose people Live Sessions
 * shows as its graduates until the next one is released: of two on the same
 * day, the one saved last.
 */
const LATEST_RELEASED = sql`(select lr.id from ${bootcamps} lr
  where lr.btc_released_at is not null or lr.int_released_at is not null
  order by lr.start_date desc, lr.updated_at desc limit 1)`;

/**
 * The class `email` graduated from at the latest released bootcamp: scored
 * there in a class that is released, the further if both; null for anyone
 * who is not one of its graduates.
 */
function graduatedIn(email: SQL): SQL {
  return sql`(select max(ga.stage) from ${evalsSubmissions} gs
      join ${evalsAssessments} ga on ga.id = gs.assessment_id
      join ${bootcamps} gb on gb.id = gs.bootcamp_id
     where gs.attendee_email = ${email} and gs.bootcamp_id = ${LATEST_RELEASED}
       and (case ga.stage when 'bootcamp' then gb.btc_released_at else gb.int_released_at end) is not null)`;
}

/** The latest released bootcamp and which of its classes are out: whose graduates Live Sessions shows. */
export type GraduatesBootcamp = { id: string; startDate: string; stages: ReleaseStage[] };

export async function graduatesBootcamp(): Promise<GraduatesBootcamp | null> {
  const { rows } = await db.execute<{ id: string; startDate: string; btc: boolean; int: boolean }>(sql`
    select b.id, b.start_date::text as "startDate", b.btc_released_at is not null as btc, b.int_released_at is not null as int
      from ${bootcamps} b where b.id = ${LATEST_RELEASED}`);
  const row = rows[0];
  if (!row) return null;
  const stages: ReleaseStage[] = [...(row.btc ? (["bootcamp"] as const) : []), ...(row.int ? (["intermediate"] as const) : [])];
  return { id: row.id, startDate: row.startDate, stages };
}

/**
 * One row per person in reach with a past record: their level, latest class
 * day, name, key, whether they are still here, and their score in that level
 * at the newest bootcamp they had it.
 */
function people(reader: BootcampReader, mode: ScoreMode = "weighted"): SQL {
  const btc = classScore(sql`g.btc_id`, sql`g.email`, sql`'bootcamp'`, sql`g.track`, mode);
  const int = classScore(sql`g.int_id`, sql`g.email`, sql`'intermediate'`, sql`g.track`, mode);
  // The Participation of the class they are shown at: their furthest.
  const part = classScore(sql`(case g.level when 'intermediate' then g.int_id else g.btc_id end)`, sql`g.email`, sql`g.level`, sql`g.track`, mode);
  const pending = sql`coalesce(${btc.pgPending}, false)`;
  // A graduate's place among those who graduated from the same class on the same track.
  const shown = sql`(case h.graduated when 'intermediate' then h.int_average else h.btc_average end)`;
  return sql`(
    select h.*, (case when h.graduated is null or ${shown} is null or (h.graduated = 'bootcamp' and h.btc_pg_pending) then null
                 else rank() over (partition by h.graduated, h.track order by ${shown} desc nulls last) end)::int as place
      from (
    select g.*, ${btc.average} as btc_average, ${int.average} as int_average, ${part.participation} as participation,
           ${pending} as btc_pg_pending
      from (
        select r.email,
               (case when ${ATTENDED_INT} then 'intermediate' else 'bootcamp' end) as level,
               (case when ${ATTENDED_INT} then 2 else 1 end) as rank,
               max(r.day)::text as date,
               -- Their furthest class's newest bootcamp: an INT, if they have one, sorts first.
               -- The newest bootcamp they had each class at; null for a class not yet attended.
               (array_agg(r.bootcamp_id order by r.day desc) filter (where r.stage = 'bootcamp'))[1] as btc_id,
               (array_agg(r.bootcamp_id order by r.day desc) filter (where r.stage = 'intermediate'))[1] as int_id,
               ${nameOf(sql`r.email`)} as full_name,
               coalesce((select bool_or(n.active) from ${employees} n where n.email = r.email), false) as active,
               ${keyOf(sql`r.email`)} as key,
               (select ${assessedTrackOf("n")} from ${employees} n where n.email = r.email order by n.active desc, n.id limit 1) as track,
               ${graduatedIn(sql`r.email`)} as graduated
          from ${pastRecords(reader)} r
         where ${inReach(reader, sql`r.email`)}
         group by r.email
      ) g
      ) h
  )`;
}

const STATUS_FILTER: Record<HistoryStatus, SQL> = { active: sql`p.active`, inactive: sql`not p.active` };

const RECORD_SORT_COLUMNS: Record<BootcampRecordSort, SQL> = {
  date: sql`p.date`,
  fullName: sql`lower(p.full_name)`,
  level: sql`p.rank`,
  bootcampScore: sql`p.btc_average`,
  intermediateScore: sql`p.int_average`,
  participation: sql`p.participation`,
  rank: sql`p.place`,
};

export type BootcampRecordRow = {
  key: string;
  email: string;
  fullName: string | null;
  level: BootcampLevel;
  /** Their latest BTC or INT day. */
  date: string;
  /** Sent by the last HiBob sync: still at Harness. */
  active: boolean;
  /** Their Bootcamp score at the newest bootcamp they had it, as the current cohort shows it; null with none. */
  bootcampScore: number | null;
  /** Their Intermediate score likewise; null before they have attended it or with none. */
  intermediateScore: number | null;
  /** Their Participation score in the class shown (their furthest), from 1 to 4, in neither score; null before it is scored. */
  participation: number | null;
  /** Their track as eVals assesses them, which their rank is among; null for someone HiBob no longer sends. */
  track: TrackFilter | null;
  /** A Sales rep with no PG points yet in a Bootcamp class not released: their Bootcamp score is provisional and they are not ranked. */
  pgPending: boolean;
  /**
   * Their place among those who graduated from the same class on the same
   * track, or among the class still being judged on its track, by the score
   * shown, from 1; ties share a place. Null for anyone else, and with no score.
   */
  rank: number | null;
  /** Who has opened their card, newest first, at most `VIEWERS_SHOWN`; none until the reader has. */
  viewers: CardViewer[];
  viewerCount: number;
  /** The class they graduated from at the latest released bootcamp (`graduatesBootcamp`); null for anyone else. */
  graduated: ReleaseStage | null;
  /** For an Assessments Viewer, the class still being judged they are in (`classStages`); always null for anyone else. */
  inClass: ReleaseStage | null;
};

/**
 * Narrows the records: `graduates` to the latest released bootcamp's, of one
 * class with `stage`; `inClass` names the class still being judged, whose
 * members each row marks, given only to an Assessments Viewer.
 */
export type RecordScope = {
  graduates?: boolean;
  stage?: ReleaseStage | null;
  inClass?: { bootcamp: CohortBootcamp; stages: ReleaseStage[] } | null;
};

/** The members of the class still being judged, by email and stage, or an empty list without one. */
async function classMembersSql(inClass: RecordScope["inClass"]): Promise<SQL> {
  return inClass && inClass.stages.length > 0
    ? sql`select c.email, c.stage from (${await cohortSql(inClass.bootcamp, inClass.stages)}) c`
    : sql`select null::text as email, null::text as stage where false`;
}

/** One page of the people the reader may see with a record, newest class first by default; the search matches the name or email. */
export async function listBootcampRecords(
  reader: BootcampReader,
  query: ListQuery<BootcampRecordSort>,
  status: HistoryStatus | null = null,
  track: TrackFilter | null = null,
  scope: RecordScope = {},
  mode: ScoreMode = "weighted",
): Promise<Page<BootcampRecordRow>> {
  const { limit, offset } = pageWindow(query.page);
  const where = and(
    sql`true`,
    searchAny(query.q, [sql`p.full_name`, sql`p.email`]),
    status ? STATUS_FILTER[status] : undefined,
    track ? sql`p.track = ${track}` : undefined,
    scope.graduates ? (scope.stage ? sql`p.graduated = ${scope.stage}` : sql`p.graduated is not null`) : undefined,
  );
  // A class shares one day, so its people fall back to name order.
  const order = orderFor(RECORD_SORT_COLUMNS[query.sort], query.dir, sql`lower(p.full_name) asc nulls last`, sql`p.email`);
  const inClass = reader.all ? scope.inClass : null;
  const { rows } = await db.execute<BootcampRecordRow>(sql`
    with cls as (${await classMembersSql(inClass)})
    select p.key, p.email, p.full_name as "fullName", p.level, p.date, p.active, p.btc_average as "bootcampScore", p.int_average as "intermediateScore",
           p.participation, p.track, p.btc_pg_pending as "pgPending", ${reader.all ? sql`p.place` : sql`null::int`} as rank,
           ${viewersOf(reader, sql`p.email`)} as viewers, ${viewerCountOf(reader, sql`p.email`)} as "viewerCount",
           p.graduated, (select c.stage from cls c where c.email = p.email limit 1) as "inClass"
      from ${people(reader, mode)} p
     where ${where}
     order by ${sql.join(order, sql`, `)}
     limit ${limit} offset ${offset}`);
  return toPage(rows, query.page);
}

export type BootcampRecordCounts = { total: number; graduates: Record<ReleaseStage, number> } & Record<HistoryStatus, number> &
  Record<TrackFilter, number>;

/**
 * How many people the reader may see with a record, how many are still here,
 * and how many graduated from each class of the latest released bootcamp,
 * whatever the search. The track counts are of the people the table shows
 * (the class, the graduates or everyone, narrowed by `filters`' stage and
 * status, but not its track), so a chip's number is what pressing it leaves;
 * without `view` they are of everyone.
 */
export async function bootcampRecordCounts(
  reader: BootcampReader,
  view?: { context: LiveSessionsContext; filters: LiveSessionsFilters },
): Promise<BootcampRecordCounts> {
  const { rows } = await db.execute<{ total: number; active: number; sales: number; engineer: number; btc: number; int: number }>(sql`
    select count(*)::int as total, (count(*) filter (where p.active))::int as active,
           (count(*) filter (where p.track = 'sales'))::int as sales,
           (count(*) filter (where p.track = 'engineer'))::int as engineer,
           (count(*) filter (where p.graduated = 'bootcamp'))::int as btc,
           (count(*) filter (where p.graduated = 'intermediate'))::int as int
      from ${people(reader)} p`);
  const total = rows[0]?.total ?? 0;
  const active = rows[0]?.active ?? 0;
  const tracks = view
    ? await trackCounts(reader, view.context, view.filters)
    : { sales: rows[0]?.sales ?? 0, engineer: rows[0]?.engineer ?? 0 };
  return {
    total,
    active,
    inactive: total - active,
    ...tracks,
    graduates: { bootcamp: rows[0]?.btc ?? 0, intermediate: rows[0]?.int ?? 0 },
  };
}

/** The Sales and Engineer counts among the people Live Sessions' table shows under `filters`, ignoring its track and search. */
async function trackCounts(
  reader: BootcampReader,
  context: LiveSessionsContext,
  filters: LiveSessionsFilters,
): Promise<Record<TrackFilter, number>> {
  const counts: Record<TrackFilter, number> = { sales: 0, engineer: 0 };
  if (filters.show === "class" && context.class) {
    const stages = classStages(reader, context.class.bootcamp).filter((st) => !filters.stage || st === filters.stage);
    if (stages.length === 0) return counts;
    const { rows } = await db.execute<{ track: TrackFilter; count: number }>(sql`
      select m.track, count(*)::int as count from (${await cohortMembers(reader, context.class.bootcamp, stages)}) m
       where m.track in ('sales', 'engineer') group by m.track`);
    for (const r of rows) counts[r.track] = r.count;
    return counts;
  }
  const where = and(
    sql`p.track in ('sales', 'engineer')`,
    filters.show === "graduates" ? (filters.stage ? sql`p.graduated = ${filters.stage}` : sql`p.graduated is not null`) : undefined,
    filters.status ? STATUS_FILTER[filters.status] : undefined,
  );
  const { rows } = await db.execute<{ track: TrackFilter; count: number }>(sql`
    select p.track, count(*)::int as count from ${people(reader)} p where ${where} group by p.track`);
  for (const r of rows) counts[r.track] = r.count;
  return counts;
}

/** The active bootcamp and whether each class's scores are out. */
export type CohortBootcamp = {
  id: string;
  startDate: string;
  /** False when it holds no intermediate class. */
  intermediate: boolean;
  /** False when it holds no Bootcamp class, so runs its intermediate alone. */
  holdsBootcamp: boolean;
  released: Record<ReleaseStage, { at: Date; byName: string | null } | null>;
};

const btcReleaser = sql`(select coalesce(nullif(u.name, ''), u.email) from ${users} u where u.id = ${bootcamps.btcReleasedBy})`;
const intReleaser = sql`(select coalesce(nullif(u.name, ''), u.email) from ${users} u where u.id = ${bootcamps.intReleasedBy})`;

/**
 * The bootcamp Live Sessions shows as the current cohort: the active one, or
 * with none active, the latest that is complete and has started, so marking a
 * bootcamp complete in the Scheduler leaves its cohort on the page until the
 * next one goes active. Of two complete ones on the same day, the one people
 * were scored at wins, then the one saved last. Null when there is neither.
 */
export async function cohortBootcamp(): Promise<CohortBootcamp | null> {
  const [row] = await db
    .select({
      id: bootcamps.id,
      startDate: bootcamps.startDate,
      btcDays: bootcamps.btcDays,
      intDays: bootcamps.intDays,
      btcReleasedAt: bootcamps.btcReleasedAt,
      btcReleasedBy: sql<string | null>`${btcReleaser}`,
      intReleasedAt: bootcamps.intReleasedAt,
      intReleasedBy: sql<string | null>`${intReleaser}`,
    })
    .from(bootcamps)
    .where(or(eq(bootcamps.status, "active"), and(eq(bootcamps.status, "complete"), lte(bootcamps.startDate, sql`current_date`))))
    .orderBy(
      sql`(${bootcamps.status} = 'active') desc`,
      desc(bootcamps.startDate),
      sql`exists (select 1 from ${evalsSubmissions} cs where cs.bootcamp_id = ${bootcamps.id}) desc`,
      desc(bootcamps.updatedAt),
    )
    .limit(1);
  if (!row) return null;
  return {
    id: row.id,
    startDate: row.startDate,
    intermediate: row.intDays !== null,
    holdsBootcamp: row.btcDays !== null,
    released: {
      bootcamp: row.btcReleasedAt ? { at: row.btcReleasedAt, byName: row.btcReleasedBy } : null,
      intermediate: row.intReleasedAt ? { at: row.intReleasedAt, byName: row.intReleasedBy } : null,
    },
  };
}

/**
 * The classes of `bootcamp` still being judged, which only an Assessments
 * Viewer sees: those not released yet. A class once released is its
 * graduates' (`graduatesBootcamp`), which everyone sees.
 */
export function classStages(reader: BootcampReader, bootcamp: CohortBootcamp): ReleaseStage[] {
  if (!reader.all) return [];
  const held = (["bootcamp", "intermediate"] as ReleaseStage[]).filter((stage) =>
    stage === "bootcamp" ? bootcamp.holdsBootcamp : bootcamp.intermediate,
  );
  return held.filter((stage) => bootcamp.released[stage] === null);
}

export type CohortRow = {
  key: string;
  email: string;
  fullName: string | null;
  stage: ReleaseStage;
  /** Assessments they have a scored submission for at this bootcamp, in their stage, Participation left out. */
  scored: number;
  /** Their score, as the mode shown asks (`weightedScore` or `unweightedScore`), to two decimal places; null with nothing in. */
  averageScore: number | null;
  /** Their Participation score, from 1 to 4, in neither score; null before it is scored. */
  participation: number | null;
  /** Their track as eVals assesses them. */
  track: TrackFilter | null;
  /** As on `BootcampRecordRow`: PG still to come, so the score is provisional and they are not ranked. */
  pgPending: boolean;
  /** Their place among the cohort's class on their track by that score, from 1; ties share a place; null with no score. */
  rank: number | null;
  /** The bootcamp's start date, which is the day of both its classes. */
  date: string;
  /** Who has opened their card, newest first, at most `VIEWERS_SHOWN`; none until the reader has. */
  viewers: CardViewer[];
  viewerCount: number;
  /** As on `BootcampRecordRow`: the class they graduated from at the latest released bootcamp, or null. */
  graduated: ReleaseStage | null;
};

const COHORT_SORT_COLUMNS: Record<BootcampCohortSort, SQL> = {
  fullName: sql`lower(m.full_name)`,
  stage: sql`m.stage`,
  averageScore: sql`m.average`,
  participation: sql`m.participation`,
  rank: sql`m.rank`,
  // Every member shares the day, so this falls back to name order.
  date: sql`1`,
};

/**
 * `bootcamp`'s class in `stages`, as a query giving each member's `email`,
 * `stage` and `track`: everyone registered for it (`registeredFor`) who is
 * assessed on Sales or Engineer, and anyone scored at it, who stays after the
 * class is released even if that defers them from the next.
 */
async function cohortSql(bootcamp: { id: string; startDate: string }, stages: ReleaseStage[]): Promise<SQL> {
  const inStages = sql.join(
    stages.map((st) => sql`${st}`),
    sql`, `,
  );
  return sql`
    select distinct on (c.email) c.email, c.stage, e.track
      from (
        select g.email, g.stage, false as scored from (${registeredFor(bootcamp.id, inStages)}) g
        union
        select s.attendee_email, a.stage, true
          from ${evalsSubmissions} s join ${evalsAssessments} a on a.id = s.assessment_id
         where s.bootcamp_id = ${bootcamp.id} and a.stage in (${inStages})
      ) c
      left join lateral (
        select ${assessedTrackOf("n")} as track from ${employees} n where n.email = c.email order by n.active desc, n.id limit 1
      ) e on true
     where c.scored or e.track is not null
     -- Someone in both classes is listed once, at the further; scored first, so a score's stage wins.
     order by c.email, c.stage desc, c.scored desc`;
}

/** Everyone in `stage`'s cohort at `bootcamp`, by email: at most 1,000, for Generate to count as attending. */
export async function cohortEmails(bootcamp: { id: string; startDate: string }, stage: ReleaseStage): Promise<string[]> {
  const { rows } = await db.execute<{ email: string }>(sql`select c.email from (${await cohortSql(bootcamp, [stage])}) c limit 1000`);
  return rows.map((r) => r.email);
}

/** The cohort in reach of the reader, one row per member, with their score: `listCohort` and `cohortCounts` read it. */
async function cohortMembers(
  reader: BootcampReader,
  bootcamp: CohortBootcamp,
  stages: ReleaseStage[],
  mode: ScoreMode = "weighted",
): Promise<SQL> {
  const score = classScore(sql`${bootcamp.id}::uuid`, sql`c.email`, sql`c.stage`, sql`c.track`, mode);
  return sql`
    with cohort as (${await cohortSql(bootcamp, stages)}),
    scored as (
      select c.email, c.stage, c.track, ${nameOf(sql`c.email`)} as full_name, ${keyOf(sql`c.email`)} as key,
             ${score.scored} as scored, ${score.average} as average, ${score.participation} as participation,
             coalesce(${score.pgPending}, false) as pg_pending
        from cohort c
       where ${inReach(reader, sql`c.email`)}
    )
    select s.*, (case when s.average is null or s.pg_pending then null
                 else rank() over (partition by s.stage, s.track order by s.average desc nulls last) end)::int as rank
      from scored s`;
}

/**
 * One page of the cohort bootcamp's class still being judged, in reach of
 * the reader, as `cohortSql` has it, of one class when `stage` is given.
 * Empty for anyone below Assessments Viewer, and for a class released.
 */
export async function listCohort(
  reader: BootcampReader,
  bootcamp: CohortBootcamp,
  query: ListQuery<BootcampCohortSort>,
  stage: ReleaseStage | null = null,
  track: TrackFilter | null = null,
  mode: ScoreMode = "weighted",
): Promise<Page<CohortRow>> {
  const stages = classStages(reader, bootcamp).filter((s) => !stage || s === stage);
  if (stages.length === 0) return toPage([], query.page);
  const { limit, offset } = pageWindow(query.page);
  const order = orderFor(COHORT_SORT_COLUMNS[query.sort], query.dir, sql`lower(m.full_name) asc nulls last`, sql`m.email`);
  const { rows } = await db.execute<CohortRow>(sql`
    select m.key, m.email, m.full_name as "fullName", m.stage, m.scored, m.average as "averageScore", m.participation, m.track, m.pg_pending as "pgPending", m.rank,
           ${bootcamp.startDate}::text as date,
           ${viewersOf(reader, sql`m.email`)} as viewers, ${viewerCountOf(reader, sql`m.email`)} as "viewerCount",
           ${graduatedIn(sql`m.email`)} as graduated
      from (${await cohortMembers(reader, bootcamp, stages, mode)}) m
     where ${and(sql`true`, searchAny(query.q, [sql`m.full_name`, sql`m.email`]), track ? sql`m.track = ${track}` : undefined)}
     order by ${sql.join(order, sql`, `)}
     limit ${limit} offset ${offset}`);
  return toPage(rows, query.page);
}

/** How many of the cohort in reach of the reader are in each class still being judged they may see, whatever the search. */
export async function cohortCounts(reader: BootcampReader, bootcamp: CohortBootcamp): Promise<Record<ReleaseStage, number>> {
  const counts: Record<ReleaseStage, number> = { bootcamp: 0, intermediate: 0 };
  const stages = classStages(reader, bootcamp);
  if (stages.length === 0) return counts;
  const { rows } = await db.execute<{ stage: ReleaseStage; count: number }>(sql`
    select m.stage, count(*)::int as count from (${await cohortMembers(reader, bootcamp, stages)}) m group by m.stage`);
  for (const r of rows) counts[r.stage] = r.count;
  return counts;
}

/** What Live Sessions can show the reader: the latest graduates, and for an Assessments Viewer the class still being judged. */
export type LiveSessionsContext = {
  graduates: GraduatesBootcamp | null;
  class: { bootcamp: CohortBootcamp; stages: ReleaseStage[] } | null;
};

export async function liveSessionsContext(reader: BootcampReader): Promise<LiveSessionsContext> {
  const [graduates, bootcamp] = await Promise.all([graduatesBootcamp(), reader.all ? cohortBootcamp() : null]);
  const stages = bootcamp ? classStages(reader, bootcamp) : [];
  return { graduates, class: bootcamp && stages.length > 0 ? { bootcamp, stages } : null };
}

/** How Live Sessions' one table is narrowed. `stage` applies to the graduates and the class, `status` only to `all`. */
export type LiveSessionsFilters = {
  show: LiveSessionsShow;
  status: HistoryStatus | null;
  track: TrackFilter | null;
  stage: ReleaseStage | null;
  /** Which of a class's two scores the table shows and ranks by. */
  mode: ScoreMode;
};

/**
 * The filters `get` asks for, as the reader may have them: the graduates
 * when it names none and there are some, else everyone; the class only for
 * an Assessments Viewer while one is being judged; a stage only of the
 * graduates or the class, and only one they hold. Anything else is dropped,
 * as a bad sort is.
 */
export function liveSessionsFilters(context: LiveSessionsContext, get: (name: string) => unknown): LiveSessionsFilters {
  const fallback: LiveSessionsShow = context.graduates ? "graduates" : "all";
  const asked = get("show");
  let show: LiveSessionsShow = isLiveSessionsShow(asked) ? asked : fallback;
  if ((show === "class" && !context.class) || (show === "graduates" && !context.graduates)) show = fallback;
  const held = show === "class" ? context.class!.stages : show === "graduates" ? context.graduates!.stages : [];
  const stage = get("stage");
  const status = get("status");
  const track = get("track");
  const weights = get("weights");
  return {
    mode: isScoreMode(weights) ? weights : "weighted",
    show,
    status: show === "all" && isHistoryStatus(status) ? status : null,
    track: isTrackFilter(track) ? track : null,
    stage: isReleaseStage(stage) && held.includes(stage) ? stage : null,
  };
}

/**
 * The query Live Sessions' table is read with: `query` as asked, except that a
 * viewer opens a class or its graduates ranked, best first, until they sort
 * otherwise. Shared with the person's page, so Previous and Next step through
 * the table in the order it shows.
 */
export function rankedByDefault(
  reader: BootcampReader,
  filters: LiveSessionsFilters,
  query: ListQuery<BootcampRecordSort>,
  askedSort: unknown,
): ListQuery<BootcampRecordSort> {
  return reader.all && filters.show !== "all" && !askedSort ? { ...query, sort: "rank", dir: "asc" } : query;
}

/** A History sort as the class's own: its stage is the level shown. */
const COHORT_SORT_FOR: Record<BootcampRecordSort, BootcampCohortSort> = {
  date: "date",
  fullName: "fullName",
  level: "stage",
  bootcampScore: "averageScore",
  intermediateScore: "averageScore",
  participation: "participation",
  rank: "rank",
};

/**
 * One page of Live Sessions' table as `filters` narrow it. The class still
 * being judged is its members with their score there, each `inClass`; anything
 * else is people with a record, each marked with whether they graduated from
 * the latest released bootcamp and, for an Assessments Viewer, the class they
 * are in.
 */
export async function listLiveSessions(
  reader: BootcampReader,
  context: LiveSessionsContext,
  filters: LiveSessionsFilters,
  query: ListQuery<BootcampRecordSort>,
): Promise<Page<BootcampRecordRow>> {
  // Only an Assessments Viewer compares the two scores, and sees where people rank.
  const mode: ScoreMode = reader.all ? filters.mode : "weighted";
  if (filters.show === "class" && context.class) {
    const page = await listCohort(
      reader,
      context.class.bootcamp,
      { ...query, sort: COHORT_SORT_FOR[query.sort] },
      filters.stage,
      filters.track,
      mode,
    );
    return {
      ...page,
      rows: page.rows.map((m) => ({
        key: m.key,
        email: m.email,
        fullName: m.fullName,
        date: m.date,
        viewers: m.viewers,
        viewerCount: m.viewerCount,
        graduated: m.graduated,
        level: m.stage,
        active: true,
        inClass: m.stage,
        participation: m.participation,
        track: m.track,
        pgPending: m.pgPending,
        rank: reader.all ? m.rank : null,
        // A class's members show their score in that class only.
        bootcampScore: m.stage === "bootcamp" ? m.averageScore : null,
        intermediateScore: m.stage === "intermediate" ? m.averageScore : null,
      })),
    };
  }
  return listBootcampRecords(
    reader,
    query,
    filters.status,
    filters.track,
    { graduates: filters.show === "graduates", stage: filters.stage, inClass: context.class },
    mode,
  );
}

export type ReleaseError = "no_bootcamp" | "no_intermediate" | "unscored" | "no_exit_exam" | "no_feedback";

export const RELEASE_STATUS_FOR: Record<ReleaseError, number> = {
  no_bootcamp: 409,
  no_intermediate: 409,
  unscored: 409,
  no_exit_exam: 409,
  no_feedback: 409,
};

/** Some of the people a class is waiting on: at most 100 names, and how many in all. */
export type Waiting = { total: number; names: string[] };

/** What holds up a class's release: who is waiting on a score, an exit exam, or overall feedback. */
export type ReleaseBlockers = { unscored: Waiting; noExitExam: Waiting; noFeedback: Waiting };

/**
 * Everyone in `stage`'s cohort at `bootcamp` whose class review, `r`, fails
 * `complete`; someone with no review fails it too. At most 100 names, and
 * how many in all.
 */
async function cohortWithoutReview(bootcamp: { id: string; startDate: string }, stage: ReleaseStage, complete: SQL): Promise<Waiting> {
  const { rows } = await db.execute<{ name: string; total: number }>(sql`
    with cohort as (${await cohortSql(bootcamp, [stage])})
    select coalesce(${nameOf(sql`c.email`)}, c.email) as name, count(*) over ()::int as total
      from cohort c
      left join ${bootcampClassReviews} r
        on r.bootcamp_id = ${bootcamp.id} and r.stage = c.stage and r.attendee_email = c.email
     where not coalesce(${complete}, false)
     order by lower(coalesce(${nameOf(sql`c.email`)}, c.email))
     limit 100`);
  return { total: rows[0]?.total ?? 0, names: rows.map((r) => r.name) };
}

/**
 * Everything that holds up `stage`'s release at `bootcamp`: anyone waiting
 * on a score (`unscoredAttendees`), anyone in the cohort without an exit
 * exam, and anyone without both overall positive and constructive feedback.
 */
export async function releaseBlockers(bootcamp: { id: string; startDate: string }, stage: ReleaseStage): Promise<ReleaseBlockers> {
  const [unscored, noExitExam, noFeedback] = await Promise.all([
    unscoredAttendees(bootcamp, stage),
    cohortWithoutReview(bootcamp, stage, sql`r.exit_exam is not null`),
    cohortWithoutReview(bootcamp, stage, sql`btrim(r.positive_feedback) <> '' and btrim(r.constructive_feedback) <> ''`),
  ]);
  return { unscored, noExitExam, noFeedback };
}

/**
 * Everyone in `stage`'s class at `bootcamp` still waiting on a score: a
 * member of its cohort without a scored submission for every active
 * assessment of the class taught to their track, and Participation; or
 * anyone with a submission there whose score is blank. At most 100 names,
 * and how many in all.
 */
export async function unscoredAttendees(
  bootcamp: { id: string; startDate: string },
  stage: ReleaseStage,
): Promise<{ total: number; names: string[] }> {
  const { rows } = await db.execute<{ name: string; total: number }>(sql`
    with cohort as (${await cohortSql(bootcamp, [stage])}),
    waiting as (
      select c.email
        from cohort c
       where exists (
               select 1 from ${evalsAssessments} a
                where a.stage = c.stage
                  and ((a.active and a.built_in is null and (a.audience = 'both' or a.audience = c.track))
                       or a.built_in = 'participation')
                  and not exists (
                        select 1 from ${evalsSubmissions} s
                         where s.bootcamp_id = ${bootcamp.id} and s.assessment_id = a.id
                           and s.attendee_email = c.email and s.average_score is not null))
      union
      select s.attendee_email
        from ${evalsSubmissions} s join ${evalsAssessments} a on a.id = s.assessment_id
       where s.bootcamp_id = ${bootcamp.id} and a.stage = ${stage} and s.average_score is null
    )
    select coalesce(${nameOf(sql`w.email`)}, w.email) as name, count(*) over ()::int as total
      from waiting w
     order by lower(coalesce(${nameOf(sql`w.email`)}, w.email))
     limit 100`);
  return { total: rows[0]?.total ?? 0, names: rows.map((r) => r.name) };
}

/** Everyone scored in `stage` at the bootcamp `bootcampId`, lowercased: who a release of it reaches. */
export async function classAttendees(
  bootcampId: string,
  stage: ReleaseStage,
  executor: Pick<typeof db, "execute"> = db,
): Promise<string[]> {
  const { rows } = await executor.execute<{ email: string }>(sql`
    select distinct s.attendee_email as email
      from ${evalsSubmissions} s join ${evalsAssessments} a on a.id = s.assessment_id
     where s.bootcamp_id = ${bootcampId} and a.stage = ${stage}`);
  return rows.map((r) => r.email);
}

/**
 * Releases one class of the active bootcamp to managers, from now on, and
 * completes it: everyone scored in that class has attended it
 * (`lib/evals/attendance.ts`). That moves a BTC class on to Intermediate on
 * the active bootcamp's Cohort tab, and takes an INT class off it. A class with anyone
 * still waiting on a score, an exit exam or overall feedback
 * (`releaseBlockers`) cannot be released. Once released it stays
 * so; releasing again changes nothing, and says when it was. `written`
 * counts the people scored in it. Everyone scored in it also loses the eye on
 * their card (`scorecard_views`): a manager who opened it before now has
 * results they have not seen. Releasing the active bootcamp's last class
 * (`releasesLast`) also completes it and makes the next scheduled bootcamp
 * active (`handOverActive`), so its graduates are next placed in that one's
 * classes, never in a class of the bootcamp they have just finished.
 */
export async function releaseScores(
  actorId: string,
  stage: ReleaseStage,
): Promise<
  | {
      ok: true;
      bootcamp: { id: string; startDate: string };
      releasedAt: Date;
      written: number;
      /** Everyone scored in the class, lowercased, when this call released it; empty when it was already. */
      attendees: string[];
      /** When this call released the active bootcamp's last class: it completed, and what became active. */
      handover: Handover | null;
    }
  | { ok: false; error: ReleaseError }
> {
  const bootcamp = await cohortBootcamp();
  if (!bootcamp) return { ok: false, error: "no_bootcamp" };
  if (stage === "intermediate" && !bootcamp.intermediate) return { ok: false, error: "no_intermediate" };
  const done = { id: bootcamp.id, startDate: bootcamp.startDate };
  const already = bootcamp.released[stage];
  if (already) return { ok: true, bootcamp: done, releasedAt: already.at, written: 0, attendees: [], handover: null };
  const blockers = await releaseBlockers(bootcamp, stage);
  if (blockers.unscored.total > 0) return { ok: false, error: "unscored" };
  if (blockers.noExitExam.total > 0) return { ok: false, error: "no_exit_exam" };
  if (blockers.noFeedback.total > 0) return { ok: false, error: "no_feedback" };

  const now = new Date();
  const [atColumn, byColumn] =
    stage === "bootcamp" ? (["btcReleasedAt", "btcReleasedBy"] as const) : (["intReleasedAt", "intReleasedBy"] as const);
  const result = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(bootcamps)
      .set({ [atColumn]: now, [byColumn]: actorId, updatedAt: now })
      .where(and(eq(bootcamps.id, bootcamp.id), isNull(bootcamps[atColumn])))
      .returning({ at: bootcamps[atColumn] });
    // Someone else released it between our read and our write.
    if (!row) return null;
    const emails = await classAttendees(bootcamp.id, stage, tx);
    // Their card now has results no one has seen, so every eye on it starts over.
    for (let i = 0; i < emails.length; i += 500) {
      await tx.delete(scorecardViews).where(inArray(scorecardViews.attendeeEmail, emails.slice(i, i + 500)));
    }
    return { releasedAt: row.at ?? now, emails };
  });
  if (!result) {
    return {
      ok: true,
      bootcamp: done,
      releasedAt: (await cohortBootcamp())?.released[stage]?.at ?? now,
      written: 0,
      attendees: [],
      handover: null,
    };
  }
  await retrackEmployees(result.emails);
  // Read again, so a release of the other class made meanwhile still counts.
  const after = await cohortBootcamp();
  const last = after?.id === bootcamp.id && releasesLast(after, stage) && (await activeBootcamp())?.id === bootcamp.id;
  return {
    ok: true,
    bootcamp: done,
    releasedAt: result.releasedAt,
    written: result.emails.length,
    attendees: result.emails,
    handover: last ? await handOverActive(bootcamp.id) : null,
  };
}

/** What the last release of the active bootcamp would hand over to, for its button to say; null when `stage` is not its last. */
export async function releaseHandover(
  bootcamp: CohortBootcamp,
  stage: ReleaseStage,
): Promise<{ next: { id: string; startDate: string } | null } | null> {
  if (bootcamp.released[stage] || !releasesLast(bootcamp, stage)) return null;
  if ((await activeBootcamp())?.id !== bootcamp.id) return null;
  return { next: await nextScheduledBootcamp() };
}

const uuidSchema = z.string().uuid();

/**
 * The email a person's key (see `keyOf`) stands for: an employee id or a
 * submission's. Null for neither.
 */
export async function resolvePerson(key: string): Promise<string | null> {
  if (key.length > 64) return null;
  const [employee] = await db.select({ email: employees.email }).from(employees).where(eq(employees.id, key));
  if (employee) return employee.email;
  if (uuidSchema.safeParse(key).success) {
    const [submission] = await db
      .select({ email: evalsSubmissions.attendeeEmail })
      .from(evalsSubmissions)
      .where(eq(evalsSubmissions.id, key));
    if (submission) return submission.email;
  }
  return null;
}

/** True when the reader may see the person `email` (lowercased), as `getBootcampPerson` decides it. */
export async function canReach(reader: BootcampReader, email: string): Promise<boolean> {
  if (reader.all) return true;
  const { rows } = await db.execute<{ ok: boolean }>(sql`select ${inReach(reader, sql`${email}`)} as ok`);
  return rows[0]?.ok ?? false;
}

export type PersonEmployee = Pick<
  Employee,
  "fullName" | "title" | "department" | "site" | "reportsToName" | "reportsToEmail" | "startDate" | "track"
>;

/** One criterion of a submission. */
export type SubmissionScore = { criterionId: string; criterionName: string; score: number; comment: string };

/** One assessment of the person, whole, as an Assessments Viewer sees it. */
export type PersonSubmission = {
  id: string;
  bootcamp: { id: string; startDate: string; status: BootcampStatus };
  stage: ReleaseStage;
  assessmentName: string;
  /** Set on the app's own assessment, Participation, whose score comes from marks. */
  builtIn: EvalsBuiltInAssessment | null;
  /** Its weight in the weighted score, against the class's other assessments. */
  weight: number;
  /** Null on a Participation assessment before Generate. */
  averageScore: number | null;
  positiveFeedback: string;
  constructiveFeedback: string;
  /** Whoever saved it last, by name or else email. */
  ownerName: string | null;
  submittedAt: Date;
  /** Also the version an edit must name. */
  updatedAt: Date;
  /** Managers can see its score. */
  released: boolean;
  scores: SubmissionScore[];
};

/** An administrator's overall view of the person in one class at one bootcamp. */
export type PersonReview = {
  bootcampId: string;
  stage: ReleaseStage;
  positiveFeedback: string;
  constructiveFeedback: string;
  otherNotes: string;
  entranceExam: number | null;
  exitExam: number | null;
  /** A Bootcamp Sales rep's Pipeline Generation points; null until entered. */
  pgPoints: number | null;
  /** The most PG points anyone has at that bootcamp's Bootcamp class, which theirs count against; null with none. */
  topPg: number | null;
  /** Also the version an edit must name. */
  updatedAt: Date;
};

export type BootcampPerson = {
  key: string;
  email: string;
  /** As HiBob last sent them; null for someone it no longer sends, or never did. */
  employee: PersonEmployee | null;
  /** Their track as eVals assesses them, which decides whether PG counts; null without one. */
  track: TrackFilter | null;
  /** BTC and INT as a manager sees them. */
  classes: Record<ReleaseStage, ClassSummary>;
  /**
   * Null for a reader outside Assessments: the submissions behind `classes`,
   * which only Assessments sees, and each class's review as entered.
   */
  records: { submissions: PersonSubmission[]; reviews: PersonReview[] } | null;
  /** Null for someone with no finished Diagnostic subject: how they placed. */
  diagnostic: PersonDiagnostic | null;
  /** Null for someone who has never signed in, and while Coach Canary has no map. */
  coachCanary: PersonCoachCanary | null;
};

/**
 * One person's BTC and INT for the reader, or null when the key names no one
 * or someone out of their reach. A manager gets `classes` alone; an
 * Assessments Viewer also gets every submission, comments and all.
 */
export async function getBootcampPerson(reader: BootcampReader, key: string): Promise<BootcampPerson | null> {
  const email = await resolvePerson(key);
  if (!email) return null;
  if (!(await canReach(reader, email))) return null;

  const s = evalsSubmissions;
  const r = bootcampClassReviews;
  const [[employee], submitted, reviewed] = await Promise.all([
    db
      .select({
        fullName: employees.fullName,
        title: employees.title,
        department: employees.department,
        site: employees.site,
        reportsToName: employees.reportsToName,
        reportsToEmail: employees.reportsToEmail,
        startDate: employees.startDate,
        track: employees.track,
        assessedTrack: assessedTrackOf(),
      })
      .from(employees)
      .where(and(eq(employees.email, email), eq(employees.active, true)))
      .orderBy(asc(employees.fullName))
      .limit(1),
    db
      .select({
        id: s.id,
        bootcamp: { id: bootcamps.id, startDate: bootcamps.startDate, status: bootcamps.status },
        stage: evalsAssessments.stage,
        assessmentName: s.assessmentName,
        builtIn: evalsAssessments.builtIn,
        weight: evalsAssessments.weight,
        averageScore: s.averageScore,
        positiveFeedback: s.positiveFeedback,
        constructiveFeedback: s.constructiveFeedback,
        ownerName: sql<string | null>`coalesce(nullif(${users.name}, ''), ${users.email})`,
        submittedAt: s.submittedAt,
        updatedAt: s.updatedAt,
        released: sql<boolean>`(case ${evalsAssessments.stage} when 'bootcamp' then ${bootcamps.btcReleasedAt} is not null else ${bootcamps.intReleasedAt} is not null end)`,
      })
      .from(s)
      .innerJoin(bootcamps, eq(bootcamps.id, s.bootcampId))
      .innerJoin(evalsAssessments, eq(evalsAssessments.id, s.assessmentId))
      .leftJoin(users, eq(users.id, s.ownerId))
      .where(eq(s.attendeeEmail, email))
      .orderBy(desc(bootcamps.startDate), asc(evalsAssessments.stage), sql`lower(${s.assessmentName})`, s.id)
      .limit(PAGE_SIZE),
    db
      .select({
        bootcampId: r.bootcampId,
        stage: sql<ReleaseStage>`${r.stage}`,
        positiveFeedback: r.positiveFeedback,
        constructiveFeedback: r.constructiveFeedback,
        otherNotes: r.otherNotes,
        entranceExam: r.entranceExam,
        exitExam: r.exitExam,
        pgPoints: r.pgPoints,
        topPg: sql<number | null>`(select max(t.pg_points) from ${bootcampClassReviews} t where t.bootcamp_id = ${r.bootcampId} and t.stage = 'bootcamp')`,
        updatedAt: r.updatedAt,
      })
      .from(r)
      .where(and(eq(r.attendeeEmail, email), inArray(r.stage, [...RELEASE_STAGES])))
      .limit(PAGE_SIZE),
  ]);
  const visible = reader.all ? submitted : submitted.filter((x) => x.released);
  // A review belongs to a class they were assessed in, so it is seen where its submissions are.
  const reviews = reviewed.filter((x) => visible.some((v) => v.bootcamp.id === x.bootcampId && v.stage === x.stage));

  const track = isTrackFilter(employee?.assessedTrack) ? employee.assessedTrack : null;
  const classes = {
    bootcamp: classFor("bootcamp", track, visible, reviews),
    intermediate: classFor("intermediate", track, visible, reviews),
  };
  // Not released in classes, so every reader who may see the person sees them.
  const userId = await userIdOf(email);
  // Each section shows only while Reporting Settings → Live Sessions Settings has it on.
  const shown = await getLiveSessionsSettings();
  const [diagnostic, coachCanary] = await Promise.all([
    userId && shown.diagnostic ? getPersonDiagnostic(userId) : null,
    userId && shown.coachCanary ? getPersonCoachCanary(userId) : null,
  ]);
  const shownEmployee = employee ? withoutAssessedTrack(employee) : null;
  if (!reader.all) return { key, email, employee: shownEmployee, track, classes, records: null, diagnostic, coachCanary };

  const ids = visible.map((x) => x.id);
  const scores =
    ids.length === 0
      ? []
      : await db
          .select({
            submissionId: evalsSubmissionScores.submissionId,
            criterionId: evalsSubmissionScores.criterionId,
            criterionName: evalsSubmissionScores.criterionName,
            score: evalsSubmissionScores.score,
            comment: evalsSubmissionScores.comment,
          })
          .from(evalsSubmissionScores)
          .leftJoin(evalsAssessmentCriteria, eq(evalsAssessmentCriteria.id, evalsSubmissionScores.criterionId))
          .where(inArray(evalsSubmissionScores.submissionId, ids))
          // The order the form asks them in.
          .orderBy(sql`${evalsAssessmentCriteria.position} nulls last`, evalsSubmissionScores.criterionName)
          .limit(ids.length * EVALS_ASSESSMENT_LIMITS.criteria);
  const scoresOf = new Map<string, SubmissionScore[]>();
  for (const { submissionId, ...score } of scores) {
    scoresOf.set(submissionId, [...(scoresOf.get(submissionId) ?? []), score]);
  }

  return {
    key,
    email,
    employee: shownEmployee,
    track,
    classes,
    records: { submissions: visible.map((x) => ({ ...x, scores: scoresOf.get(x.id) ?? [] })), reviews },
    diagnostic,
    coachCanary,
  };
}

/** `employee` as the person's page shows it, without the track only the scores use. */
function withoutAssessedTrack(employee: PersonEmployee & { assessedTrack: unknown }): PersonEmployee {
  return {
    fullName: employee.fullName,
    title: employee.title,
    department: employee.department,
    site: employee.site,
    reportsToName: employee.reportsToName,
    reportsToEmail: employee.reportsToEmail,
    startDate: employee.startDate,
    track: employee.track,
  };
}

/**
 * One class as a manager sees it: the newest bootcamp they were scored at in
 * it, with its review, scored by `weightedScore` and `unweightedScore` on
 * `track` as the lists score it. Participation is shown on its own and is in
 * neither score.
 */
function classFor(
  stage: ReleaseStage,
  track: TrackFilter | null,
  submitted: {
    bootcamp: { id: string; startDate: string };
    stage: ReleaseStage;
    assessmentName: string;
    builtIn: EvalsBuiltInAssessment | null;
    weight: number;
    averageScore: number | null;
    positiveFeedback: string;
    constructiveFeedback: string;
    released: boolean;
  }[],
  reviews: PersonReview[],
): ClassSummary {
  const inStage = submitted.filter((x) => x.stage === stage);
  // Newest bootcamp first, as fetched.
  const newest = inStage[0]?.bootcamp;
  if (!newest) return NOT_ATTENDED;
  const atNewest = inStage.filter((x) => x.bootcamp.id === newest.id);
  const counted = atNewest.filter((x) => x.builtIn === null && x.averageScore !== null);
  const scored = counted.map((x) => ({ name: x.assessmentName, score: x.averageScore!, feedback: feedbackShown(x.averageScore!, x) }));
  const review = reviews.find((x) => x.bootcampId === newest.id && x.stage === stage);
  const pgPoints = review?.pgPoints ?? null;
  const withPg = countsPg(stage, track, pgPoints);
  const topPg = review?.topPg ?? null;
  const parts = {
    assessments: counted.map((x) => ({ score: x.averageScore!, weight: x.weight })),
    entrance: review?.entranceExam ?? null,
    exit: review?.exitExam ?? null,
    pgPoints,
    topPg,
    withPg,
    // A class's scores are final once it is released.
    final: atNewest.some((x) => x.released),
  };
  return {
    date: newest.startDate,
    score: weightedScore(parts),
    unweightedScore: unweightedScore(parts),
    participation: atNewest.find((x) => x.builtIn === "participation")?.averageScore ?? null,
    entranceExam: review?.entranceExam ?? null,
    exitExam: review?.exitExam ?? null,
    pg: withPg && pgPoints !== null ? { points: pgPoints, share: topPg ? Math.round((pgPoints / topPg) * 10000) / 100 : null } : null,
    pgPending: pgPending(parts),
    exercises: scored,
    positiveFeedback: review?.positiveFeedback ?? "",
    constructiveFeedback: review?.constructiveFeedback ?? "",
    otherNotes: review?.otherNotes ?? "",
    examAverage: review ? examAverage(review.entranceExam, review.exitExam) : null,
  };
}

/**
 * The feedback a manager reads under an assessment's score, as they see it
 * rounded: the positive for a 4, the constructive for a 1 or 2, none for a 3.
 */
function feedbackShown(average: number, s: { positiveFeedback: string; constructiveFeedback: string }): string | null {
  const whole = wholeScore(average);
  const text = whole === 4 ? s.positiveFeedback : whole <= 2 ? s.constructiveFeedback : "";
  return text || null;
}

const L = EVALS_ASSESSMENT_LIMITS;

/**
 * An administrator's correction to a submission: every criterion it was
 * scored on, and both feedback boxes. A submission scored on no criteria,
 * such as one carried over from the old bootcamp history, takes its average
 * as `averageScore` instead.
 */
export const submissionEditSchema = z.object({
  scores: z
    .array(
      z.object({
        criterionId: z.string().uuid(),
        score: z.number().int().min(1).max(4),
        comment: z.string().trim().max(L.comment).default(""),
      }),
    )
    .max(L.criteria)
    .default([]),
  averageScore: z
    .number()
    .min(BOOTCAMP_SCORE.min)
    .max(BOOTCAMP_SCORE.max)
    .refine((n) => Number(n.toFixed(BOOTCAMP_SCORE.decimals)) === n, {
      message: `at most ${BOOTCAMP_SCORE.decimals} decimal place`,
    })
    .optional(),
  positiveFeedback: z.string().trim().max(L.feedback).default(""),
  constructiveFeedback: z.string().trim().max(L.feedback).default(""),
  /** The `updatedAt` of the version this corrects. */
  revises: z.string().datetime({ offset: true }),
});

export type SubmissionEdit = z.infer<typeof submissionEditSchema>;

export type SubmissionEditError = "invalid" | "not_found" | "feedback_required" | "conflict";

export const SUBMISSION_EDIT_STATUS_FOR: Record<SubmissionEditError, number> = {
  invalid: 400,
  not_found: 404,
  feedback_required: 400,
  conflict: 409,
};

/**
 * Corrects a submission's scores, comments and feedback in place, at any
 * bootcamp. It keeps the criteria it was scored on, their names as scored,
 * its owner and its tags; the average follows the new scores, and the
 * feedback the eVals form requires for it still is. A submission with no
 * criteria takes the average it is given, and no feedback is required of it.
 */
export async function editSubmission(
  actorId: string,
  id: string,
  input: SubmissionEdit,
): Promise<
  | { ok: true; submission: { id: string; attendeeEmail: string; assessmentName: string; averageScore: number; updatedAt: Date } }
  | { ok: false; error: SubmissionEditError }
> {
  const s = evalsSubmissions;
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({
        id: s.id,
        attendeeEmail: s.attendeeEmail,
        assessmentName: s.assessmentName,
        updatedAt: s.updatedAt,
      })
      .from(s)
      .where(eq(s.id, id))
      .for("update", { of: s });
    if (!current) return { ok: false as const, error: "not_found" as const };
    if (current.updatedAt.getTime() !== Date.parse(input.revises)) return { ok: false as const, error: "conflict" as const };

    const scored = await tx
      .select({ criterionId: evalsSubmissionScores.criterionId, criterionName: evalsSubmissionScores.criterionName })
      .from(evalsSubmissionScores)
      .where(eq(evalsSubmissionScores.submissionId, id))
      .limit(L.criteria);
    const given = new Map(input.scores.map((sc) => [sc.criterionId, sc]));
    if (given.size !== input.scores.length || given.size !== scored.length || scored.some((c) => !given.has(c.criterionId))) {
      return { ok: false as const, error: "invalid" as const };
    }
    // Scored on criteria, the average is theirs; scored on none, it is the one given.
    if (scored.length > 0 === (input.averageScore !== undefined)) return { ok: false as const, error: "invalid" as const };

    const average = scored.length > 0 ? averageScore(input.scores.map((sc) => sc.score))! : input.averageScore!;
    const needed = scored.length > 0 ? requiredFeedback(wholeScore(average)) : null;
    if (needed === "constructive" && !input.constructiveFeedback) return { ok: false as const, error: "feedback_required" as const };
    if (needed === "positive" && !input.positiveFeedback) return { ok: false as const, error: "feedback_required" as const };

    const now = new Date();
    await tx
      .update(s)
      .set({
        averageScore: average,
        positiveFeedback: input.positiveFeedback,
        constructiveFeedback: input.constructiveFeedback,
        updatedAt: now,
      })
      .where(eq(s.id, id));
    if (scored.length > 0) {
      await tx.delete(evalsSubmissionScores).where(eq(evalsSubmissionScores.submissionId, id));
      await tx.insert(evalsSubmissionScores).values(
        scored.map((c) => ({
          submissionId: id,
          criterionId: c.criterionId,
          criterionName: c.criterionName,
          score: given.get(c.criterionId)!.score,
          comment: given.get(c.criterionId)!.comment,
        })),
      );
    }
    return {
      ok: true as const,
      submission: {
        id,
        attendeeEmail: current.attendeeEmail,
        assessmentName: current.assessmentName,
        averageScore: average,
        updatedAt: now,
      },
    };
  });
}

const examSchema = z
  .number()
  .min(BOOTCAMP_EXAM.min)
  .max(BOOTCAMP_EXAM.max)
  .refine((n) => Number(n.toFixed(BOOTCAMP_EXAM.decimals)) === n, {
    message: `at most ${BOOTCAMP_EXAM.decimals} decimal place`,
  })
  .nullable();

const pgSchema = z
  .number()
  .min(BOOTCAMP_PG.min)
  .max(BOOTCAMP_PG.max)
  .refine((n) => Number(n.toFixed(BOOTCAMP_PG.decimals)) === n, {
    message: `at most ${BOOTCAMP_PG.decimals} decimal place`,
  })
  .nullable();

/**
 * An administrator's overall view of someone in one class at one bootcamp:
 * the overall feedback their manager reads, and both exams as percentages,
 * either left out as null.
 */
export const classReviewSchema = z.object({
  bootcampId: z.string().uuid(),
  stage: z.enum(RELEASE_STAGES),
  positiveFeedback: z.string().trim().max(L.feedback).default(""),
  constructiveFeedback: z.string().trim().max(L.feedback).default(""),
  otherNotes: z.string().trim().max(L.feedback).default(""),
  entranceExam: examSchema.default(null),
  exitExam: examSchema.default(null),
  pgPoints: pgSchema.default(null),
  /** The `updatedAt` of the version this replaces; null for the first. */
  revises: z.string().datetime({ offset: true }).nullable(),
});

export type ClassReviewInput = z.infer<typeof classReviewSchema>;

export type ClassReviewError = "not_found" | "conflict";

export const CLASS_REVIEW_STATUS_FOR: Record<ClassReviewError, number> = { not_found: 404, conflict: 409 };

/**
 * Saves the review of the person `key` in one class they were assessed in,
 * whole: the feedback and both exams. `revises` must name the version it
 * replaces, or null when there is none yet.
 */
export async function saveClassReview(
  actorId: string,
  key: string,
  input: ClassReviewInput,
): Promise<
  | { ok: true; review: { email: string; bootcampId: string; stage: ReleaseStage; examAverage: number | null; updatedAt: Date } }
  | { ok: false; error: ClassReviewError }
> {
  const email = await resolvePerson(key);
  if (!email) return { ok: false, error: "not_found" };
  const r = bootcampClassReviews;
  return db.transaction(async (tx) => {
    const [assessed] = await tx
      .select({ id: evalsSubmissions.id })
      .from(evalsSubmissions)
      .innerJoin(evalsAssessments, eq(evalsAssessments.id, evalsSubmissions.assessmentId))
      .where(
        and(
          eq(evalsSubmissions.bootcampId, input.bootcampId),
          eq(evalsSubmissions.attendeeEmail, email),
          eq(evalsAssessments.stage, input.stage),
        ),
      )
      .limit(1);
    if (!assessed) return { ok: false as const, error: "not_found" as const };

    const where = and(eq(r.bootcampId, input.bootcampId), eq(r.stage, input.stage), eq(r.attendeeEmail, email));
    const [current] = await tx.select({ updatedAt: r.updatedAt }).from(r).where(where).for("update");
    const revises = input.revises === null ? null : Date.parse(input.revises);
    if ((current?.updatedAt.getTime() ?? null) !== revises) return { ok: false as const, error: "conflict" as const };

    const now = new Date();
    const values = {
      positiveFeedback: input.positiveFeedback,
      constructiveFeedback: input.constructiveFeedback,
      otherNotes: input.otherNotes,
      entranceExam: input.entranceExam,
      exitExam: input.exitExam,
      pgPoints: input.pgPoints,
      updatedBy: actorId,
      updatedAt: now,
    };
    if (current) await tx.update(r).set(values).where(where);
    else {
      const inserted = await tx
        .insert(r)
        .values({ bootcampId: input.bootcampId, stage: input.stage, attendeeEmail: email, ...values })
        .onConflictDoNothing()
        .returning({ updatedAt: r.updatedAt });
      // Someone else saved the first between our read and our write.
      if (inserted.length === 0) return { ok: false as const, error: "conflict" as const };
    }
    return {
      ok: true as const,
      review: {
        email,
        bootcampId: input.bootcampId,
        stage: input.stage,
        examAverage: examAverage(input.entranceExam, input.exitExam),
        updatedAt: now,
      },
    };
  });
}
