/** The Responses tab, Survey: every daily survey the event has sent, and its superlatives, for anyone who can view the event. */

import { eventPageGate } from "@/lib/events/page-gate";
import { listEventSurveyResults } from "@/lib/surveys/event-surveys";
import { EventSurveysView } from "./event-surveys-view";

export const dynamic = "force-dynamic";

export default async function EventSurveysPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await eventPageGate(id);
  const { surveys, superlatives } = await listEventSurveyResults(id);
  return <EventSurveysView eventId={id} surveys={surveys} superlatives={superlatives} />;
}
