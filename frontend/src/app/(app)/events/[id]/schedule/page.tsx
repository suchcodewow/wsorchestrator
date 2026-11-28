/** The Schedule tab: each track's days drawn to scale. */

import { notFound } from "next/navigation";
import { atLeast } from "@/lib/events/levels";
import { eventPageGate } from "@/lib/events/page-gate";
import { loadEventSchedule } from "@/lib/events/schedule";
import { EventScheduleView } from "./schedule-view";

export default async function EventSchedulePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { level } = await eventPageGate(id);
  const schedule = await loadEventSchedule(id);
  if (!schedule) notFound();
  return <EventScheduleView eventId={id} initial={schedule} canEdit={atLeast(level, "edit")} />;
}
