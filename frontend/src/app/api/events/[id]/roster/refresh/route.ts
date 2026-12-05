/** Brings the roster up to date with its rules now, rather than at the next HiBob sync. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { audited } from "@/lib/audit";
import { refreshRoster } from "@/lib/events/roster";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";

/** `force` is still taken, from callers written when a roster could be locked, and does nothing. */
const bodySchema = z.object({ force: z.boolean().optional() }).strict();

export const POST = audited(async function POST(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "edit");
  if (gate.error) return gate.error;

  const parsed = bodySchema.safeParse((await req.json().catch(() => null)) ?? {});
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result = await refreshRoster(gate.eventId);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 404 });
  return NextResponse.json({ joined: result.joined, dropped: result.dropped });
});
