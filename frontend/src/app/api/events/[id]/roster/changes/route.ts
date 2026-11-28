/** Who a refresh would add to the roster and who it would drop, without changing it. */

import { NextResponse } from "next/server";
import { previewRosterChanges } from "@/lib/events/roster";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";

export async function GET(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "view");
  if (gate.error) return gate.error;

  const asked = new URL(req.url).searchParams.get("ruleGroupId");
  const group = asked === null ? undefined : /^[0-9a-f-]{36}$/i.test(asked) ? asked : null;
  const changes = await previewRosterChanges(gate.eventId, group);
  if (!changes) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json(changes);
}
