/**
 * Every Slack message that reaches Val, whichever way it came: Slack's Events
 * API (POST /api/slack/events, for `app_mention` and `message.im`), or the
 * Team Notifications replies job, which reads recent threads every five
 * minutes in case a delivery was missed. Each message is claimed on
 * `(channel, ts)` before anything is done, so a DM that tags Val (sent twice,
 * once as each event), a Slack retry and the job never answer it twice.
 *
 * Then, once:
 *   - in a channel not on Admin Settings → Allow Channel Responses, Val says
 *     only that it cannot answer there (`NOT_HERE_TEXT`);
 *   - in a recent Team Notifications thread, a reply asking for a track change
 *     is acted on (`lib/cohorts/team-replies.ts`);
 *   - anything else, while the Val assistant is on, is answered as a question
 *     (`lib/val/assistant.ts`).
 * Nothing is read or sent while the Slack sync is in dry run. See docs/val-assistant.md.
 */

import "server-only";

import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  EVALS_SETTINGS_KEYS,
  evalsSettings,
  valMessages,
  type TeamReplyOutcome,
  type ValMessageIntent,
  type ValMessageKind,
} from "@/db/schema";
import { getSlackSyncLive } from "@/lib/cohorts/slack-sync";
import { getTeamNotificationsOn } from "@/lib/cohorts/team-notifications";
import { cohortUrlOf, handleReply, markRepliesRead, recentTeamPost, recentTeamPosts, type ThreadMessage } from "@/lib/cohorts/team-replies";
import { isPersonReply, mentionsBot, withoutBotMention } from "@/lib/cohorts/team-replies-values";
import { SlackError, SlackOutOfTime, slackClient, slackToken, type SlackClient } from "@/lib/slack";
import { actorOf } from "@/lib/val/actor";
import { answerQuestion } from "@/lib/val/assistant";
import { channelAllowed } from "@/lib/val/channels";
import {
  NOT_HERE_TEXT,
  THREAD_CONTEXT,
  answerText,
  isPersonMessage,
  troubleLine,
  type SlackMessageEvent,
  type ThreadLine,
} from "@/lib/val/values";

/* ------------------------------------------------------------------ */
/* The toggle                                                          */
/* ------------------------------------------------------------------ */

/** Whether Val answers questions; off to start. Track changes in Team Notifications threads follow that toggle instead. */
export async function getValAssistantOn(): Promise<boolean> {
  const [row] = await db
    .select({ value: evalsSettings.value })
    .from(evalsSettings)
    .where(eq(evalsSettings.key, EVALS_SETTINGS_KEYS.valAssistantOn))
    .limit(1);
  return row?.value === "true";
}

export async function setValAssistantOn(actorId: string, on: boolean): Promise<void> {
  const value = on ? "true" : "false";
  await db
    .insert(evalsSettings)
    .values({ key: EVALS_SETTINGS_KEYS.valAssistantOn, value, updatedBy: actorId })
    .onConflictDoUpdate({ target: evalsSettings.key, set: { value, updatedBy: actorId, updatedAt: new Date() } });
}

/* ------------------------------------------------------------------ */
/* One message                                                         */
/* ------------------------------------------------------------------ */

export type DispatchOutcome =
  "not_ours" | "skipped" | "already_handled" | "refused" | "quiet" | "answered" | "unanswered" | TeamReplyOutcome;

type Context = { slack: SlackClient; botUserId: string; teamId: string | null; appUrl: string; deadline: number };

/** The app's own Slack user and workspace, remembered per token. */
const bots = new Map<string, { userId: string; teamId: string | null }>();

async function botOf(slack: SlackClient, token: string): Promise<{ userId: string; teamId: string | null }> {
  const known = bots.get(token);
  if (known) return known;
  const { user_id, team_id } = await slack.call<{ user_id: string; team_id?: string }>("auth.test", {});
  const bot = { userId: user_id, teamId: team_id ?? null };
  bots.set(token, bot);
  return bot;
}

/** Why Val reads nothing now, or the token to read with. */
async function slackGate(): Promise<{ skipped: string } | { token: string }> {
  if (!(await getSlackSyncLive())) return { skipped: "Slack is in dry run" };
  const token = await slackToken();
  if (!token) return { skipped: "Slack is not connected" };
  return { token };
}

async function settle(channelId: string, ts: string, set: Partial<typeof valMessages.$inferInsert>): Promise<void> {
  await db
    .update(valMessages)
    .set(set)
    .where(and(eq(valMessages.channelId, channelId), eq(valMessages.ts, ts)));
}

/** Posts in a thread; a refusal is logged, not thrown, so the message's record still stands. */
async function post(slack: SlackClient, channel: string, threadTs: string, text: string): Promise<boolean> {
  try {
    await slack.call("chat.postMessage", { channel, thread_ts: threadTs, text, unfurl_links: "false" });
    return true;
  } catch (err) {
    if (!(err instanceof SlackError)) throw err;
    console.warn(`val: could not post: ${err.error}`);
    return false;
  }
}

/** A reaction on the question, so the asker sees Val is on it; best effort. */
async function react(slack: SlackClient, method: "reactions.add" | "reactions.remove", channel: string, ts: string): Promise<void> {
  try {
    await slack.call(method, { channel, timestamp: ts, name: "eyes" });
  } catch (err) {
    if (!(err instanceof SlackError)) throw err;
  }
}

/** The thread before `ts`, at most `THREAD_CONTEXT` messages, as words to read. */
async function threadBefore(slack: SlackClient, channel: string, threadTs: string, ts: string, botUserId: string): Promise<ThreadLine[]> {
  try {
    const { messages } = await slack.call<{ messages: ThreadMessage[] }>("conversations.replies", { channel, ts: threadTs, limit: "50" });
    return messages
      .filter((m) => Number(m.ts) < Number(ts) && m.text?.trim())
      .slice(-THREAD_CONTEXT)
      .map((m) => ({ fromVal: Boolean(m.bot_id) || m.user === botUserId, text: withoutBotMention(m.text!, botUserId) }));
  } catch (err) {
    if (!(err instanceof SlackError)) throw err;
    return [];
  }
}

async function dispatchMessage(event: SlackMessageEvent, ctx: Context): Promise<DispatchOutcome> {
  const { slack, botUserId } = ctx;
  if (!isPersonMessage(event, ctx.teamId, botUserId)) return "not_ours";
  const channel = event.channel!;
  const ts = event.ts!;
  const user = event.user!;
  const dm = event.channel_type === "im" || channel.startsWith("D");
  const teamPost = !dm && event.thread_ts ? await recentTeamPost(channel, event.thread_ts) : null;
  const kind: ValMessageKind = dm ? "dm" : teamPost ? "team_reply" : "mention";

  const claimed = await db
    .insert(valMessages)
    .values({ channelId: channel, ts, slackUserId: user, kind })
    .onConflictDoNothing()
    .returning({ ts: valMessages.ts });
  if (claimed.length === 0) return "already_handled";

  const threadTs = event.thread_ts ?? ts;
  try {
    if (!dm && !(await channelAllowed(slack, channel))) {
      const sent = await post(slack, channel, threadTs, NOT_HERE_TEXT);
      await settle(channel, ts, { intent: "refused", status: sent ? "answered" : "failed" });
      return "refused";
    }

    const actor = await actorOf(slack, user);
    // Someone who has never signed in has no account to record, or to change anything as.
    const account = actor?.hasAccount ? actor : null;
    if (account) await settle(channel, ts, { actorId: account.id });

    if (teamPost && (await getTeamNotificationsOn())) {
      const outcome = await handleReply(slack, teamPost, { ts, user, text: event.text }, cohortUrlOf(ctx.appUrl), botUserId, account);
      if (outcome === null) {
        await settle(channel, ts, { intent: "track_change", status: "answered" });
        return "already_handled";
      }
      if (outcome !== "ignored") {
        await settle(channel, ts, { intent: "track_change", status: outcome === "failed" ? "failed" : "answered" });
        return outcome;
      }
      // Not a track change: a question, answered below.
    }

    if (!(await getValAssistantOn())) {
      await settle(channel, ts, { status: "answered" });
      return "quiet";
    }

    await react(slack, "reactions.add", channel, ts);
    const thread = event.thread_ts ? await threadBefore(slack, channel, event.thread_ts, ts, botUserId) : [];
    const answer = await answerQuestion(withoutBotMention(event.text!, botUserId), thread, actor, ctx.deadline);
    const intent: ValMessageIntent = "question";
    const sent = await post(slack, channel, threadTs, answerText(answer.text ?? troubleLine(), user, !dm));
    await react(slack, "reactions.remove", channel, ts);
    await settle(channel, ts, { intent, tools: answer.tools, status: answer.text && sent ? "answered" : "failed" });
    return answer.text ? "answered" : "unanswered";
  } catch (err) {
    await settle(channel, ts, { status: "failed" }).catch(() => {});
    throw err;
  }
}

/** One event from Slack's Events API, `team_id` being the workspace it came from. */
export async function handleSlackEvent(
  event: SlackMessageEvent,
  teamId: string | null,
  appUrl: string,
  deadline: number,
): Promise<DispatchOutcome> {
  if (event.type !== "app_mention" && !(event.type === "message" && event.channel_type === "im")) return "not_ours";
  const gate = await slackGate();
  if ("skipped" in gate) return "skipped";
  const slack = slackClient(gate.token, deadline);
  const bot = await botOf(slack, gate.token);
  return dispatchMessage(event, { slack, botUserId: bot.userId, teamId: teamId ?? bot.teamId, appUrl, deadline });
}

/* ------------------------------------------------------------------ */
/* The five-minute backstop                                            */
/* ------------------------------------------------------------------ */

export type TeamRepliesResult =
  | { skipped: string }
  | { posts: number; read: number; changed: number; unclear: number; ignored: number; failed: number; unfinished: boolean };

/**
 * One run of the Team Notifications replies job: every recent post's thread,
 * from just after the newest reply it has read, each reply that tags Val
 * dispatched as if Slack had just sent it. Off with Team Notifications.
 */
export async function runTeamReplies(deadline: number, appUrl: string): Promise<TeamRepliesResult> {
  if (!(await getTeamNotificationsOn())) return { skipped: "Team Notifications are off" };
  const gate = await slackGate();
  if ("skipped" in gate) return gate;

  const posts = await recentTeamPosts();
  if (posts.length === 0) return { skipped: "No Team Notifications message in the last week" };

  const slack = slackClient(gate.token, deadline);
  const tally = { posts: posts.length, read: 0, changed: 0, unclear: 0, ignored: 0, failed: 0, unfinished: false };
  try {
    const bot = await botOf(slack, gate.token);
    const ctx: Context = { slack, botUserId: bot.userId, teamId: bot.teamId, appUrl, deadline };
    for (const teamPost of posts) {
      const replies: ThreadMessage[] = [];
      let cursor = "";
      do {
        const page = await slack.call<{ messages: ThreadMessage[]; response_metadata?: { next_cursor?: string } }>(
          "conversations.replies",
          {
            channel: teamPost.channelId,
            ts: teamPost.ts,
            limit: "200",
            ...(teamPost.lastReplyTs ? { oldest: teamPost.lastReplyTs, inclusive: "false" } : {}),
            ...(cursor ? { cursor } : {}),
          },
        );
        replies.push(...page.messages);
        cursor = page.response_metadata?.next_cursor ?? "";
      } while (cursor);

      let newest = teamPost.lastReplyTs;
      for (const m of replies.sort((a, b) => Number(a.ts) - Number(b.ts))) {
        if (m.ts === teamPost.ts) continue;
        // Only a reply that tags Val, as one Slack sends it the moment it is written.
        if (isPersonReply(m, teamPost.ts) && mentionsBot(m.text!, bot.userId)) {
          const outcome = await dispatchMessage(
            {
              type: "app_mention",
              channel: teamPost.channelId,
              ts: m.ts,
              thread_ts: teamPost.ts,
              user: m.user,
              subtype: m.subtype,
              text: m.text,
            },
            ctx,
          );
          if (outcome !== "already_handled" && outcome !== "not_ours") {
            tally.read++;
            if (outcome === "changed") tally.changed++;
            else if (outcome === "unclear") tally.unclear++;
            else if (outcome === "failed" || outcome === "unanswered") tally.failed++;
            else tally.ignored++;
          }
        }
        if (!newest || Number(m.ts) > Number(newest)) newest = m.ts;
      }
      if (newest && newest !== teamPost.lastReplyTs) await markRepliesRead(teamPost.id, newest);
    }
  } catch (err) {
    // Out of time: what was read is kept, and the next run carries on.
    if (err instanceof SlackOutOfTime) tally.unfinished = true;
    else throw err;
  }
  return tally;
}
