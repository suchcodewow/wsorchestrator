/**
 * How many checklist items each half of each track-day has, how many are done, and those the schedule marks at their time.
 * On a bootcamp; the handling is shared with every kind of schedule, in `schedule-routes.ts`.
 */

import { getChecklist } from "@/lib/scheduler/schedule-routes";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Params) {
  return getChecklist(req, ctx, "bootcamp");
}
