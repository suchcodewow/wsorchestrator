/** An event's superlatives survey: whether it is out, and sending it to the roster or taking it back. */

import { NextResponse } from "next/server";
import { audited } from "@/lib/audit";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";
import { SEND_STATUS_FOR, sendSuperlativesTo, superlativeStatusOf, unassignSuperlativesOf } from "@/lib/surveys/superlatives";

const owner = (id: string) => ({ kind: "event", id }) as const;

export async function GET(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "view");
  if (gate.error) return gate.error;
  return NextResponse.json({ status: await superlativeStatusOf(owner(gate.eventId)) });
}

export const POST = audited(async function POST(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "edit");
  if (gate.error) return gate.error;

  const result = await sendSuperlativesTo(gate.user.id, owner(gate.eventId));
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: SEND_STATUS_FOR[result.error] });
  return NextResponse.json({ survey: result.value, slack: null, status: await superlativeStatusOf(owner(gate.eventId)) });
});

export const DELETE = audited(async function DELETE(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "edit");
  if (gate.error) return gate.error;

  const result = await unassignSuperlativesOf(owner(gate.eventId));
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 404 });
  return NextResponse.json({ ...result.value, status: await superlativeStatusOf(owner(gate.eventId)) });
});
