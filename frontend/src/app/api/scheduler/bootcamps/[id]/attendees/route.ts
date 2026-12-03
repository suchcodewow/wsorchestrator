/**
 * Who a session on one track is taught to, as its breakout groups are made from.
 * On a bootcamp; the handling is shared with every kind of schedule, in `schedule-routes.ts`.
 */

import { getAttendees } from "@/lib/scheduler/schedule-routes";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Params) {
  return getAttendees(req, ctx, "bootcamp");
}
