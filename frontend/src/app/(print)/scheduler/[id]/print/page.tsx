/**
 * A bootcamp's schedule to print: its tracks, each from its class's first
 * day, on the shared print view (`print-schedule.tsx`).
 */

import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { auth, signInPath } from "@/auth";
import { SCHEDULE_TRACKS } from "@/db/schema";
import { canSeeScheduler } from "@/lib/roles";
import { mayReadBootcamp } from "@/lib/scheduler/staff-access";
import { loadSchedule } from "@/lib/scheduler/schedule";
import { TRACK_LABELS, attendeeCount, trackDays, trackFirstDay } from "@/lib/scheduler/timeline";
import { PrintSchedule, printColumns } from "./print-schedule";

export const metadata: Metadata = { title: "Print schedule" };

const idSchema = z.string().uuid();
const querySchema = z.object({
  day: z.coerce.number().int().min(1).max(90).optional(),
  track: z.enum(SCHEDULE_TRACKS).optional(),
});

const MONTH_YEAR = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

export default async function PrintSchedulePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  if (!canSeeScheduler(session.user.access)) notFound();

  const id = idSchema.safeParse((await params).id);
  const query = querySchema.safeParse(await searchParams);
  if (!id.success || !query.success) notFound();
  if (!(await mayReadBootcamp({ access: session.user.access, email: session.user.email ?? null }, id.data))) notFound();
  const schedule = await loadSchedule(id.data);
  if (!schedule) notFound();
  const { bootcamp } = schedule;

  const source = {
    title: `${MONTH_YEAR.format(new Date(`${bootcamp.startDate}T00:00:00Z`))} Bootcamp`,
    startDate: bootcamp.startDate,
    tracks: SCHEDULE_TRACKS.filter((t) => (trackDays(t, bootcamp) ?? 0) > 0).map((t) => {
      const who = attendeeCount(schedule.classes, t);
      return {
        key: t,
        label: TRACK_LABELS[t],
        days: trackDays(t, bootcamp) ?? 0,
        firstDay: trackFirstDay(t, bootcamp),
        who: `${who.count} ${who.noun}`,
      };
    }),
    days: schedule.days,
    rooms: schedule.rooms,
  };
  const printed = printColumns(source, query.data);
  if (!printed) notFound();
  return <PrintSchedule source={source} {...printed} />;
}
