/**
 * An event's Daily RSVP Reminders. For each active event with its Slack and
 * its reminders on and its RSVP open, everyone on the roster who has not
 * answered it, required or optional, is sent a direct message with a link to
 * the RSVP. Someone on the roster is not asked once they answer, are
 * excluded, or have left.
 *
 * It runs on the `event-rsvp-reminders` timed job, once a day. It follows the
 * event Slack sync's mode: while that is in dry run it only logs whom it would
 * message and sends nothing. Each event is claimed for the America/New_York
 * day before it sends, so a retried tick messages no one twice.
 *
 * Slack is the same bot the cohort sync uses (`lib/slack.ts`), and people are
 * found in it by their address on the employee list (`resolveSlackUsers`).
 */

import "server-only";

import { and, eq, isNull, ne, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { employees, eventRoster, eventRsvpResponses, events } from "@/db/schema";
import { getSlackSyncLive, isFatal, resolveSlackUsers } from "@/lib/cohorts/slack-sync";
import { SlackError, SlackOutOfTime, slackClient, slackToken } from "@/lib/slack";
import { SLACK_DM_SCOPES, getSlackInstallation } from "@/lib/slack-app";

/** More people than this on one event are not reminded in one run; the rest are, the next day. */
const MAX_PEOPLE = 2_000;

/** Today in America/New_York, `YYYY-MM-DD`: the day the timed job's schedule is set in. */
export function easternDay(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now);
}

/** The direct message, in Slack's mrkdwn, ending with a link to the RSVP. Pure, so the unit test shares it. */
export function rsvpReminderText(fullName: string, eventName: string, link: string): string {
  const first = fullName.trim().split(/\s+/)[0] ?? "";
  return [
    `${first ? `Hi ${first}, a` : "A"} reminder: you have not RSVP'd to ${eventName} yet.`,
    "",
    `<${link}|Click to complete your RSVP>`,
  ].join("\n");
}

export type RsvpDue = { email: string; fullName: string };

/** Everyone on an event's roster, required or optional, with no RSVP yet. */
export async function rsvpOutstanding(eventId: string): Promise<RsvpDue[]> {
  const rows = await db
    .select({
      email: eventRoster.email,
      fullName: sql<string>`coalesce(nullif((select e.full_name from ${employees} e where e.email = ${eventRoster.email} order by e.active desc limit 1), ''), nullif(btrim(${eventRoster.firstName} || ' ' || ${eventRoster.lastName}), ''), '')`,
    })
    .from(eventRoster)
    .where(
      and(
        eq(eventRoster.eventId, eventId),
        eq(eventRoster.excluded, false),
        eq(eventRoster.left, false),
        sql`${eventRoster.email} is not null`,
        sql`not exists (select 1 from ${eventRsvpResponses} x where x.event_id = ${eventRoster.eventId} and x.email = ${eventRoster.email})`,
      ),
    )
    .orderBy(eventRoster.email)
    .limit(MAX_PEOPLE);
  return rows.flatMap((r) => (r.email ? [{ email: r.email, fullName: r.fullName }] : []));
}

export type RsvpReminderResult = {
  /** Events with reminders on that were due a run today. */
  events: number;
  messaged: number;
  notInSlack: number;
  failed: number;
  dryRun: boolean;
  note: string | null;
};

/** One run over every event with its reminders on. `deadline` is when it must stop by, as `Date.now()` counts. */
export async function runEventRsvpReminders(deadline: number, appUrl: string): Promise<RsvpReminderResult> {
  const result: RsvpReminderResult = { events: 0, messaged: 0, notInSlack: 0, failed: 0, dryRun: false, note: null };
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
    .select({ id: events.id, name: events.name })
    .from(events)
    .where(
      and(
        eq(events.status, "active"),
        eq(events.slackEnabled, true),
        eq(events.slackRsvpReminders, true),
        eq(events.rsvpOpen, true),
        or(isNull(events.slackRsvpRemindedOn), ne(events.slackRsvpRemindedOn, today)),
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
          .set({ slackRsvpRemindedOn: today })
          .where(and(eq(events.id, event.id), or(isNull(events.slackRsvpRemindedOn), ne(events.slackRsvpRemindedOn, today))))
          .returning({ id: events.id });
        if (claimed.length === 0) continue;
      }
      const people = await rsvpOutstanding(event.id);
      result.events++;
      if (people.length === 0) continue;
      const link = `${appUrl.replace(/\/+$/, "")}/rsvp/${event.id}`;
      const ids = slack
        ? await resolveSlackUsers(
            slack,
            people.map((p) => p.email),
          )
        : new Map(people.map((p) => [p.email, p.email]));
      for (const person of people) {
        const user = ids.get(person.email);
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
          await slack.call("chat.postMessage", {
            channel: channel.id,
            text: rsvpReminderText(person.fullName, event.name, link),
            unfurl_links: "false",
          });
          result.messaged++;
        } catch (err) {
          if (!(err instanceof SlackError) || isFatal(err)) throw err;
          result.failed++;
        }
      }
    }
  } catch (err) {
    if (err instanceof SlackOutOfTime) result.note = "Ran out of time waiting on Slack; the rest are reminded on the next run.";
    else throw err;
  }
  return result;
}
