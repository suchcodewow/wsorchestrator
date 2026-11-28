/** Event Settings → RSVP Templates, a page at a time, and adding one. */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { audited } from "@/lib/audit";
import { rsvpTemplateInputSchema } from "@/lib/events/questions";
import { TEMPLATE_STATUS_FOR, createTemplate, listTemplates } from "@/lib/events/templates";
import { EVENT_TEMPLATE_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { canManageEventSettings, canUseEvents } from "@/lib/roles";

export async function GET(req: Request) {
  const { error } = await requireCaller(req, canUseEvents);
  if (error) return error;

  const { rows, page, hasMore } = await listTemplates(parseListQuery(new URL(req.url).searchParams, EVENT_TEMPLATE_LIST));
  return NextResponse.json({ templates: rows, page, hasMore });
}

export const POST = audited(async function POST(req: Request) {
  const { error, user } = await requireCaller(req, canManageEventSettings);
  if (error) return error;

  const parsed = rsvpTemplateInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const created = await createTemplate(user.id, parsed.data);
  if (!created.ok) return NextResponse.json({ error: created.error }, { status: TEMPLATE_STATUS_FOR[created.error] });
  return NextResponse.json({ id: created.id }, { status: 201 });
});
