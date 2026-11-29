/** Replaces or removes one feature flag group. */

import { NextResponse } from "next/server";
import { requireAdministrator } from "@/lib/api-auth";
import { audited, noteAudit } from "@/lib/audit";
import { deleteFlagGroup, FLAG_GROUP_STATUS, readFlagGroupBody, updateFlagGroup } from "@/lib/feature-flag-groups";

export const PATCH = audited(async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { error, user } = await requireAdministrator(req);
  if (error) return error;

  const { id } = await params;
  noteAudit({ target: id });

  const parsed = readFlagGroupBody(await req.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: FLAG_GROUP_STATUS[parsed.error] });

  const result = await updateFlagGroup(null, id, parsed.input, user.id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: FLAG_GROUP_STATUS[result.error] });
  noteAudit({ targetLabel: result.group.name });
  return NextResponse.json({ group: result.group });
});

export const DELETE = audited(async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await requireAdministrator(req);
  if (error) return error;

  const { id } = await params;
  noteAudit({ target: id });

  const name = await deleteFlagGroup(null, id);
  if (name === null) return NextResponse.json({ error: "not_found" }, { status: 404 });
  noteAudit({ targetLabel: name });
  return NextResponse.json({ id, status: "removed" });
});
