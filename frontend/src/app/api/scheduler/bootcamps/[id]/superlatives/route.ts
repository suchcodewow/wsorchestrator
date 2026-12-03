/**
 * The superlatives survey: whether it is out, and sending it or taking it back.
 * On a bootcamp; the handling is shared with every kind of schedule, in `schedule-routes.ts`.
 */

import { audited } from "@/lib/audit";
import { deleteSuperlatives, getSuperlatives, postSuperlatives } from "@/lib/scheduler/schedule-routes";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Params) {
  return getSuperlatives(req, ctx, "bootcamp");
}

export const POST = audited(async function POST(req: Request, ctx: Params) {
  return postSuperlatives(req, ctx, "bootcamp");
});

export const DELETE = audited(async function DELETE(req: Request, ctx: Params) {
  return deleteSuperlatives(req, ctx, "bootcamp");
});
