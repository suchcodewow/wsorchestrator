/**
 * The Cohort tab: the bootcamp and intermediate candidates in one table, narrowed by stage and track, a page at a time.
 * The deferred are left out unless Show Deferred is on, which only Training sees.
 */

import { currentCohortSummary, isCandidateStage, isCurrentTrack, listCurrentCohort } from "@/lib/evals/current-cohort";
import { meetingStatusesFor } from "@/lib/evals/google-meetings";
import { CURRENT_COHORT_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { getTestGroup } from "@/lib/cohorts/test-group";
import {
  canManageBootcampRecords,
  canManageTestGroup,
  canManageTrainingSettings,
  canScoreAssessments,
  canSeeEvals,
  canUseTraining,
} from "@/lib/roles";
import { activeBootcamp } from "@/lib/scheduler/bootcamps";
import { intakeQuestionsByForm, latestIntakesOf } from "@/lib/logistics/intake";
import { CurrentCohortView, type MemberMeetings } from "./current-view";
import { TestGroupPanel } from "./test-group-panel";
import { activeTabGate } from "../gate";

export default async function CurrentCohortPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const query = parseListQuery(params, CURRENT_COHORT_LIST);
  // A hand-typed filter that isn't one shows everyone, as a bad sort does.
  const user = await activeTabGate("/scheduler/active/cohort");
  const session = { user };
  const canSeeDeferred = canUseTraining(user.access);
  const filter = {
    stage: isCandidateStage(params.stage) ? params.stage : null,
    track: isCurrentTrack(params.track) ? params.track : null,
    unanswered: params.rsvp === "none",
    deferred: canSeeDeferred && params.deferred === "show",
  };
  const [page, summary, active, testGroup, intakeQuestions] = await Promise.all([
    listCurrentCohort(filter, query),
    currentCohortSummary(),
    activeBootcamp(),
    getTestGroup(),
    intakeQuestionsByForm(),
  ]);
  const statuses = await meetingStatusesFor(page.rows);
  const meetings: MemberMeetings = Object.fromEntries(
    [...statuses].map(([email, list]) => [
      email,
      list.map((m) => ({
        ...m,
        startsAt: m.startsAt?.toISOString() ?? null,
        endsAt: m.endsAt?.toISOString() ?? null,
        instances: m.instances?.map((x) => ({ ...x, startsAt: x.startsAt.toISOString(), endsAt: x.endsAt.toISOString() })) ?? null,
        leaving: m.leaving && {
          ...m.leaving,
          occurrences: m.leaving.occurrences.map((x) => ({ startsAt: x.startsAt.toISOString(), endsAt: x.endsAt.toISOString() })),
        },
      })),
    ]),
  );
  const intakes = await latestIntakesOf(page.rows.map((m) => m.email));
  return (
    <div className="space-y-4">
      <TestGroupPanel group={testGroup} canManage={session?.user ? canManageTestGroup(session.user.access) : false} />
      <CurrentCohortView
        canSeeDeferred={canSeeDeferred}
        query={query}
        filter={filter}
        page={page}
        counts={summary.counts}
        unanswered={summary.unanswered}
        deferral={summary.deferral}
        activeBootcamp={active}
        canSetTrack={session?.user ? canManageTrainingSettings(session.user.access) : false}
        meetings={meetings}
        canMarkAttendance={session?.user ? canManageTrainingSettings(session.user.access) : false}
        canSeeParticipation={session?.user ? canSeeEvals(session.user.access) : false}
        canMarkParticipation={session?.user ? canScoreAssessments(session.user.access) : false}
        canRegenerateParticipation={session?.user ? canManageBootcampRecords(session.user.access) : false}
        canPrintNameCards={session?.user ? canUseTraining(session.user.access) : false}
        intakes={intakes}
        intakeQuestions={intakeQuestions}
      />
    </div>
  );
}
