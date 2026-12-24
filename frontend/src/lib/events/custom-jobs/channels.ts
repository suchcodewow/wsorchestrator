/**
 * The Slack channels a Custom job may post to. Val posts as itself, so a
 * channel is only saved on a job once Slack confirms Val is a member of it.
 */

import "server-only";

import { SlackError, slackClient, slackToken } from "@/lib/slack";

export type ChannelCheck = { ok: true; channelId: string; channelName: string } | { ok: false; message: string };

type SlackChannel = { id: string; name?: string; is_member?: boolean; is_archived?: boolean };

const CHANNEL_ID = /^[CG][A-Z0-9]{6,}$/;

/** A channel's id, `#name` or name, checked as one Val is in. */
export async function checkChannel(input: string): Promise<ChannelCheck> {
  const text = input.trim().replace(/^#/, "");
  if (!text) return { ok: false, message: "Enter the channel's name or id." };
  const token = await slackToken();
  if (!token) return { ok: false, message: "Slack is not connected, so the channel cannot be checked." };
  const slack = slackClient(token, Date.now() + 25_000);
  try {
    let found: SlackChannel | null = null;
    if (CHANNEL_ID.test(text)) {
      found = (await slack.call<{ channel: SlackChannel }>("conversations.info", { channel: text })).channel;
    } else {
      let cursor = "";
      for (let page = 0; page < 10 && !found; page++) {
        const res = await slack.call<{ channels: SlackChannel[]; response_metadata?: { next_cursor?: string } }>("conversations.list", {
          types: "public_channel,private_channel",
          exclude_archived: "true",
          limit: "200",
          ...(cursor ? { cursor } : {}),
        });
        found = res.channels.find((c) => c.name?.toLowerCase() === text.toLowerCase()) ?? null;
        cursor = res.response_metadata?.next_cursor ?? "";
        if (!cursor) break;
      }
    }
    if (!found)
      return {
        ok: false,
        message: `Val cannot see a channel called ${text}. Invite Val to it (a private channel is only visible once Val is in it) and try again.`,
      };
    if (found.is_archived) return { ok: false, message: `#${found.name} is archived.` };
    if (!found.is_member)
      return { ok: false, message: `Val is not in #${found.name}. Invite Val to the channel in Slack, then save again.` };
    return { ok: true, channelId: found.id, channelName: found.name ?? text };
  } catch (err) {
    if (err instanceof SlackError) {
      if (err.error === "channel_not_found") return { ok: false, message: `Val cannot see that channel. Invite Val to it and try again.` };
      return { ok: false, message: `Slack said ${err.error}${err.message.includes("needs") ? ` — ${err.message}` : ""}.` };
    }
    return { ok: false, message: err instanceof Error ? err.message : "Slack could not be reached." };
  }
}
