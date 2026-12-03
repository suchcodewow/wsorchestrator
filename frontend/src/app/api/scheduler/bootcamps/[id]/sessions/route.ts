/**
 * Adds a session to one day of one track.
 * On a bootcamp; the handling is shared with every kind of schedule, in `schedule-routes.ts`.
 */

import { audited } from "@/lib/audit";
import { postSession } from "@/lib/scheduler/schedule-routes";

type Params = { params: Promise<{ id: string }> };

export const POST = audited(async function POST(req: Request, ctx: Params) {
  return postSession(req, ctx, "bootcamp");
});
