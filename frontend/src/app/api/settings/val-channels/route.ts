/**
 * The Slack channels Val answers in (Admin Settings → Allow Channel
 * Responses), a page at a time, and adding one. Platform administrators only.
 */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { audited, noteAudit } from "@/lib/audit";
import { VAL_CHANNEL_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { canManageSignInDomains } from "@/lib/roles";
import { valChannelInputSchema } from "@/lib/val/channel-values";
import { addValChannel, listValChannels, VAL_CHANNEL_STATUS_FOR } from "@/lib/val/channels";

export async function GET(req: Request) {
  const { error } = await requireCaller(req, canManageSignInDomains);
  if (error) return error;
  const { rows, page, hasMore } = await listValChannels(parseListQuery(new URL(req.url).searchParams, VAL_CHANNEL_LIST));
  return NextResponse.json({ channels: rows, page, hasMore });
}

export const POST = audited(async function POST(req: Request) {
  const { error, user } = await requireCaller(req, canManageSignInDomains);
  if (error) return error;
  const parsed = valChannelInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const result = await addValChannel({ id: user.id, email: user.email }, parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: VAL_CHANNEL_STATUS_FOR[result.error] });
  noteAudit({ targetLabel: `#${result.name}` });
  return NextResponse.json({ ok: true });
});
