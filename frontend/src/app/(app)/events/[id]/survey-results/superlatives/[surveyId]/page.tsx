/** An event's superlatives results: who the roster voted for on each superlative. */

import { notFound } from "next/navigation";
import { eventPageGate } from "@/lib/events/page-gate";
import { getSuperlativeResult } from "@/lib/surveys/superlatives";
import { SuperlativeResultView } from "../../../../../scheduler/active/survey-results/superlatives/[id]/superlative-result-view";

export const dynamic = "force-dynamic";

export default async function EventSuperlativeResultPage({ params }: { params: Promise<{ id: string; surveyId: string }> }) {
  const { id, surveyId } = await params;
  await eventPageGate(id);
  const survey = await getSuperlativeResult(surveyId);
  if (!survey || survey.eventId !== id) notFound();
  return <SuperlativeResultView survey={survey} back={{ href: `/events/${id}/survey-results`, label: "Survey Results" }} />;
}
