/** Checks, without saving anything, that a Google Sheet can be opened or that Val is in a Slack channel (administrators only). */

import { NextResponse } from "next/server";
import { z } from "zod";
import { checkChannel } from "@/lib/events/custom-jobs/channels";
import { openSheet } from "@/lib/events/custom-jobs/sheets";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";

const bodySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("sheet"), value: z.string().trim().min(1).max(500) }),
  z.object({ kind: z.literal("channel"), value: z.string().trim().min(1).max(120) }),
]);

export async function POST(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "admin");
  if (gate.error) return gate.error;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const result = parsed.data.kind === "sheet" ? await openSheet(parsed.data.value) : await checkChannel(parsed.data.value);
  return NextResponse.json(result);
}
