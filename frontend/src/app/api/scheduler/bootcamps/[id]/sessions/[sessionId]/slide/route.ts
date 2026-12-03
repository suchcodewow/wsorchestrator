/**
 * Makes a breakout's slide, its instructors with their rooms and groups, in Google Slides.
 * On a bootcamp; the handling is shared with every kind of schedule, in `schedule-routes.ts`.
 */

import { audited } from "@/lib/audit";
import { postSlide } from "@/lib/scheduler/schedule-routes";

export const maxDuration = 120;

type Params = { params: Promise<{ id: string; sessionId: string }> };

export const POST = audited(async function POST(req: Request, ctx: Params) {
  return postSlide(req, ctx, "bootcamp");
});
