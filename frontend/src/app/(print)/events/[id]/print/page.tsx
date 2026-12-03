/** An event's schedule to print: its tracks, each from its own first day, on the shared print view. */

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { eventPageGate } from "@/lib/events/page-gate";
import { loadEventSchedule } from "@/lib/events/schedule";
import { PrintSchedule, printColumns } from "../../../scheduler/[id]/print/print-schedule";

export const metadata: Metadata = { title: "Print schedule" };

const querySchema = z.object({
  day: z.coerce.number().int().min(1).max(90).optional(),
  track: z.string().uuid().optional(),
});

export default async function PrintEventSchedulePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  await eventPageGate(id);
  const query = querySchema.safeParse(await searchParams);
  if (!query.success) notFound();
  const schedule = await loadEventSchedule(id);
  if (!schedule) notFound();

  const source = {
    title: schedule.event.name,
    startDate: schedule.event.startDate,
    tracks: schedule.event.tracks.map((t) => {
      const n = schedule.attendees[t.id] ?? 0;
      return { key: t.id, label: t.name, days: t.days, firstDay: t.startDay, who: `${n} ${n === 1 ? "attendee" : "attendees"}` };
    }),
    days: schedule.days,
    rooms: schedule.rooms,
  };
  const printed = printColumns(source, query.data);
  if (!printed) notFound();
  return <PrintSchedule source={source} {...printed} />;
}
