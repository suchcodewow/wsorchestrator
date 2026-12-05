/**
 * The Summary tab: who is in scope for the event and how many are coming, how many on each track, when the roster
 * last followed its rules, and the rooms the hotel needs each night. The data is the roster's
 * (`GET /api/events/{id}/roster`).
 */

import { notFound } from "next/navigation";
import { getEvent } from "@/lib/events/events";
import { eventPageGate } from "@/lib/events/page-gate";
import { hotelNights, rosterCounts } from "@/lib/events/roster";
import { SummaryView } from "./summary-view";

export default async function EventSummaryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await eventPageGate(id);
  const [event, counts, nights] = await Promise.all([getEvent(id), rosterCounts(id), hotelNights(id)]);
  if (!event) notFound();

  return (
    <SummaryView
      event={{
        startDate: event.startDate,
        rosterRefreshedAt: event.rosterRefreshedAt?.toISOString() ?? null,
        tracks: event.tracks.map((t) => ({ id: t.id, name: t.name })),
      }}
      counts={counts}
      nights={nights}
    />
  );
}
