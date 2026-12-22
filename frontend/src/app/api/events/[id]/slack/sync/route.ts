/**
 * An event's Sync now: makes its Slack channel if there is none, and invites
 * everyone on the roster not yet in it, and sends the Leader Choice leaders the
 * Daily Leader Reminders that are due; with `preview`, a dry run that logs what
 * it would do without doing it.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { appBase } from "@/lib/oauth-callback";
import { audited, noteAudit } from "@/lib/audit";
import { STATUS_FOR, runEventSlackSync } from "@/lib/cohorts/slack-sync";
import { runEventLeaderReminders } from "@/lib/events/leader-reminders";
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

  const deadline = started + DEADLINE_MS;
  const result = await runEventSlackSync(gate.eventId, gate.user.id, deadline, {
    preview: parsed.data.preview === true,
    // Beside its channels, the event's Daily Leader Reminders: sent, or in a dry run logged, in this same run.
    remind: async (log, preview) => {
      const sent = await runEventLeaderReminders(deadline, appBase(req), { only: gate.eventId, preview, log });
      return sent.note ? [sent.note] : sent.events === 0 ? ["No leader reminders were due."] : [];
    },
  });
  if (result.runId) noteAudit({ detail: { runId: result.runId } });
  if (!result.ok) {
    const detail = "detail" in result ? result.detail : undefined;
    return NextResponse.json({ error: result.error, detail, runId: result.runId }, { status: EVENT_STATUS_FOR[result.error] });
  }
  noteAudit({ detail: { ...result } });
  return NextResponse.json(result);
});
