/** One Bootcamp's superlatives results: who the class voted for on each superlative. */

import { notFound, redirect } from "next/navigation";
import { getSuperlativeResult } from "@/lib/surveys/superlatives";
import { SuperlativeResultView } from "./superlative-result-view";

export const dynamic = "force-dynamic";

export default async function SuperlativeResultPage({ params }: { params: Promise<{ id: string }> }) {
  const survey = await getSuperlativeResult((await params).id);
  if (!survey) notFound();
  // An event's superlatives are read on the event, by whoever can view it.
  if (survey.eventId) redirect(`/events/${survey.eventId}/surveys/superlatives/${survey.id}`);
  return <SuperlativeResultView survey={survey} />;
}
