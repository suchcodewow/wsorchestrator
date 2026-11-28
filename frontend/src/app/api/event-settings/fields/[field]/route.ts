/** The values one text field holds across the employee list, most common first, for the rule editor to suggest. */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { fieldOf } from "@/lib/events/fields";
import { fieldValues } from "@/lib/events/rules";
import { MAX_QUERY_LENGTH } from "@/lib/paging";
import { canManageEventSettings } from "@/lib/roles";

export async function GET(req: Request, { params }: { params: Promise<{ field: string }> }) {
  const { error } = await requireCaller(req, canManageEventSettings);
  if (error) return error;

  const { field } = await params;
  if (fieldOf(field)?.kind !== "text") return NextResponse.json({ error: "not_found" }, { status: 404 });
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, MAX_QUERY_LENGTH);
  return NextResponse.json({ values: await fieldValues(field, q) });
}
