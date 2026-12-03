/**
 * The whole schedule, as its page draws it.
 * On a bootcamp; the handling is shared with every kind of schedule, in `schedule-routes.ts`.
 */

import { getSchedule } from "@/lib/scheduler/schedule-routes";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Params) {
  return getSchedule(req, ctx, "bootcamp");
}
