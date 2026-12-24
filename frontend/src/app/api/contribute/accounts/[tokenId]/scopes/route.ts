/** What one of the caller's saved Harness tokens can capture: the account's own level, and its orgs. */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { CONTRIBUTE_STATUS, accountScopes } from "@/lib/contribute/captures";
import { canUseWorkshops } from "@/lib/roles";

export async function GET(req: Request, { params }: { params: Promise<{ tokenId: string }> }) {
  const { error, user } = await requireCaller(req, canUseWorkshops);
  if (error) return error;
  const result = await accountScopes(user.id, (await params).tokenId);
  if (!result.ok) return NextResponse.json({ error: result.error, detail: result.detail }, { status: CONTRIBUTE_STATUS[result.error] });
  return NextResponse.json({ account: result.account, orgs: result.orgs });
}
