/** One rule group: reading, changing or removing it. Changing it refreshes every unlocked roster that follows it. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCaller } from "@/lib/api-auth";
import { audited } from "@/lib/audit";
import { ruleGroupInputSchema } from "@/lib/events/fields";
import { RULE_GROUP_STATUS_FOR, deleteRuleGroup, getRuleGroup, updateRuleGroup } from "@/lib/events/rule-groups";
import { canManageEventSettings, canUseEvents } from "@/lib/roles";

const idSchema = z.string().uuid();

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  const { error } = await requireCaller(req, canUseEvents);
  if (error) return error;

  const id = idSchema.safeParse((await params).id);
  const group = id.success ? await getRuleGroup(id.data) : null;
  if (!group) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json(group);
}

export const PATCH = audited(async function PATCH(req: Request, { params }: Params) {
  const { error } = await requireCaller(req, canManageEventSettings);
  if (error) return error;

  const id = idSchema.safeParse((await params).id);
  if (!id.success) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const parsed = ruleGroupInputSchema.partial().safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result = await updateRuleGroup(id.data, parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: RULE_GROUP_STATUS_FOR[result.error] });
  return NextResponse.json({ refreshed: result.refreshed });
});

export const DELETE = audited(async function DELETE(req: Request, { params }: Params) {
  const { error } = await requireCaller(req, canManageEventSettings);
  if (error) return error;

  const id = idSchema.safeParse((await params).id);
  if (!id.success) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const result = await deleteRuleGroup(id.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 404 });
  return NextResponse.json({ ok: true });
});
