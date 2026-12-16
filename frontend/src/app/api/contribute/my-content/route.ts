/** The caller's My Content: each capture holding a change they kept. */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { listMyContent } from "@/lib/contribute/captures";
import { MY_CONTENT_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { canUseWorkshops } from "@/lib/roles";

export async function GET(req: Request) {
  const { error, user } = await requireCaller(req, canUseWorkshops);
  if (error) return error;
  const search = new URL(req.url).searchParams;
  const { rows, page, hasMore } = await listMyContent(user.id, parseListQuery(search, MY_CONTENT_LIST), {
    enabledOnly: search.get("enabled") === "1",
  });
  return NextResponse.json({ cards: rows, page, hasMore });
}
