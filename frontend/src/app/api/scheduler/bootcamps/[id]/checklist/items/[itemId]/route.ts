/**
 * Ticking one checklist item done or back to do, which whoever manages the schedule or the item's owner can, and changing its name, owner or time, moving it, or removing it, which only whoever manages the schedule can.
 * On a bootcamp; the handling is shared with every kind of schedule, in `schedule-routes.ts`.
 */

import { audited } from "@/lib/audit";
import { deleteChecklistItemRoute, patchChecklistItem } from "@/lib/scheduler/schedule-routes";

type Params = { params: Promise<{ id: string; itemId: string }> };

export const PATCH = audited(async function PATCH(req: Request, ctx: Params) {
  return patchChecklistItem(req, ctx, "bootcamp");
});

export const DELETE = audited(async function DELETE(req: Request, ctx: Params) {
  return deleteChecklistItemRoute(req, ctx, "bootcamp");
});
