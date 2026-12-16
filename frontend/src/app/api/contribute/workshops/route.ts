/** The caller's live workshops that Contribute can capture. */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { capturableWorkshops } from "@/lib/contribute/captures";
import { canUseWorkshops } from "@/lib/roles";

export async function GET(req: Request) {
  const { error, user } = await requireCaller(req, canUseWorkshops);
  if (error) return error;
  return NextResponse.json({ workshops: await capturableWorkshops(user.id) });
}
