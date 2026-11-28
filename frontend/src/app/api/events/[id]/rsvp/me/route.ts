/** The caller's own RSVP to an event they are on the roster of: reading and saving it. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api-auth";
import { audited } from "@/lib/audit";
import { myRsvp, rsvpSubmissionSchema, saveRsvp } from "@/lib/events/rsvp";
import { type IdParams } from "@/lib/events/route-gate";

const idSchema = z.string().uuid();

export async function GET(req: Request, { params }: IdParams) {
  const { error, user } = await requireUser(req);
  if (error) return error;

  const id = idSchema.safeParse((await params).id);
  const mine = id.success && user.email ? await myRsvp(id.data, user.email) : null;
  if (!mine) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json(mine);
}

export const PUT = audited(async function PUT(req: Request, { params }: IdParams) {
  const { error, user } = await requireUser(req);
  if (error) return error;

  const id = idSchema.safeParse((await params).id);
  if (!id.success || !user.email) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const parsed = rsvpSubmissionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result = await saveRsvp(id.data, user.email, parsed.data);
  if (!result.ok) {
    const status = result.error.problem === "not_on_roster" ? 404 : result.error.problem === "closed" ? 409 : 400;
    return NextResponse.json({ error: result.error.problem, ...result.error }, { status });
  }
  return NextResponse.json({ ok: true });
});
