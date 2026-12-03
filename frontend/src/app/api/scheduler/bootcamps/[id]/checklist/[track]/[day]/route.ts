/**
 * One track-day's checklist, whole, both halves, and adding to either.
 * On a bootcamp; the handling is shared with every kind of schedule, in `schedule-routes.ts`.
 */

import { audited } from "@/lib/audit";
import { getChecklistDay, postChecklistDay } from "@/lib/scheduler/schedule-routes";

type Params = { params: Promise<{ id: string; track: string; day: string }> };

export async function GET(req: Request, ctx: Params) {
  return getChecklistDay(req, ctx, "bootcamp");
}

export const POST = audited(async function POST(req: Request, ctx: Params) {
  return postChecklistDay(req, ctx, "bootcamp");
});
