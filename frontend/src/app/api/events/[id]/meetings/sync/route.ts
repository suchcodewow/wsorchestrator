/**
 * An event's Sync now: makes a Google meeting on the GTM calendar for each
 * full day of each track still to come and invites everyone attending it; with
 * `preview`, a dry run that logs what it would do without doing it.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { audited, noteAudit } from "@/lib/audit";
import { EVENT_MEETINGS_STATUS_FOR, runEventMeetingsSync } from "@/lib/events/meetings";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";

export const maxDuration = 300;
const DEADLINE_MS = 270_000;

const bodySchema = z.object({ preview: z.boolean().optional() }).strict();

export const POST = audited(async function POST(req: Request, { params }: IdParams) {
  const started = Date.now();
  const gate = await requireEventLevel(req, (await params).id, "edit");
  if (gate.error) return gate.error;

  const text = await req.text();
  let raw: unknown = null;
  try {
    raw = text.trim() ? JSON.parse(text) : {};
  } catch {
    raw = null;
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result = await runEventMeetingsSync(gate.eventId, gate.user.id, started + DEADLINE_MS, { preview: parsed.data.preview === true });
  if (result.runId) noteAudit({ detail: { runId: result.runId } });
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, detail: result.detail, runId: result.runId },
      { status: EVENT_MEETINGS_STATUS_FOR[result.error] },
    );
  }
  noteAudit({ detail: { ...result } });
  return NextResponse.json(result);
});
