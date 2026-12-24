/**
 * An event's wrap-up reminder. When every track of an active event has ended
 * and it is still marked Active, each Events Administrator, the Admin-level
 * staff named on it and whoever created it is sent a direct message from Val,
 * once a day, asking them to mark it Inactive so the app stops managing it.
 *
 * It runs on the `event-rsvp-reminders` timed job and follows the event Slack
 * sync's mode: in dry run it only counts whom it would message. Each event is
 * claimed for the America/New_York day before it sends, so a retried tick
 * messages no one twice.
 */

import "server-only";

import { and, eq, isNull, lt, ne, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { additionalStaff, events, users } from "@/db/schema";
import { getSlackSyncLive, isFatal, resolveSlackUsers } from "@/lib/cohorts/slack-sync";
import { endDate } from "@/lib/events/events";
import { wrapupReminderText } from "@/lib/events/wrapup-reminder-values";
import { easternDay } from "@/lib/events/rsvp-reminders";
import { SlackError, SlackOutOfTime, slackClient, slackToken } from "@/lib/slack";
import { SLACK_DM_SCOPES, getSlackInstallation } from "@/lib/slack-app";

export type WrapupReminderResult = {
  /** Events that were due a reminder today. */
  events: number;
  messaged: number;
  notInSlack: number;
  failed: number;
  dryRun: boolean;
  note: string | null;
};

/** Who is told about one event: Events Administrators and platform administrators, its Admin staff and its creator, lowercased. */
export async function recipientsOf(eventId: string, createdBy: string | null): Promise<string[]> {
  const [admins, staff, creator] = await Promise.all([
    db
      .select({ email: users.email })
      .from(users)
      .where(or(eq(users.eventsRole, "administrator"), eq(users.isPlatformAdmin, true)))
      .limit(100),
    db
      .select({ email: additionalStaff.email })
      .from(additionalStaff)
      .where(and(eq(additionalStaff.eventId, eventId), eq(additionalStaff.level, "admin")))
      .limit(100),
    createdBy ? db.select({ email: users.email }).from(users).where(eq(users.id, createdBy)) : Promise.resolve([]),
  ]);
  const all = [...admins, ...staff, ...creator].flatMap((r) => (r.email ? [r.email.toLowerCase()] : []));
  return [...new Set(all)];
}

/** One run over every active event whose tracks have all ended. `deadline` is when it must stop by, as `Date.now()` counts. */
export async function runEventWrapupReminders(deadline: number, appUrl: string): Promise<WrapupReminderResult> {
  const result: WrapupReminderResult = { events: 0, messaged: 0, notInSlack: 0, failed: 0, dryRun: false, note: null };
  const today = easternDay();
  const live = await getSlackSyncLive();
  const token = await slackToken();
  result.dryRun = !live || !token;
  if (live && !token) {
    result.note = "Slack is not connected, so nothing was sent.";
    return result;
  }
  if (token && live) {
    const installation = await getSlackInstallation();
    const missing = installation?.readable ? SLACK_DM_SCOPES.filter((s) => !installation.scopes.includes(s)) : [];
    if (missing.length > 0) {
      result.dryRun = true;
      result.note = `The Slack app is missing ${missing.join(", ")}, so nothing was sent. Add it again on Scheduler → Active bootcamp → Slack.`;
      return result;
    }
  }

  const due = await db
    .select({ id: events.id, name: events.name, createdBy: events.createdBy })
    .from(events)
    .where(
      and(
        eq(events.status, "active"),
        sql`exists (select 1 from event_tracks t where t.event_id = ${events.id})`,
        lt(endDate, today),
        or(isNull(events.slackWrapupRemindedOn), ne(events.slackWrapupRemindedOn, today)),
      ),
    )
    .orderBy(events.startDate, events.id)
    .limit(100);

  const slack = token ? slackClient(token, deadline) : null;
  try {
    if (slack) await slack.call("auth.test", {});
    for (const event of due) {
      // A dry run claims nothing, so it can be repeated; a live one claims the day in one statement, so two runs cannot both send.
      if (!result.dryRun) {
        const claimed = await db
          .update(events)
          .set({ slackWrapupRemindedOn: today })
          .where(and(eq(events.id, event.id), or(isNull(events.slackWrapupRemindedOn), ne(events.slackWrapupRemindedOn, today))))
          .returning({ id: events.id });
        if (claimed.length === 0) continue;
      }
      result.events++;
      const emails = await recipientsOf(event.id, event.createdBy);
      if (emails.length === 0) continue;
      const link = `${appUrl.replace(/\/+$/, "")}/events/${event.id}`;
      const ids = slack ? await resolveSlackUsers(slack, emails) : new Map(emails.map((e) => [e, e]));
      for (const email of emails) {
        const user = ids.get(email);
        if (!user) {
          result.notInSlack++;
          continue;
        }
        if (result.dryRun || !slack) {
          result.messaged++;
          continue;
        }
        try {
          const { channel } = await slack.call<{ channel: { id: string } }>("conversations.open", { users: user });
          await slack.call("chat.postMessage", { channel: channel.id, text: wrapupReminderText(event.name, link), unfurl_links: "false" });
          result.messaged++;
        } catch (err) {
          if (!(err instanceof SlackError) || isFatal(err)) throw err;
          result.failed++;
        }
      }
    }
  } catch (err) {
    if (err instanceof SlackOutOfTime) result.note = "Ran out of time waiting on Slack; the rest are told on the next run.";
    else throw err;
  }
  return result;
}
