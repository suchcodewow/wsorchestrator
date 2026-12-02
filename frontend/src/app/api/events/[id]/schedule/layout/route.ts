/** Saves where sessions sit after they are dragged, or made longer or shorter on the board. */

import { NextResponse } from "next/server";
import { audited } from "@/lib/audit";
import { eventLayoutSchema, saveEventLayout } from "@/lib/events/schedule";
import { LAYOUT_STATUS_FOR } from "@/lib/scheduler/schedule";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";

export const PUT = audited(async function PUT(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "edit");
  if (gate.error) return gate.error;

  const parsed = eventLayoutSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result = await saveEventLayout(gate.eventId, parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: LAYOUT_STATUS_FOR[result.error] });
  return NextResponse.json({ ok: true });
});
