/**
 * An event's Slack tab: its switch, off until someone at Edit turns it on,
 * and its channel's name, blank for the one made from the event's own name.
 * The event's channel and each track's is public, private or off.
 * Sync now and Preview are `runEventSlackSync`; the runs are kept with the
 * cohort sync's (`slack-sync.ts`), marked with the event.
 */

import "server-only";

import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { events, eventTracks } from "@/db/schema";
import { noteAudit } from "@/lib/audit-context";
import { getSlackSyncLive, slackSyncInProgress } from "@/lib/cohorts/slack-sync";
import { CHANNEL_NAME, SLACK_CHANNEL_MODES, eventChannelName, type SlackChannelMode } from "@/lib/events/slack-values";
import { slackToken } from "@/lib/slack";

export type TrackSlackChannel = {
  id: string;
  name: string;
  /** The channel's name as set; blank for `defaultChannel`. */
  channel: string;
  /** The name made from the track's own, which a blank `channel` uses. */
  defaultChannel: string;
  mode: SlackChannelMode;
};

export type EventSlackSettings = {
  enabled: boolean;
  /** Daily RSVP reminders to everyone on the roster who has not answered; never on while `enabled` is off. */
  rsvpReminders: boolean;
  /** Daily reminders to each Leader Choice leader with anyone in their org still to decide; never on while `enabled` is off. */
  leaderReminders: boolean;
  /** The channel's name as set; blank for `defaultChannel`. */
  channel: string;
  /** The name made from the event's own, which a blank `channel` uses. */
  defaultChannel: string;
  /** Whether the event's channel is made public, private, or not at all. */
  channelMode: SlackChannelMode;
  /** Each track's channel, in track order. */
  tracks: TrackSlackChannel[];
  /** Whether the Slack sync is live; in dry run, Sync now only logs what it would do. */
  live: boolean;
  /** Whether Slack is connected at all. */
  connected: boolean;
  /** Whether one of the event's syncs is under way. */
  running: boolean;
};

/** An event's Slack settings and where Slack stands, or null when there is no such event. */
export async function eventSlackSettings(eventId: string): Promise<EventSlackSettings | null> {
  const [event] = await db
    .select({
      name: events.name,
      enabled: events.slackEnabled,
      reminders: events.slackRsvpReminders,
      leaderReminders: events.slackLeaderReminders,
      channel: events.slackChannel,
      channelMode: events.slackChannelMode,
    })
    .from(events)
    .where(eq(events.id, eventId));
  if (!event) return null;
  const tracks = await db
    .select({ id: eventTracks.id, name: eventTracks.name, channel: eventTracks.slackChannel, mode: eventTracks.slackChannelMode })
    .from(eventTracks)
    .where(eq(eventTracks.eventId, eventId))
    .orderBy(asc(eventTracks.position), asc(eventTracks.name))
    .limit(100);
  const [live, token, running] = await Promise.all([getSlackSyncLive(), slackToken(), slackSyncInProgress(eventId)]);
  return {
    enabled: event.enabled,
    rsvpReminders: event.reminders,
    leaderReminders: event.leaderReminders,
    channel: event.channel,
    defaultChannel: eventChannelName(event.name),
    channelMode: event.channelMode,
    tracks: tracks.map((t) => ({ ...t, defaultChannel: eventChannelName(t.name) })),
    live,
    connected: Boolean(token),
    running,
  };
}

const channelNameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .refine((c) => c === "" || CHANNEL_NAME.test(c), "a Slack channel name: lowercase letters, digits, hyphens and underscores");

export const eventSlackPatchSchema = z
  .object({
    enabled: z.boolean().optional(),
    /** Daily RSVP reminders; only while Slack is on, and turning Slack off turns them off. */
    rsvpReminders: z.boolean().optional(),
    /** Daily Leader Choice reminders; only while Slack is on, and turning Slack off turns them off. */
    leaderReminders: z.boolean().optional(),
    /** Lowercase letters, digits, hyphens and underscores, as Slack takes; blank for the one made from the event's name. */
    channel: channelNameSchema.optional(),
    /** Whether the event's channel is made public, private, or not at all. */
    channelMode: z.enum(SLACK_CHANNEL_MODES).optional(),
    /** Track channels to change: each one's name (blank for the track's own) and mode. */
    tracks: z
      .array(
        z.object({ id: z.string().uuid(), channel: channelNameSchema.optional(), mode: z.enum(SLACK_CHANNEL_MODES).optional() }).strict(),
      )
      .min(1)
      .max(100)
      .optional(),
  })
  .strict()
  .refine(
    (p) =>
      p.enabled !== undefined ||
      p.rsvpReminders !== undefined ||
      p.leaderReminders !== undefined ||
      p.channel !== undefined ||
      p.channelMode !== undefined ||
      p.tracks !== undefined,
  );

/** What saving did: `off` when either reminders were asked for while the event's Slack is off. */
export type SaveSlackResult = "saved" | "not_found" | "off" | "unknown_track";

/** Saves an event's switches, channel names and channel modes, its tracks' too. The reminders only ever go on with Slack, and Slack going off takes them with it. */
export async function saveEventSlackSettings(eventId: string, patch: z.infer<typeof eventSlackPatchSchema>): Promise<SaveSlackResult> {
  const [current] = await db.select({ enabled: events.slackEnabled }).from(events).where(eq(events.id, eventId));
  if (!current) return "not_found";
  const enabled = patch.enabled ?? current.enabled;
  if ((patch.rsvpReminders || patch.leaderReminders) && !enabled) return "off";
  if (patch.tracks) {
    const own = new Set(
      (await db.select({ id: eventTracks.id }).from(eventTracks).where(eq(eventTracks.eventId, eventId))).map((t) => t.id),
    );
    if (patch.tracks.some((t) => !own.has(t.id))) return "unknown_track";
  }
  const rows = await db
    .update(events)
    .set({
      ...(patch.enabled !== undefined && { slackEnabled: patch.enabled }),
      ...(!enabled ? { slackRsvpReminders: false } : patch.rsvpReminders !== undefined && { slackRsvpReminders: patch.rsvpReminders }),
      ...(!enabled
        ? { slackLeaderReminders: false }
        : patch.leaderReminders !== undefined && { slackLeaderReminders: patch.leaderReminders }),
      ...(patch.channel !== undefined && { slackChannel: patch.channel }),
      ...(patch.channelMode !== undefined && { slackChannelMode: patch.channelMode }),
      updatedAt: new Date(),
    })
    .where(eq(events.id, eventId))
    .returning({ id: events.id });
  for (const t of patch.tracks ?? []) {
    if (t.channel === undefined && t.mode === undefined) continue;
    await db
      .update(eventTracks)
      .set({
        ...(t.channel !== undefined && { slackChannel: t.channel }),
        ...(t.mode !== undefined && { slackChannelMode: t.mode }),
      })
      .where(and(eq(eventTracks.id, t.id), eq(eventTracks.eventId, eventId)));
  }
  noteAudit({ target: eventId, detail: patch });
  return rows.length > 0 ? "saved" : "not_found";
}
