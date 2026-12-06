/**
 * Replies to the daily Team Notifications message that tag the app. In the
 * thread of a message posted in the last week, a Training administrator's
 * reply such as "@Val Stephen should be on the engineer track" sets that
 * track for that person alone, and the app answers in the thread, tagging
 * them. Anyone else who tags it is told only administrators can; a reply that
 * does not tag it is left alone. Nothing is read while Team Notifications are
 * off or the Slack sync is in dry run. See docs/team-notification-replies.md.
 *
 * Two paths reach a reply. Slack sends each mention the moment it is written
 * (`handleMention`, from POST /api/slack/events), and the Team Notifications
 * replies timed job reads the same threads every five minutes
 * (`runTeamReplies`) in case a delivery was missed. Claiming the reply first
 * keeps the two from acting on it twice.
 */

import "server-only";

import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { db } from "@/db";
import { employees, slackTeamPosts, slackTeamReplies, users, type TeamPostPerson, type TeamReplyOutcome } from "@/db/schema";
import { recordAudit } from "@/lib/audit-record";
import { getSlackSyncLive } from "@/lib/cohorts/slack-sync";
import { getTeamNotificationsOn } from "@/lib/cohorts/team-notifications";
import {
  REPLY_SYSTEM,
  VAL_VOICE_SYSTEM,
  buildReplyPrompt,
  buildVoicePrompt,
  changeFact,
  cleanVoice,
  fallbackLine,
  changedText,
  failedText,
  isPersonReply,
  mentionsBot,
  notAdminText,
  readChanges,
  replySchema,
  unclearText,
  withoutBotMention,
  type ReplyChange,
  type ReplyReading,
  type VoiceKind,
} from "@/lib/cohorts/team-replies-values";
import { setTrack } from "@/lib/evals/tracks";
import { canManageTrainingSettings } from "@/lib/roles";
import { SlackError, SlackOutOfTime, slackClient, slackToken, type SlackClient } from "@/lib/slack";

/** A light model: the reply is a line or two, and the answer one of three tracks for a listed person. */
export const REPLY_MODEL = "claude-haiku-5-5";
const MAX_TOKENS = 1_000;
const TIMEOUT_MS = 30_000;

/** How long a message's thread is read for. */
const POST_DAYS = 7;
/** The most posts one run reads; one a day, so a week's is seven. */
const MAX_POSTS = 10;

export type TeamRepliesResult =
  | { skipped: string }
  | { posts: number; read: number; changed: number; unclear: number; ignored: number; failed: number; unfinished: boolean };

type ThreadMessage = { ts: string; user?: string; bot_id?: string; subtype?: string; text?: string };

let client: Anthropic | null = null;

/** Claude's reading of a reply, or null when it could not be had. */
export async function readReply(people: TeamPostPerson[], text: string): Promise<ReplyReading | null> {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.warn("team replies: no ANTHROPIC_API_KEY");
    return null;
  }
  client ??= new Anthropic();
  const format = betaZodOutputFormat(replySchema);
  try {
    const message = await client.beta.messages.create(
      {
        model: REPLY_MODEL,
        max_tokens: MAX_TOKENS,
        output_config: { format },
        system: REPLY_SYSTEM,
        messages: [{ role: "user", content: buildReplyPrompt(people, text) }],
      },
      { timeout: TIMEOUT_MS, maxRetries: 1 },
    );
    if (message.stop_reason === "refusal" || message.stop_reason === "max_tokens") {
      console.warn(`team replies: ${REPLY_MODEL} stopped with ${message.stop_reason}`);
      return null;
    }
    const reply = message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    return format.parse(reply);
  } catch (err) {
    console.warn(`team replies: reading a reply with ${REPLY_MODEL} failed`, err);
    return null;
  }
}

/**
 * The line Val opens an answer with, written fresh each time in Val's own
 * voice; one of a few varied fallbacks when it cannot be had. Only the
 * opening: the facts are added after it, exactly.
 */
export async function valLine(kind: VoiceKind, facts: string[], reply: string): Promise<string> {
  if (process.env.ANTHROPIC_API_KEY) {
    client ??= new Anthropic();
    try {
      const message = await client.messages.create(
        {
          model: REPLY_MODEL,
          max_tokens: 200,
          system: VAL_VOICE_SYSTEM,
          messages: [{ role: "user", content: buildVoicePrompt(kind, facts, reply) }],
        },
        { timeout: TIMEOUT_MS, maxRetries: 1 },
      );
      if (message.stop_reason !== "refusal") {
        const line = cleanVoice(message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(" "));
        if (line) return line;
      }
    } catch (err) {
      console.warn(`team replies: Val's line with ${REPLY_MODEL} failed`, err);
    }
  }
  return fallbackLine(kind);
}

type Actor = { id: string; email: string; name: string | null; canSetTracks: boolean };

/** The app account a Slack user is, by the email HiBob or Slack has for them; null for none. */
async function actorOf(slack: SlackClient, slackUserId: string): Promise<Actor | null> {
  const [known] = await db.select({ email: employees.email }).from(employees).where(eq(employees.slackUserId, slackUserId)).limit(1);
  let email: string | null = known?.email ?? null;
  if (!email) {
    try {
      const { user } = await slack.call<{ user: { profile?: { email?: string } } }>("users.info", { user: slackUserId });
      email = user.profile?.email ?? null;
    } catch (err) {
      if (!(err instanceof SlackError)) throw err;
    }
  }
  if (!email) return null;
  const [account] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      trainingRole: users.trainingRole,
      isPlatformAdmin: users.isPlatformAdmin,
    })
    .from(users)
    .where(sql`lower(${users.email}) = ${email.trim().toLowerCase()}`)
    .limit(1);
  if (!account) return null;
  // Setting a track needs only the Training role (or platform administration); nothing else in Access bears on it.
  const canSetTracks = canManageTrainingSettings({
    workshop: "none",
    training: account.trainingRole,
    assessments: null,
    events: null,
    platform: account.isPlatformAdmin,
    activeBootcampStaff: false,
    bootcampStaff: null,
    manager: false,
    participating: false,
    eventStaff: null,
  });
  return { id: account.id, email: account.email ?? email, name: account.name, canSetTracks };
}

async function finish(postId: string, ts: string, outcome: TeamReplyOutcome, changes: ReplyChange[] = []): Promise<void> {
  await db
    .update(slackTeamReplies)
    .set({ outcome, changes: changes.map((c) => ({ email: c.person.email, fullName: c.person.fullName, track: c.track })) })
    .where(and(eq(slackTeamReplies.postId, postId), eq(slackTeamReplies.ts, ts)));
}

/** Answers in the thread; a refusal is logged, not thrown, so the reply's outcome still stands. */
async function answer(slack: SlackClient, channel: string, threadTs: string, text: string): Promise<void> {
  try {
    await slack.call("chat.postMessage", { channel, thread_ts: threadTs, text, unfurl_links: "false" });
  } catch (err) {
    if (!(err instanceof SlackError)) throw err;
    console.warn(`team replies: could not answer in the thread: ${err.error}`);
  }
}

type Post = { id: string; channelId: string; ts: string; people: TeamPostPerson[] };

/** The app's own Slack user, whom a reply tags to be read. */
async function botUserOf(slack: SlackClient): Promise<string> {
  const { user_id } = await slack.call<{ user_id: string }>("auth.test", {});
  return user_id;
}

/**
 * One reply that tags the app: claimed, then read and acted on. Returns its
 * outcome, or null when the other path (the event, or the job) had it.
 */
async function handleReply(
  slack: SlackClient,
  post: Post,
  m: ThreadMessage,
  cohortUrl: string,
  botUserId: string,
): Promise<TeamReplyOutcome | null> {
  const text = m.text!.trim();
  const said = withoutBotMention(text, botUserId);
  const claimed = await db
    .insert(slackTeamReplies)
    .values({ postId: post.id, ts: m.ts, slackUserId: m.user!, text })
    .onConflictDoNothing()
    .returning({ ts: slackTeamReplies.ts });
  if (claimed.length === 0) return null;

  try {
    const actor = await actorOf(slack, m.user!);
    if (actor)
      await db
        .update(slackTeamReplies)
        .set({ actorId: actor.id })
        .where(and(eq(slackTeamReplies.postId, post.id), eq(slackTeamReplies.ts, m.ts)));
    // Only an administrator's words are read; anyone else who tags the app is told why not.
    if (!actor?.canSetTracks) {
      await answer(slack, post.channelId, post.ts, notAdminText(m.user!, await valLine("not_admin", [], said)));
      await finish(post.id, m.ts, "not_admin");
      return "not_admin";
    }

    const reading = await readReply(post.people, said);
    if (!reading) {
      await answer(slack, post.channelId, post.ts, failedText(m.user!, await valLine("failed", [], said), cohortUrl));
      await finish(post.id, m.ts, "failed");
      return "failed";
    }
    if (!reading.request) {
      await finish(post.id, m.ts, "ignored");
      return "ignored";
    }
    const changes = readChanges(reading, post.people);
    if (changes.length === 0) {
      await answer(slack, post.channelId, post.ts, unclearText(m.user!, await valLine("unclear", [], said), cohortUrl));
      await finish(post.id, m.ts, "unclear");
      return "unclear";
    }

    const done: ReplyChange[] = [];
    const failed: ReplyChange[] = [];
    for (const change of changes) {
      const set = await setTrack(actor.id, change.person.email, change.track, { personOnly: true });
      await recordAudit({
        actor: { id: actor.id, email: actor.email, name: actor.name },
        via: "slack",
        action: "slack.team_reply",
        summary: "Set a track from a reply to Team Notifications in Slack",
        target: change.person.email,
        targetLabel: change.person.fullName,
        outcome: set.ok ? "succeeded" : "failed",
        detail: {
          track: change.track,
          ...(set.ok ? { to: set.result.track ?? "undecided", overridden: set.result.overridden } : { error: set.error }),
          reply: text,
          channel: post.channelId,
          ts: m.ts,
        },
      });
      (set.ok ? done : failed).push(change);
    }
    const kind: VoiceKind = failed.length === 0 ? "changed" : done.length > 0 ? "partial" : "failed";
    const facts = [...done.map((c) => `set ${changeFact(c)}`), ...failed.map((c) => `could not set ${changeFact(c)}`)];
    await answer(slack, post.channelId, post.ts, changedText(m.user!, await valLine(kind, facts, said), done, failed, cohortUrl));
    await finish(post.id, m.ts, done.length > 0 ? "changed" : "failed", done);
    return done.length > 0 ? "changed" : "failed";
  } catch (err) {
    await finish(post.id, m.ts, "failed").catch(() => {});
    throw err;
  }
}

const cohortUrlOf = (appUrl: string) => `${appUrl.replace(/\/+$/, "")}/scheduler/active/cohort`;

/** Why replies are not being read now, or null when they are. */
async function replyGate(): Promise<{ skipped: string } | { token: string }> {
  if (!(await getTeamNotificationsOn())) return { skipped: "Team Notifications are off" };
  if (!(await getSlackSyncLive())) return { skipped: "Slack is in dry run" };
  const token = await slackToken();
  if (!token) return { skipped: "Slack is not connected" };
  return { token };
}

/** What Slack's Events API sends when someone tags the app (`app_mention`), as far as this reads it. */
export type MentionEvent = {
  type: string;
  channel?: string;
  ts?: string;
  thread_ts?: string;
  user?: string;
  bot_id?: string;
  text?: string;
};

/**
 * A reply that tags the app, the moment Slack sends it (POST /api/slack/events):
 * acted on if it is in the thread of a recent Team Notifications message,
 * else left alone. The five-minute job reads the same threads, so a delivery
 * Slack drops is still answered; the claim keeps either from acting twice.
 */
export async function handleMention(
  event: MentionEvent,
  appUrl: string,
  deadline: number,
): Promise<TeamReplyOutcome | "not_ours" | "skipped" | null> {
  if (event.type !== "app_mention" || !event.channel || !event.ts || !event.thread_ts) return "not_ours";
  if (!isPersonReply({ ts: event.ts, user: event.user, bot_id: event.bot_id, text: event.text }, event.thread_ts)) return "not_ours";
  const [post] = await db
    .select()
    .from(slackTeamPosts)
    .where(
      and(
        eq(slackTeamPosts.channelId, event.channel),
        eq(slackTeamPosts.ts, event.thread_ts),
        gte(slackTeamPosts.postedAt, new Date(Date.now() - POST_DAYS * 24 * 60 * 60_000)),
      ),
    )
    .limit(1);
  if (!post) return "not_ours";
  const gate = await replyGate();
  if ("skipped" in gate) return "skipped";
  const slack = slackClient(gate.token, deadline);
  return handleReply(slack, post, { ts: event.ts, user: event.user, text: event.text }, cohortUrlOf(appUrl), await botUserOf(slack));
}

/** One run of the job: every recent post's thread, from just after the newest reply it has read. */
export async function runTeamReplies(deadline: number, appUrl: string): Promise<TeamRepliesResult> {
  const gate = await replyGate();
  if ("skipped" in gate) return gate;
  const token = gate.token;

  const posts = await db
    .select()
    .from(slackTeamPosts)
    .where(gte(slackTeamPosts.postedAt, new Date(Date.now() - POST_DAYS * 24 * 60 * 60_000)))
    .orderBy(desc(slackTeamPosts.postedAt))
    .limit(MAX_POSTS);
  if (posts.length === 0) return { skipped: "No Team Notifications message in the last week" };

  const slack = slackClient(token, deadline);
  const cohortUrl = cohortUrlOf(appUrl);
  const tally = { posts: posts.length, read: 0, changed: 0, unclear: 0, ignored: 0, failed: 0, unfinished: false };
  try {
    const botUserId = await botUserOf(slack);
    for (const post of posts) {
      const replies: ThreadMessage[] = [];
      let cursor = "";
      do {
        const page = await slack.call<{ messages: ThreadMessage[]; response_metadata?: { next_cursor?: string } }>(
          "conversations.replies",
          {
            channel: post.channelId,
            ts: post.ts,
            limit: "200",
            ...(post.lastReplyTs ? { oldest: post.lastReplyTs, inclusive: "false" } : {}),
            ...(cursor ? { cursor } : {}),
          },
        );
        replies.push(...page.messages);
        cursor = page.response_metadata?.next_cursor ?? "";
      } while (cursor);

      let newest = post.lastReplyTs;
      for (const m of replies.sort((a, b) => Number(a.ts) - Number(b.ts))) {
        if (m.ts === post.ts) continue;
        // Only a reply that tags the app is read, as one Slack sends it the moment it is written.
        if (isPersonReply(m, post.ts) && mentionsBot(m.text!, botUserId)) {
          const outcome = await handleReply(slack, post, m, cohortUrl, botUserId);
          if (outcome) {
            tally.read++;
            if (outcome === "changed") tally.changed++;
            else if (outcome === "unclear") tally.unclear++;
            else if (outcome === "failed") tally.failed++;
            else tally.ignored++;
          }
        }
        if (!newest || Number(m.ts) > Number(newest)) newest = m.ts;
      }
      if (newest !== post.lastReplyTs) {
        await db.update(slackTeamPosts).set({ lastReplyTs: newest }).where(eq(slackTeamPosts.id, post.id));
      }
    }
  } catch (err) {
    // Out of time: what was read is kept, and the next run carries on.
    if (err instanceof SlackOutOfTime) tally.unfinished = true;
    else throw err;
  }
  return tally;
}
