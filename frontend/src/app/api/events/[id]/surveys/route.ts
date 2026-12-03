/**
 * The daily surveys: which track-days have been sent one, and sending or taking back a track-day's.
 * On an event; the handling is shared with every kind of schedule, in `schedule-routes.ts`.
 */

import { audited } from "@/lib/audit";
import { deleteSurveys, getSurveys, postSurveys } from "@/lib/scheduler/schedule-routes";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Params) {
  return getSurveys(req, ctx, "event");
}

export const POST = audited(async function POST(req: Request, ctx: Params) {
  return postSurveys(req, ctx, "event");
});

export const DELETE = audited(async function DELETE(req: Request, ctx: Params) {
  return deleteSurveys(req, ctx, "event");
});
