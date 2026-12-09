/**
 * The people exempted from Bootcamp by hand, a page at a time. DELETE takes one
 * back to the rules, as Remove exemption on Logistics → Exempt does.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCaller } from "@/lib/api-auth";
import { audited } from "@/lib/audit";
import { countExempt, listExempt } from "@/lib/evals/exempt";
import { removeExemption } from "@/lib/evals/tracks";
import { EXEMPT_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { canManageTrainingSettings, canUseTraining } from "@/lib/roles";

const removeSchema = z.object({ email: z.string().min(1).max(320) });

export async function GET(req: Request) {
  const { error } = await requireCaller(req, canUseTraining);
  if (error) return error;

  const query = parseListQuery(new URL(req.url).searchParams, EXEMPT_LIST);
  const [{ rows, page, hasMore }, total] = await Promise.all([listExempt(query), countExempt()]);
  return NextResponse.json({ people: rows, page, hasMore, total });
}

export const DELETE = audited(async function DELETE(req: Request) {
  const { error } = await requireCaller(req, canManageTrainingSettings);
  if (error) return error;

  const parsed = removeSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const removed = await removeExemption(parsed.data.email);
  if (!removed.ok) return NextResponse.json({ error: "not_exempt" }, { status: 404 });
  return NextResponse.json({ email: parsed.data.email.trim().toLowerCase(), track: removed.track ?? "undecided" });
});
