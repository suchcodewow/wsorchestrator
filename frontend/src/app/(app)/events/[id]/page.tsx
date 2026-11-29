/** Sends /events/{id} to its first tab. */

import { redirect } from "next/navigation";
import { eventPageGate } from "@/lib/events/page-gate";
import { eventTabs } from "./tabs";

export default async function EventPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await eventPageGate(id);
  redirect(eventTabs(id)[0]!.href);
}
