/**
 * Its author removes a comment.
 * On a bootcamp; the handling is shared with every kind of schedule, in `schedule-routes.ts`.
 */

import { audited } from "@/lib/audit";
import { deleteSessionComment } from "@/lib/scheduler/schedule-routes";

type Params = { params: Promise<{ id: string; sessionId: string; commentId: string }> };

export const DELETE = audited(async function DELETE(req: Request, ctx: Params) {
  return deleteSessionComment(req, ctx, "bootcamp");
});
