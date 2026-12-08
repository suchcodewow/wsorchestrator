/**
 * An event's Leader Choice for the caller, as a leader on one of its tracks: where they stand, one level of their
 * org chart at a time, and saving their choices. Anyone who is not a leader on it is told there is no such event;
 * being one opens nothing else of the event.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api-auth";
import { audited } from "@/lib/audit";
import {
  SAVE_CHOICES_STATUS_FOR,
  actingLeader,
  leaderChoicesSchema,
  leaderOrg,
  leaderSummary,
  saveLeaderChoices,
} from "@/lib/events/leader-choice";
import { type IdParams } from "@/lib/events/route-gate";
import { MAX_PAGE } from "@/lib/paging";

const idSchema = z.string().uuid();

const querySchema = z.object({
  /** A leader to choose for, by someone with Edit on the event. */
  as: z.string().trim().toLowerCase().email().max(320).optional(),
  under: z.string().trim().toLowerCase().email().max(320).optional(),
  unselected: z.enum(["0", "1"]).default("1"),
  page: z.coerce.number().int().min(1).max(MAX_PAGE).default(1),
});

export async function GET(req: Request, { params }: IdParams) {
  const { error, user } = await requireUser(req);
  if (error) return error;
  const id = idSchema.safeParse((await params).id);
  const url = new URL(req.url);
  const query = querySchema.safeParse(Object.fromEntries(url.searchParams));
  if (!query.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const leader = id.success ? await actingLeader(user, id.data, query.data.as) : null;
  const summary = id.success && leader ? await leaderSummary(id.data, leader) : null;
  if (!summary) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const org = await leaderOrg(
    summary.eventId,
    summary.leader.email,
    query.data.under ?? summary.leader.email,
    query.data.unselected === "1",
    query.data.page,
  );
  if (!org.ok) return NextResponse.json({ error: org.error }, { status: 404 });
  return NextResponse.json({ ...summary, people: org.page.rows, page: org.page.page, hasMore: org.page.hasMore });
}

export const PUT = audited(async function PUT(req: Request, { params }: IdParams) {
  const { error, user } = await requireUser(req);
  if (error) return error;
  const id = idSchema.safeParse((await params).id);
  if (!id.success || !user.email) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const as = querySchema.shape.as.safeParse(new URL(req.url).searchParams.get("as") ?? undefined);
  if (!as.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const leader = await actingLeader(user, id.data, as.data);
  if (!leader) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const parsed = leaderChoicesSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result = await saveLeaderChoices(id.data, leader, user.id, parsed.data);
  if (!result.ok) {
    // Someone who is not a leader on it learns nothing of the event.
    const status = result.error === "not_leader" ? 404 : SAVE_CHOICES_STATUS_FOR[result.error];
    return NextResponse.json({ error: result.error === "not_leader" ? "not_found" : result.error, emails: result.emails }, { status });
  }
  return NextResponse.json(result);
});
