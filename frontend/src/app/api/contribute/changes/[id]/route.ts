/** What the caller chose for one change on their capture. */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { audited, noteAudit } from "@/lib/audit";
import { CONTRIBUTE_STATUS, isChangeChoice, setChoice } from "@/lib/contribute/captures";
import { canUseWorkshops } from "@/lib/roles";

export const PATCH = audited(async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { error, user } = await requireCaller(req, canUseWorkshops);
  if (error) return error;

  const { id } = await params;
  noteAudit({ target: id });

  const body = (await req.json().catch(() => null)) as { choice?: unknown } | null;
  if (!isChangeChoice(body?.choice)) return NextResponse.json({ error: "invalid_body" }, { status: 400 });

  const result = await setChoice(user.id, id, body.choice);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: CONTRIBUTE_STATUS[result.error] });
  noteAudit({ targetLabel: `${result.change.title} (${result.workshopName})` });
  return NextResponse.json({ change: result.change, started: result.started });
});
