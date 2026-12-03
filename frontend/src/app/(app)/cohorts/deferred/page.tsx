/** The Deferred tab: the bootcamp and intermediate candidates deferred to a later bootcamp, narrowed by stage, a page at a time. */

import { notFound } from "next/navigation";
import { auth } from "@/auth";
import { currentCohortSummary, isCandidateStage, listCurrentCohort } from "@/lib/evals/current-cohort";
import { CURRENT_COHORT_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { canManageTrainingSettings, canUseTraining } from "@/lib/roles";
import { activeBootcamp } from "@/lib/scheduler/bootcamps";
import { intakeQuestionsByForm, latestIntakesOf } from "@/lib/logistics/intake";
import { CurrentCohortView } from "../current/current-view";

export default async function DeferredCohortPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const query = parseListQuery(params, CURRENT_COHORT_LIST);
  // A hand-typed stage that isn't one shows both, as a bad sort does.
  const filter = { stage: isCandidateStage(params.stage) ? params.stage : null, track: "deferred" as const };
  const session = await auth();
  // The layout lets the active bootcamp's Additional Staff in for Current; this tab is Training's alone.
  if (!session?.user || !canUseTraining(session.user.access)) notFound();
  const [page, summary, active, intakeQuestions] = await Promise.all([
    listCurrentCohort(filter, query),
    currentCohortSummary(),
    activeBootcamp(),
    intakeQuestionsByForm(),
  ]);
  const intakes = await latestIntakesOf(page.rows.map((m) => m.email));
  return (
    <CurrentCohortView
      tab="deferred"
      query={query}
      filter={filter}
      page={page}
      counts={summary.counts}
      unanswered={summary.unanswered}
      deferral={summary.deferral}
      activeBootcamp={active}
      canSetTrack={session?.user ? canManageTrainingSettings(session.user.access) : false}
      intakes={intakes}
      intakeQuestions={intakeQuestions}
    />
  );
}
