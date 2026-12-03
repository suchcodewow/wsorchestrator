/**
 * One session: reading it with what it clashes with, changing it, or removing it.
 * On a bootcamp; the handling is shared with every kind of schedule, in `schedule-routes.ts`.
 */

import { audited } from "@/lib/audit";
import { deleteSession, getSession, patchSession } from "@/lib/scheduler/schedule-routes";

type Params = { params: Promise<{ id: string; sessionId: string }> };

export async function GET(req: Request, ctx: Params) {
  return getSession(req, ctx, "bootcamp");
}

export const PATCH = audited(async function PATCH(req: Request, ctx: Params) {
  return patchSession(req, ctx, "bootcamp");
});

export const DELETE = audited(async function DELETE(req: Request, ctx: Params) {
  return deleteSession(req, ctx, "bootcamp");
});
