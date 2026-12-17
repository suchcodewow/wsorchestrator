/**
 * An event's Team Details for the caller, as a people leader invited to it: their own tracks and one level of
 * their org chart at a time, with where the roster puts each person on those tracks. Read-only. Anyone not
 * invited, or with nobody reporting to them, is told there is no such event.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api-auth";
import { teamOrg, teamSummary } from "@/lib/events/team-details";
import { type IdParams } from "@/lib/events/route-gate";
import { MAX_PAGE } from "@/lib/paging";

const idSchema = z.string().uuid();

const querySchema = z.object({
  under: z.string().trim().toLowerCase().email().max(320).optional(),
  page: z.coerce.number().int().min(1).max(MAX_PAGE).default(1),
});

export async function GET(req: Request, { params }: IdParams) {
  const { error, user } = await requireUser(req);
  if (error) return error;
  const id = idSchema.safeParse((await params).id);
  const url = new URL(req.url);
  const query = querySchema.safeParse({
    under: url.searchParams.get("under") ?? undefined,
    page: url.searchParams.get("page") ?? undefined,
  });
  if (!query.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const summary = id.success && user.email ? await teamSummary(id.data, user.email) : null;
  if (!summary) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const org = await teamOrg(summary, query.data.under ?? summary.leader.email, query.data.page);
  if (!org) return NextResponse.json({ error: "not_in_org" }, { status: 404 });
  return NextResponse.json({ ...summary, people: org.rows, page: org.page, hasMore: org.hasMore });
}
