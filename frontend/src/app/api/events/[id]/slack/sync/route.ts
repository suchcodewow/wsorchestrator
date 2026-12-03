/**
 * An event's Sync now: makes its Slack channel if there is none, and invites
 * everyone on the roster not yet in it; with `preview`, a dry run that logs
 * what it would do without doing it.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { audited, noteAudit } from "@/lib/audit";
import { STATUS_FOR, runEventSlackSync } from "@/lib/cohorts/slack-sync";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";

// A first run looks up every email, and Slack rate-limits that.
export const maxDuration = 300;
const DEADLINE_MS = 270_000;

const bodySchema = z.object({ preview: z.boolean().optional() }).strict();

const EVENT_STATUS_FOR = { ...STATUS_FOR, not_found: 404, off: 409 } as const;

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

  const result = await runEventSlackSync(gate.eventId, gate.user.id, started + DEADLINE_MS, { preview: parsed.data.preview === true });
  if (result.runId) noteAudit({ detail: { runId: result.runId } });
  if (!result.ok) {
    const detail = "detail" in result ? result.detail : undefined;
    return NextResponse.json({ error: result.error, detail, runId: result.runId }, { status: EVENT_STATUS_FOR[result.error] });
  }
  noteAudit({ detail: { ...result } });
  return NextResponse.json(result);
});
