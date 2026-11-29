/** The feature flag groups the caller can tick when booking a workshop. */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { flagGroupChoices } from "@/lib/feature-flag-groups";
import { canCreateWorkshops } from "@/lib/roles";

export async function GET(req: Request) {
  const { error, user } = await requireCaller(req, canCreateWorkshops);
  if (error) return error;
  return NextResponse.json({ groups: await flagGroupChoices(user.id) });
}
