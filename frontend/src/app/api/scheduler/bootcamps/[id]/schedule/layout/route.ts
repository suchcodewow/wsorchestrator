/**
 * Where every session of some days sits, saved in one go.
 * On a bootcamp; the handling is shared with every kind of schedule, in `schedule-routes.ts`.
 */

import { audited } from "@/lib/audit";
import { putLayout } from "@/lib/scheduler/schedule-routes";

type Params = { params: Promise<{ id: string }> };

export const PUT = audited(async function PUT(req: Request, ctx: Params) {
  return putLayout(req, ctx, "bootcamp");
});
