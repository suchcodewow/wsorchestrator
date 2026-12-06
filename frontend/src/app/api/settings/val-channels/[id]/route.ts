/** Renames, re-notes or removes a Slack channel Val answers in. Platform administrators only. */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { audited, noteAudit } from "@/lib/audit";
import { canManageSignInDomains } from "@/lib/roles";
import { valChannelInputSchema } from "@/lib/val/channel-values";
import { deleteValChannel, updateValChannel, VAL_CHANNEL_STATUS_FOR } from "@/lib/val/channels";

export const PATCH = audited(async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await requireCaller(req, canManageSignInDomains);
  if (error) return error;
  const parsed = valChannelInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const { id } = await params;
  noteAudit({ target: id });
  const result = await updateValChannel(id, parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: VAL_CHANNEL_STATUS_FOR[result.error] });
  noteAudit({ targetLabel: `#${result.name}` });
  return NextResponse.json({ ok: true });
});

export const DELETE = audited(async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await requireCaller(req, canManageSignInDomains);
  if (error) return error;
  const { id } = await params;
  noteAudit({ target: id });
  const result = await deleteValChannel(id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: VAL_CHANNEL_STATUS_FOR[result.error] });
  noteAudit({ targetLabel: `#${result.name}` });
  return NextResponse.json({ ok: true });
});
