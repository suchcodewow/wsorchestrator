/** One person's history on an event's roster, newest first, a page at a time. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { listRosterHistory } from "@/lib/events/roster-history";
import { requireEventLevel } from "@/lib/events/route-gate";

type Params = { params: Promise<{ id: string; rosterId: string }> };

const idSchema = z.string().uuid();

export async function GET(req: Request, { params }: Params) {
  const { id, rosterId } = await params;
  const gate = await requireEventLevel(req, id, "view");
  if (gate.error) return gate.error;

  const page = Math.max(1, Number.parseInt(new URL(req.url).searchParams.get("page") ?? "1", 10) || 1);
  const history = idSchema.safeParse(rosterId).success ? await listRosterHistory(gate.eventId, rosterId, page) : null;
  if (!history) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ changes: history.rows, page: history.page, hasMore: history.hasMore });
}
