/**
 * Replies to the daily Team Notifications message that tag the app. In the
 * thread of a message posted in the last week, a Training administrator's
 * reply such as "@Val Stephen should be on the engineer track" sets that
 * track for that person alone, and the app answers in the thread, tagging
 * them. Anyone else who tags it is told only administrators can; a reply that
 * does not tag it is left alone. Nothing is read while Team Notifications are
 * off or the Slack sync is in dry run. See docs/team-notification-replies.md.
 *
 * Val's dispatcher (`lib/val/dispatch.ts`) brings each reply here, whether
 * Slack sent it the moment it was written or the five-minute replies job
 * found it; the dispatcher's claim keeps the two from acting on it twice. A
 * reply that asks for no track change is handed back, for Val to answer as a
 * question.
 */

import "server-only";

import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { and, desc, eq, gte } from "drizzle-orm";
import { db } from "@/db";
import { slackTeamPosts, slackTeamReplies, type TeamPostPerson, type TeamReplyOutcome } from "@/db/schema";
import { recordAudit } from "@/lib/audit-record";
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
import { SlackError, type SlackClient } from "@/lib/slack";
import type { ValActor } from "@/lib/val/actor";

/** A light model: the reply is a line or two, and the answer one of three tracks for a listed person. */
export const REPLY_MODEL = "claude-haiku-5-5";
const MAX_TOKENS = 1_000;
const TIMEOUT_MS = 30_000;

/** How long a message's thread is read for. */
const POST_DAYS = 7;
/** The most posts one run reads; one a day, so a week's is seven. */
const MAX_POSTS = 10;

export type ThreadMessage = { ts: string; user?: string; bot_id?: string; subtype?: string; text?: string };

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

export type Post = { id: string; channelId: string; ts: string; people: TeamPostPerson[] };

/**
 * One reply that tags the app in a Team Notifications thread, from `actor`
 * (null for no app account): read, and acted on if it asks for a track
 * change. Returns its outcome; `ignored` when it asks for none, for Val to
 * answer as a question; null when it was read before Val's dispatcher kept
 * its own claim.
 */
export async function handleReply(
  slack: SlackClient,
  post: Post,
  m: ThreadMessage,
  cohortUrl: string,
  botUserId: string,
  actor: ValActor | null,
): Promise<TeamReplyOutcome | null> {
  const text = m.text!.trim();
  const said = withoutBotMention(text, botUserId);
  const claimed = await db
    .insert(slackTeamReplies)
    .values({ postId: post.id, ts: m.ts, slackUserId: m.user!, text, actorId: actor?.id ?? null })
    .onConflictDoNothing()
    .returning({ ts: slackTeamReplies.ts });
  if (claimed.length === 0) return null;

  try {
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
    // Only an administrator may change a track; anyone else who asks is told why not.
    if (!actor?.canSetTracks) {
      await answer(slack, post.channelId, post.ts, notAdminText(m.user!, await valLine("not_admin", [], said)));
      await finish(post.id, m.ts, "not_admin");
      return "not_admin";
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
      // Ignored is the Ignored titles list, exactly as on the Cohort tab: the person's title goes on it.
      // Only Sales and Engineer are held to the one person, as a reply is too short a request to move a whole title.
      const set = await setTrack(actor.id, change.person.email, change.track, { personOnly: change.track !== "ignored" });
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
      (set.ok ? done : failed).push(
        set.ok && change.track === "ignored" && set.result.title ? { ...change, ignoredTitle: set.result.title.title } : change,
      );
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

export const cohortUrlOf = (appUrl: string) => `${appUrl.replace(/\/+$/, "")}/scheduler/active/cohort`;

/** The Team Notifications message in the last week whose thread `threadTs` is, or null. */
export async function recentTeamPost(channelId: string, threadTs: string): Promise<Post | null> {
  const [post] = await db
    .select()
    .from(slackTeamPosts)
    .where(
      and(
        eq(slackTeamPosts.channelId, channelId),
        eq(slackTeamPosts.ts, threadTs),
        gte(slackTeamPosts.postedAt, new Date(Date.now() - POST_DAYS * 24 * 60 * 60_000)),
      ),
    )
    .limit(1);
  return post ?? null;
}

/** The posts of the last week, newest first, whose threads the replies job reads. */
export async function recentTeamPosts(): Promise<(Post & { lastReplyTs: string | null })[]> {
  return db
    .select()
    .from(slackTeamPosts)
    .where(gte(slackTeamPosts.postedAt, new Date(Date.now() - POST_DAYS * 24 * 60 * 60_000)))
    .orderBy(desc(slackTeamPosts.postedAt))
    .limit(MAX_POSTS);
}

/** Records the newest reply the job has read in a post's thread. */
export async function markRepliesRead(postId: string, newest: string): Promise<void> {
  await db.update(slackTeamPosts).set({ lastReplyTs: newest }).where(eq(slackTeamPosts.id, postId));
}
