/** Everyone's latest RSVP, a page at a time; and saving one for someone on the roster. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { audited } from "@/lib/audit";
import { atLeast } from "@/lib/events/levels";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";
import { listRsvps, rsvpSubmissionFields, hasSelection, saveRsvp } from "@/lib/events/rsvp";
import { EVENT_RSVP_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";

export async function GET(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "view");
  if (gate.error) return gate.error;

  const search = new URL(req.url).searchParams;
  const attending = search.get("attending");
  const page = await listRsvps(
    gate.eventId,
    parseListQuery(search, EVENT_RSVP_LIST),
    atLeast(gate.level, "admin"),
    attending === "yes" ? true : attending === "no" ? false : null,
  );
  return NextResponse.json({ responses: page.rows, page: page.page, hasMore: page.hasMore });
}

const putSchema = rsvpSubmissionFields.extend({ email: z.string().trim().email().max(320) }).refine(hasSelection);

export const PUT = audited(async function PUT(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "edit");
  if (gate.error) return gate.error;

  const parsed = putSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const { email, ...answers } = parsed.data;
  const result = await saveRsvp(gate.eventId, email, answers, gate.user.id);
  if (!result.ok) {
    const status = result.error.problem === "not_on_roster" ? 404 : 400;
    return NextResponse.json({ error: result.error.problem, ...result.error }, { status });
  }
  return NextResponse.json({ ok: true });
});
