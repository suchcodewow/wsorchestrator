/**
 * An event's Remind leaders now: a direct message from Val, with a link to
 * their Leader Choice page, to each leader with anyone in their org still to
 * decide; with `preview`, a dry run that only says whom it would message.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { audited, noteAudit } from "@/lib/audit";
import { runEventLeaderReminders } from "@/lib/events/leader-reminders";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";
import { appBase } from "@/lib/oauth-callback";
import { db } from "@/db";
import { events } from "@/db/schema";
import { eq } from "drizzle-orm";

// Val writes each message, and Slack rate-limits.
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
  const preview = parsed.data.preview === true;

  if (!preview) {
    const [event] = await db.select({ on: events.slackEnabled }).from(events).where(eq(events.id, gate.eventId));
    if (!event?.on) return NextResponse.json({ error: "off" }, { status: 409 });
  }

  const result = await runEventLeaderReminders(started + DEADLINE_MS, appBase(req), { only: gate.eventId, preview });
  noteAudit({
    detail: { preview, messaged: result.messaged, notInSlack: result.notInSlack, failed: result.failed, dryRun: result.dryRun },
  });
  return NextResponse.json({ ok: true, ...result });
});
