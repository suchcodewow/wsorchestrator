/** Event Settings → Rules: the rule groups, a page at a time, and adding one. */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { audited } from "@/lib/audit";
import { ruleGroupInputSchema } from "@/lib/events/fields";
import { RULE_GROUP_STATUS_FOR, createRuleGroup, listRuleGroups } from "@/lib/events/rule-groups";
import { EVENT_RULE_GROUP_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { canManageEventSettings, canUseEvents } from "@/lib/roles";

export async function GET(req: Request) {
  const { error } = await requireCaller(req, canUseEvents);
  if (error) return error;

  const { rows, page, hasMore } = await listRuleGroups(parseListQuery(new URL(req.url).searchParams, EVENT_RULE_GROUP_LIST));
  return NextResponse.json({ ruleGroups: rows, page, hasMore });
}

export const POST = audited(async function POST(req: Request) {
  const { error, user } = await requireCaller(req, canManageEventSettings);
  if (error) return error;

  const parsed = ruleGroupInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const created = await createRuleGroup(user.id, parsed.data);
  if (!created.ok) return NextResponse.json({ error: created.error }, { status: RULE_GROUP_STATUS_FOR[created.error] });
  return NextResponse.json({ id: created.id }, { status: 201 });
});
