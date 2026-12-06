/**
 * Slack's Events API: `app_mention`, a message that tags Val, and
 * `message.im`, a message in a direct message with Val. Both go to Val's
 * dispatcher (`lib/val/dispatch.ts`), which claims each message, refuses a
 * channel not on Allow Channel Responses, acts on a track change in a Team
 * Notifications thread, and answers anything else as a question. Slack sends
 * no other conversation.
 *
 * Slack signs every request with the app's Signing Secret
 * (`SLACK_SIGNING_SECRET`); anything unsigned is refused. It answers within a
 * request, since nothing runs after one here (see infra/admin/app.tf); one
 * that takes longer than Slack's 3 seconds is retried by Slack, and the retry
 * finds the message already claimed. Each track it sets writes an audit row
 * of its own, `via: "slack"`, naming who asked.
 */

import { NextResponse } from "next/server";
import { audited, noteAudit } from "@/lib/audit";
import { appBase } from "@/lib/oauth-callback";
import { slackSignatureValid } from "@/lib/slack-command";
import { handleSlackEvent } from "@/lib/val/dispatch";
import type { SlackMessageEvent } from "@/lib/val/values";

export const maxDuration = 60;
const DEADLINE_MS = 50_000;

export const POST = audited(async function POST(req: Request) {
  // The signature covers the raw body, so read it as text before parsing.
  const raw = await req.text();
  // A message to Val may be a private question naming people and scores: only the outcome is kept.
  noteAudit({ omitBody: true });
  const signed = slackSignatureValid(
    process.env.SLACK_SIGNING_SECRET,
    raw,
    req.headers.get("x-slack-request-timestamp"),
    req.headers.get("x-slack-signature"),
  );
  if (!signed) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { type?: string; challenge?: string; team_id?: string; event?: SlackMessageEvent };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  // Sent once, when the Request URL is saved in the Slack app.
  if (body.type === "url_verification") return NextResponse.json({ challenge: body.challenge ?? "" });
  if (body.type !== "event_callback" || !body.event) return NextResponse.json({ ok: true, outcome: "not_ours" });

  try {
    const outcome = await handleSlackEvent(body.event, body.team_id ?? null, appBase(req), Date.now() + DEADLINE_MS);
    noteAudit({ detail: { event: body.event.type, outcome } });
    return NextResponse.json({ ok: true, outcome });
  } catch (err) {
    // Answered 200 all the same: Slack would only retry it, and the message is claimed already.
    console.error("slack events: handling a message failed", err);
    noteAudit({ detail: { error: err instanceof Error ? err.message.slice(0, 200) : String(err) } });
    return NextResponse.json({ ok: false, outcome: "failed" });
  }
});
