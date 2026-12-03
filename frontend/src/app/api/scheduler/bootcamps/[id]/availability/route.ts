/**
 * Who and which rooms are busy during a stretch of one track-day, on every track and every other schedule, and with what.
 * On a bootcamp; the handling is shared with every kind of schedule, in `schedule-routes.ts`.
 */

import { getAvailability } from "@/lib/scheduler/schedule-routes";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Params) {
  return getAvailability(req, ctx, "bootcamp");
}
