/** Who and which rooms are busy during a stretch of one track-day of an event, across every track running then, and with what. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { SCHEDULE_LIMITS } from "@/db/schema";
import { EVENT_SLOT_LIMITS, eventAvailability } from "@/lib/events/schedule";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";

const slotSchema = z.object({
  track: z.string().uuid(),
  day: z.coerce.number().int().min(1).max(EVENT_SLOT_LIMITS.days),
  /** Minutes after midnight. */
  start: z.coerce
    .number()
    .int()
    .min(0)
    .max(24 * 60),
  minutes: z.coerce.number().int().min(SCHEDULE_LIMITS.slot).max(EVENT_SLOT_LIMITS.minutes),
  /** A session to leave out: the one being edited. */
  exclude: z.string().uuid().optional(),
});

export async function GET(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "view");
  if (gate.error) return gate.error;

  const slot = slotSchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!slot.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const { track, day, start, minutes, exclude } = slot.data;
  const busy = await eventAvailability(gate.eventId, { track, day, start, minutes, excludeId: exclude });
  if (!busy) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ day, start, end: start + minutes, ...busy });
}
