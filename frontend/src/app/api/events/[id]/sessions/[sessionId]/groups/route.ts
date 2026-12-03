/**
 * A breakout's groups: which of its instructors each attendee goes with, read or replaced whole.
 * On an event; the handling is shared with every kind of schedule, in `schedule-routes.ts`.
 */

import { audited } from "@/lib/audit";
import { getGroups, putGroups } from "@/lib/scheduler/schedule-routes";

type Params = { params: Promise<{ id: string; sessionId: string }> };

export async function GET(req: Request, ctx: Params) {
  return getGroups(req, ctx, "event");
}

export const PUT = audited(async function PUT(req: Request, ctx: Params) {
  return putGroups(req, ctx, "event");
});
