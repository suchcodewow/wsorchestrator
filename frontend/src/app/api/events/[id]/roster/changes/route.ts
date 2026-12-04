/** Who a refresh would add to the roster and who it would drop, by its tracks' rule groups, without changing it. */

import { NextResponse } from "next/server";
import { previewRosterChanges } from "@/lib/events/roster";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";

export async function GET(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "view");
  if (gate.error) return gate.error;

  const changes = await previewRosterChanges(gate.eventId);
  if (!changes) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json(changes);
}
