/** One of an event's daily surveys: how each session was rated, and every response. */

import { notFound } from "next/navigation";
import { atLeast } from "@/lib/events/levels";
import { eventPageGate } from "@/lib/events/page-gate";
import { SURVEY_RESPONSE_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { getSurveyResult, listSurveyResponses } from "@/lib/surveys/surveys";
import { SurveyResultView } from "../../../../scheduler/active/survey-results/[id]/survey-result-view";

export const dynamic = "force-dynamic";

export default async function EventSurveyResultPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; surveyId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id, surveyId } = await params;
  const { level } = await eventPageGate(id);
  const survey = await getSurveyResult(surveyId);
  if (!survey || survey.eventId !== id) notFound();
  const query = parseListQuery(await searchParams, SURVEY_RESPONSE_LIST);
  return (
    <SurveyResultView
      survey={survey}
      query={query}
      page={await listSurveyResponses(survey.id, query)}
      canSummarize={atLeast(level, "edit")}
      back={{ href: `/events/${id}/survey-results`, label: "Survey Results" }}
    />
  );
}
