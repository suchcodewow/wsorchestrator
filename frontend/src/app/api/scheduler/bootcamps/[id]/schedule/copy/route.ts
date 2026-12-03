/**
 * The earlier schedules of its kind this one can start from, and copying one in.
 * On a bootcamp; the handling is shared with every kind of schedule, in `schedule-routes.ts`.
 */

import { audited } from "@/lib/audit";
import { getCopySources, postCopy } from "@/lib/scheduler/schedule-routes";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Params) {
  return getCopySources(req, ctx, "bootcamp");
}

export const POST = audited(async function POST(req: Request, ctx: Params) {
  return postCopy(req, ctx, "bootcamp");
});
