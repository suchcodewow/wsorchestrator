/** Every change anyone recommended for official content, for Contribute Settings. */

import { NextResponse } from "next/server";
import { requireAdministrator } from "@/lib/api-auth";
import { listRecommendations } from "@/lib/contribute/captures";
import { RECOMMENDATION_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";

export async function GET(req: Request) {
  const { error } = await requireAdministrator(req);
  if (error) return error;
  const { rows, page, hasMore } = await listRecommendations(parseListQuery(new URL(req.url).searchParams, RECOMMENDATION_LIST));
  return NextResponse.json({ recommendations: rows, page, hasMore });
}
