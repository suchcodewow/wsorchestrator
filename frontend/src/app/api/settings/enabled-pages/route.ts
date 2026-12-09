/** Which sidebar pages are shown to everyone, and the switch for each. */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { audited, noteAudit } from "@/lib/audit";
import { hideablePageLabel, listPageToggles, setPageEnabled } from "@/lib/hidden-pages";
import { canManageEnabledPages } from "@/lib/roles";

export async function GET(req: Request) {
  const { error } = await requireCaller(req, canManageEnabledPages);
  if (error) return error;
  return NextResponse.json({ pages: await listPageToggles() });
}

export const PATCH = audited(async function PATCH(req: Request) {
  const { error, user } = await requireCaller(req, canManageEnabledPages);
  if (error) return error;

  const body = (await req.json().catch(() => null)) as { href?: unknown; enabled?: unknown } | null;
  if (typeof body?.href !== "string" || typeof body.enabled !== "boolean") {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  const label = hideablePageLabel(body.href);
  if (!label) return NextResponse.json({ error: "not_found" }, { status: 404 });

  await setPageEnabled(user.id, body.href, body.enabled);
  noteAudit({ target: body.href, targetLabel: label, detail: { enabled: body.enabled } });
  return NextResponse.json({ ok: true });
});
