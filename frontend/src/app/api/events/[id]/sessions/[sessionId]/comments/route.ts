/**
 * A session's comments, a page at a time, newest first, and adding one, which can tag the schedule's people with "@".
 * On an event; the handling is shared with every kind of schedule, in `schedule-routes.ts`.
 */

import { audited } from "@/lib/audit";
import { getComments, postComment } from "@/lib/scheduler/schedule-routes";

type Params = { params: Promise<{ id: string; sessionId: string }> };

export async function GET(req: Request, ctx: Params) {
  return getComments(req, ctx, "event");
}

export const POST = audited(async function POST(req: Request, ctx: Params) {
  return postComment(req, ctx, "event");
});
