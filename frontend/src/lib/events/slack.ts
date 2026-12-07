/**
 * An event's Slack tab: its switch, off until someone at Edit turns it on,
 * and its channel's name, blank for the one made from the event's own name.
 * Sync now and Preview are `runEventSlackSync`; the runs are kept with the
 * cohort sync's (`slack-sync.ts`), marked with the event.
 */

import "server-only";

import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { events } from "@/db/schema";
import { noteAudit } from "@/lib/audit-context";
import { getSlackSyncLive, slackSyncInProgress } from "@/lib/cohorts/slack-sync";
import { CHANNEL_NAME, eventChannelName } from "@/lib/events/slack-values";
import { slackToken } from "@/lib/slack";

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
    })
    .from(events)
    .where(eq(events.id, eventId));
  if (!event) return null;
  const [live, token, running] = await Promise.all([getSlackSyncLive(), slackToken(), slackSyncInProgress(eventId)]);
  return {
    enabled: event.enabled,
    rsvpReminders: event.reminders,
    leaderReminders: event.leaderReminders,
    channel: event.channel,
    defaultChannel: eventChannelName(event.name),
    live,
    connected: Boolean(token),
    running,
  };
}

export const eventSlackPatchSchema = z
  .object({
    enabled: z.boolean().optional(),
    /** Daily RSVP reminders; only while Slack is on, and turning Slack off turns them off. */
    rsvpReminders: z.boolean().optional(),
    /** Daily Leader Choice reminders; only while Slack is on, and turning Slack off turns them off. */
    leaderReminders: z.boolean().optional(),
    /** Lowercase letters, digits, hyphens and underscores, as Slack takes; blank for the one made from the event's name. */
    channel: z
      .string()
      .trim()
      .toLowerCase()
      .refine((c) => c === "" || CHANNEL_NAME.test(c), "a Slack channel name: lowercase letters, digits, hyphens and underscores")
      .optional(),
  })
  .strict()
  .refine((p) => p.enabled !== undefined || p.rsvpReminders !== undefined || p.leaderReminders !== undefined || p.channel !== undefined);

/** What saving did: `off` when either reminders were asked for while the event's Slack is off. */
export type SaveSlackResult = "saved" | "not_found" | "off";

/** Saves an event's switches or channel name. The reminders only ever go on with Slack, and Slack going off takes them with it. */
export async function saveEventSlackSettings(eventId: string, patch: z.infer<typeof eventSlackPatchSchema>): Promise<SaveSlackResult> {
  const [current] = await db.select({ enabled: events.slackEnabled }).from(events).where(eq(events.id, eventId));
  if (!current) return "not_found";
  const enabled = patch.enabled ?? current.enabled;
  if ((patch.rsvpReminders || patch.leaderReminders) && !enabled) return "off";
  const rows = await db
    .update(events)
    .set({
      ...(patch.enabled !== undefined && { slackEnabled: patch.enabled }),
      ...(!enabled ? { slackRsvpReminders: false } : patch.rsvpReminders !== undefined && { slackRsvpReminders: patch.rsvpReminders }),
      ...(!enabled
        ? { slackLeaderReminders: false }
        : patch.leaderReminders !== undefined && { slackLeaderReminders: patch.leaderReminders }),
      ...(patch.channel !== undefined && { slackChannel: patch.channel }),
      updatedAt: new Date(),
    })
    .where(eq(events.id, eventId))
    .returning({ id: events.id });
  noteAudit({ target: eventId, detail: patch });
  return rows.length > 0 ? "saved" : "not_found";
}
