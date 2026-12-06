/**
 * Slack's Events API. Only `app_mention` is subscribed: a message that tags
 * the app. One in the thread of a recent Team Notifications message is read
 * and acted on at once (`handleMention` in `lib/cohorts/team-replies.ts`);
 * anything else is left alone. Because only messages that tag the app are
 * sent, no other conversation ever reaches it.
 *
 * Slack signs every request with the app's Signing Secret
 * (`SLACK_SIGNING_SECRET`); anything unsigned is refused. It answers within a
 * request, since nothing runs after one here (see infra/admin/app.tf); a
 * reply that takes longer than Slack's 3 seconds is retried by Slack, and the
 * retry finds the reply already claimed. Each track it sets writes an audit
 * row of its own, `via: "slack"`, naming who asked.
 */

import { NextResponse } from "next/server";
import { audited, noteAudit } from "@/lib/audit";
import { handleMention, type MentionEvent } from "@/lib/cohorts/team-replies";
import { appBase } from "@/lib/oauth-callback";
import { slackSignatureValid } from "@/lib/slack-command";

export const maxDuration = 60;
const DEADLINE_MS = 50_000;

export const POST = audited(async function POST(req: Request) {
  // The signature covers the raw body, so read it as text before parsing.
  const raw = await req.text();
  const signed = slackSignatureValid(
    process.env.SLACK_SIGNING_SECRET,
    raw,
    req.headers.get("x-slack-request-timestamp"),
    req.headers.get("x-slack-signature"),
  );
  if (!signed) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let body: { type?: string; challenge?: string; event?: MentionEvent };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  // Sent once, when the Request URL is saved in the Slack app.
  if (body.type === "url_verification") return NextResponse.json({ challenge: body.challenge ?? "" });
  if (body.type !== "event_callback" || !body.event) return NextResponse.json({ ok: true, outcome: "not_ours" });

  try {
    const outcome = await handleMention(body.event, appBase(req), Date.now() + DEADLINE_MS);
    noteAudit({ detail: { outcome } });
    return NextResponse.json({ ok: true, outcome: outcome ?? "already_handled" });
  } catch (err) {
    // Answered 200 all the same: Slack would only retry it, and the reply is claimed already.
    console.error("slack events: handling a mention failed", err);
    noteAudit({ detail: { error: err instanceof Error ? err.message.slice(0, 200) : String(err) } });
    return NextResponse.json({ ok: false, outcome: "failed" });
  }
});
