/** One source's changes on one of the caller's captures, or every source's when none is named. */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { isCaptureSource, listChanges } from "@/lib/contribute/captures";
import { CAPTURE_CHANGE_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { canUseWorkshops } from "@/lib/roles";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { error, user } = await requireCaller(req, canUseWorkshops);
  if (error) return error;

  const search = new URL(req.url).searchParams;
  const source = search.get("source");
  if (source !== null && !isCaptureSource(source)) return NextResponse.json({ error: "invalid_source" }, { status: 400 });

  const result = await listChanges(user.id, (await params).id, source, parseListQuery(search, CAPTURE_CHANGE_LIST));
  if (!result) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ changes: result.rows, page: result.page, hasMore: result.hasMore });
}
