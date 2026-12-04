/** The RSVP tab: the form those on the roster answer, from a template or written here, and whether it is open. */

import { notFound } from "next/navigation";
import { getEvent } from "@/lib/events/events";
import { atLeast } from "@/lib/events/levels";
import { eventPageGate } from "@/lib/events/page-gate";
import { templatePicks } from "@/lib/events/templates";
import { RsvpEditor } from "./rsvp-editor";

export default async function EventRsvpPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { level } = await eventPageGate(id);
  const canEdit = atLeast(level, "edit");
  const [event, templates] = await Promise.all([getEvent(id), canEdit ? templatePicks() : []]);
  if (!event) notFound();
  return (
    <RsvpEditor
      eventId={id}
      initial={{ introduction: event.rsvpIntroduction, questions: event.rsvpQuestions, open: event.rsvpOpen }}
      templates={templates}
      canEdit={canEdit}
    />
  );
}
