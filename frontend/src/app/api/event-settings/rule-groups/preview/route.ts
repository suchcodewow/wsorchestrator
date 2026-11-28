/** Who a group of rules would match now, before it is saved. Stores nothing. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { RULE_MATCHES, EVENT_LIMITS } from "@/db/schema";
import { requireCaller } from "@/lib/api-auth";
import { ruleSchema } from "@/lib/events/fields";
import { previewRuleGroup } from "@/lib/events/rules";
import { MAX_PAGE, MAX_QUERY_LENGTH } from "@/lib/paging";
import { canManageEventSettings } from "@/lib/roles";

const bodySchema = z
  .object({
    match: z.enum(RULE_MATCHES).default("all"),
    rules: z.array(ruleSchema).max(EVENT_LIMITS.rules),
    q: z.string().trim().max(MAX_QUERY_LENGTH).default(""),
    page: z.number().int().min(1).max(MAX_PAGE).default(1),
  })
  .strict();

export async function POST(req: Request) {
  const { error } = await requireCaller(req, canManageEventSettings);
  if (error) return error;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const { total, people } = await previewRuleGroup(parsed.data, parsed.data.q, parsed.data.page);
  return NextResponse.json({ total, people: people.rows, page: people.page, hasMore: people.hasMore });
}
