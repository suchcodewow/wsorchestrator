/** The Responses tab, RSVP: what the RSVPs add up to, their dietary needs among them, and everyone's latest, a page at a time. */

import { notFound } from "next/navigation";
import { getEvent } from "@/lib/events/events";
import { atLeast } from "@/lib/events/levels";
import { eventPageGate } from "@/lib/events/page-gate";
import { visibleQuestions, withRsvpDietary } from "@/lib/events/questions";
import { listRsvps, rsvpSummary } from "@/lib/events/rsvp";
import { EVENT_RSVP_LIST } from "@/lib/list-specs";
import { parseListQuery, read } from "@/lib/paging";
import { ResponsesView } from "./responses-view";

export default async function EventResponsesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { level } = await eventPageGate(id);
  const seesSensitive = atLeast(level, "admin");
  const search = await searchParams;
  const query = parseListQuery(search, EVENT_RSVP_LIST);
  const asked = read(search, "attending");
  const attending = asked === "yes" ? true : asked === "no" ? false : null;

  const [event, summary, page] = await Promise.all([
    getEvent(id),
    rsvpSummary(id, seesSensitive),
    listRsvps(id, query, seesSensitive, attending),
  ]);
  if (!event || !summary) notFound();

  return (
    <ResponsesView
      query={query}
      attending={asked === "yes" || asked === "no" ? asked : null}
      summary={summary}
      page={page}
      questions={visibleQuestions(withRsvpDietary(event.rsvpQuestions), seesSensitive)}
      hidesSensitive={!seesSensitive && event.rsvpQuestions.some((q) => q.sensitive)}
      hotel={event.tracks.some((t) => t.hotel)}
    />
  );
}
