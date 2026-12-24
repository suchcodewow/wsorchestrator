/**
 * An event's Daily Leader Reminders. For each active event not yet started,
 * with its Slack and its leader reminders on, each Leader Choice leader with
 * anyone in their org still to decide (`leadersAwaiting`) is sent a direct
 * message from Val with a link to their Leader Choice page. Someone new in
 * their org is to decide at once, so the reminders start again by themselves.
 *
 * It runs beside the RSVP reminders, on the `event-rsvp-reminders` timed job,
 * and as they do it follows the event Slack sync's mode: in dry run it only
 * counts whom it would message. Each event is claimed for the America/New_York
 * day before it sends, so a retried tick messages no one twice.
 */

import "server-only";

import Anthropic from "@anthropic-ai/sdk";
import { and, eq, gt, isNull, ne, or } from "drizzle-orm";
import { db } from "@/db";
import { events } from "@/db/schema";
import { REPLY_MODEL } from "@/lib/cohorts/team-replies";
import { cleanVoice } from "@/lib/cohorts/team-replies-values";
import { getSlackSyncLive, isFatal, resolveSlackUsers } from "@/lib/cohorts/slack-sync";
import { leadersAwaiting } from "@/lib/events/leader-choice";
import { LEADER_VOICE_SYSTEM, buildLeaderVoicePrompt, leaderFallbackLine, leaderReminderText } from "@/lib/events/leader-reminder-values";
import { easternDay } from "@/lib/events/rsvp-reminders";
import { SlackError, SlackOutOfTime, slackClient, slackToken } from "@/lib/slack";
import { SLACK_DM_SCOPES, getSlackInstallation } from "@/lib/slack-app";

const TIMEOUT_MS = 20_000;
/** Val's own line is skipped, for a fallback, once this little time is left. */
const VOICE_MARGIN_MS = 60_000;

let client: Anthropic | null = null;

/** Val's opening line, written fresh; one of a few fallbacks when it cannot be had, or there is no time for it. */
async function leaderVoice(fullName: string, eventName: string, deadline: number): Promise<string> {
  if (process.env.ANTHROPIC_API_KEY && deadline - Date.now() > VOICE_MARGIN_MS) {
    client ??= new Anthropic();
    try {
      const first = fullName.trim().split(/\s+/)[0] ?? "";
      const message = await client.messages.create(
        {
          model: REPLY_MODEL,
          max_tokens: 200,
          system: LEADER_VOICE_SYSTEM,
          messages: [{ role: "user", content: buildLeaderVoicePrompt(first, eventName) }],
        },
        { timeout: TIMEOUT_MS, maxRetries: 1 },
      );
      if (message.stop_reason !== "refusal") {
        const line = cleanVoice(message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(" "));
        if (line) return line;
      }
    } catch (err) {
      console.warn(`leader reminders: Val's line with ${REPLY_MODEL} failed`, err);
    }
  }
  return leaderFallbackLine();
}

export type LeaderReminderResult = {
  /** Events with leader reminders on that were due a run today. */
  events: number;
  messaged: number;
  notInSlack: number;
  failed: number;
  dryRun: boolean;
  note: string | null;
};

/** One leader's outcome, as the event's Slack run logs it. */
export type LeaderReminderChange = { action: "messaged" | "not_in_slack" | "failed"; email: string; detail: string };

/** `only` runs one event, as its Slack sync does; `preview` forces a dry run; `log` is told each leader's outcome. */
export type LeaderReminderOptions = { only?: string; preview?: boolean; log?: (change: LeaderReminderChange) => void };

/** One run over every event with its leader reminders on. `deadline` is when it must stop by, as `Date.now()` counts. */
export async function runEventLeaderReminders(
  deadline: number,
  appUrl: string,
  options: LeaderReminderOptions = {},
): Promise<LeaderReminderResult> {
  const result: LeaderReminderResult = { events: 0, messaged: 0, notInSlack: 0, failed: 0, dryRun: false, note: null };
  const today = easternDay();
  const live = await getSlackSyncLive();
  const token = await slackToken();
  result.dryRun = !live || !token || options.preview === true;
  if (live && !token && !options.preview) {
    result.note = "Slack is not connected, so nothing was sent.";
    return result;
  }
  if (token && live && !options.preview) {
    const installation = await getSlackInstallation();
    const missing = installation?.readable ? SLACK_DM_SCOPES.filter((s) => !installation.scopes.includes(s)) : [];
    if (missing.length > 0) {
      result.dryRun = true;
      result.note = `The Slack app is missing ${missing.join(", ")}, so nothing was sent. Add it again on Scheduler → Active bootcamp → Slack.`;
      return result;
    }
  }

  const due = await db
    .select({ id: events.id, name: events.name, remindedOn: events.slackLeaderRemindedOn })
    .from(events)
    .where(
      and(
        options.only ? eq(events.id, options.only) : undefined,
        eq(events.status, "active"),
        eq(events.slackEnabled, true),
        eq(events.slackLeaderReminders, true),
        gt(events.startDate, today),
        // A dry run sends and claims nothing, so a day already sent still shows whom it went to rather than "none due".
        result.dryRun ? undefined : or(isNull(events.slackLeaderRemindedOn), ne(events.slackLeaderRemindedOn, today)),
      ),
    )
    .orderBy(events.startDate, events.id);

  const slack = token ? slackClient(token, deadline) : null;
  try {
    if (slack) await slack.call("auth.test", {});
    for (const event of due) {
      // A dry run claims nothing, so it can be repeated; a live one claims the day in one statement, so two runs cannot both send.
      if (!result.dryRun) {
        const claimed = await db
          .update(events)
          .set({ slackLeaderRemindedOn: today })
          .where(and(eq(events.id, event.id), or(isNull(events.slackLeaderRemindedOn), ne(events.slackLeaderRemindedOn, today))))
          .returning({ id: events.id });
        if (claimed.length === 0) continue;
      }
      // Leaders with no one left to decide are listed last by `leadersAwaiting` for the roster; they are not reminded.
      const leaders = (await leadersAwaiting(event.id)).filter((l) => l.people > 0);
      const sentToday = event.remindedOn === today ? " (already sent today)" : "";
      result.events++;
      if (leaders.length === 0) continue;
      const link = `${appUrl.replace(/\/+$/, "")}/leader-choice/${event.id}`;
      const ids = slack
        ? await resolveSlackUsers(
            slack,
            leaders.map((l) => l.email),
          )
        : new Map(leaders.map((l) => [l.email, l.email]));
      for (const leader of leaders) {
        const user = ids.get(leader.email);
        if (!user) {
          result.notInSlack++;
          options.log?.({ action: "not_in_slack", email: leader.email, detail: "Not reminded to make their Leader Choice picks" });
          continue;
        }
        if (result.dryRun || !slack) {
          result.messaged++;
          options.log?.({
            action: "messaged",
            email: leader.email,
            detail: `Leader Choice reminder: ${leader.people} waiting${sentToday}`,
          });
          continue;
        }
        try {
          const voice = await leaderVoice(leader.fullName, event.name, deadline);
          const { channel } = await slack.call<{ channel: { id: string } }>("conversations.open", { users: user });
          await slack.call("chat.postMessage", {
            channel: channel.id,
            text: leaderReminderText(voice, event.name, leader.people, link),
            unfurl_links: "false",
          });
          result.messaged++;
          options.log?.({ action: "messaged", email: leader.email, detail: `Leader Choice reminder: ${leader.people} waiting` });
        } catch (err) {
          if (!(err instanceof SlackError) || isFatal(err)) throw err;
          result.failed++;
          options.log?.({ action: "failed", email: leader.email, detail: `Message: ${err.error}` });
        }
      }
    }
  } catch (err) {
    if (err instanceof SlackOutOfTime) result.note = "Ran out of time waiting on Slack; the rest are reminded on the next run.";
    else throw err;
  }
  return result;
}
