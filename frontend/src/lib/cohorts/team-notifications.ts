/**
 * The cohort Slack sync's daily Team Notifications message: one post to the
 * team's channel (`TEAM_CHANNEL`) naming the current cohort's people who need
 * a track and have none, and those who have just been sent the 5th, 10th, ...
 * of the intake form's reminders without answering. Nothing is posted for a
 * day with neither, or until a Training Administrator turns Team Notifications
 * on beside the daily reminder on Scheduler → Active bootcamp → Slack; then
 * one message per 20 hours, so the scheduled runs a calendar day apart at 6 PM
 * and midnight do not both post, unless Sync Now is pressed. The sync sends it (`lib/cohorts/slack-sync.ts`) and logs it like any
 * other message; in a dry run it is logged, not sent.
 */

import "server-only";

import { and, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { EVALS_SETTINGS_KEYS, evalsSettings, slackSyncChanges, slackSyncRuns, slackTeamPosts, type TeamPostPerson } from "@/db/schema";
import { currentCohortUntracked } from "@/lib/evals/current-cohort";
import { outstandingIntake } from "@/lib/logistics/intake-reminders";
import {
  MAX_NAMES,
  isStalledMilestone,
  teamNotificationText,
  type StalledPerson,
  type UntrackedPerson,
} from "@/lib/cohorts/team-notifications-values";

async function readSetting(key: string): Promise<string | null> {
  const [row] = await db.select({ value: evalsSettings.value }).from(evalsSettings).where(eq(evalsSettings.key, key));
  return row?.value ?? null;
}

/** Whether the message is posted; off until an administrator turns it on. */
export async function getTeamNotificationsOn(): Promise<boolean> {
  return (await readSetting(EVALS_SETTINGS_KEYS.teamNotificationsOn)) === "true";
}

export async function setTeamNotificationsOn(actorId: string, on: boolean): Promise<void> {
  const value = on ? "true" : "false";
  await db
    .insert(evalsSettings)
    .values({ key: EVALS_SETTINGS_KEYS.teamNotificationsOn, value, updatedBy: actorId })
    .onConflictDoUpdate({ target: evalsSettings.key, set: { value, updatedBy: actorId, updatedAt: new Date() } });
}

/** How long after one message the next scheduled one waits, so the 6 PM and midnight runs, a New York day apart, do not both post. */
const HOURS_BETWEEN_MESSAGES = 20;

/** Whether a message went to the team in the last `HOURS_BETWEEN_MESSAGES`: the scheduled runs post at most one a day. */
export async function teamNotificationsSentToday(): Promise<boolean> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(slackTeamPosts)
    .where(gte(slackTeamPosts.postedAt, new Date(Date.now() - HOURS_BETWEEN_MESSAGES * 60 * 60_000)));
  return (row?.n ?? 0) > 0;
}

/** How many direct messages each of `emails` has been sent by a live cohort sync, reminders or the invitation alike. */
async function messagesSent(emails: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (let i = 0; i < emails.length; i += 500) {
    const rows = await db
      .select({ email: slackSyncChanges.email, n: sql<number>`count(*)::int` })
      .from(slackSyncChanges)
      .innerJoin(slackSyncRuns, eq(slackSyncRuns.id, slackSyncChanges.runId))
      .where(
        and(
          eq(slackSyncChanges.action, "messaged"),
          eq(slackSyncChanges.channelName, ""),
          eq(slackSyncRuns.dryRun, false),
          isNull(slackSyncRuns.eventId),
          inArray(slackSyncChanges.email, emails.slice(i, i + 500)),
        ),
      )
      .groupBy(slackSyncChanges.email);
    for (const r of rows) counts.set(r.email, r.n);
  }
  return counts;
}

/**
 * The two lists the message is made of, the message itself, or null while
 * neither has anyone, and everyone it shows by name, for a reply to act on.
 */
export async function teamNotification(
  link: string,
): Promise<{ untracked: number; stalled: number; text: string | null; shown: TeamPostPerson[] }> {
  const [untrackedRows, { outstanding }] = await Promise.all([currentCohortUntracked(), outstandingIntake()]);
  const sent = await messagesSent(outstanding.map((p) => p.email));
  const stalled: (StalledPerson & { email: string })[] = outstanding
    .map((p) => ({ email: p.email, fullName: p.fullName, stage: p.form, reminders: sent.get(p.email) ?? 0 }))
    .filter((p) => isStalledMilestone(p.reminders))
    .sort((a, b) => b.reminders - a.reminders || a.fullName.localeCompare(b.fullName));
  const untracked: (UntrackedPerson & { email: string })[] = untrackedRows;
  const shown: TeamPostPerson[] = [
    ...stalled.slice(0, MAX_NAMES).map((p) => ({ email: p.email, fullName: p.fullName, stage: p.stage, list: "stalled" as const })),
    ...untracked.slice(0, MAX_NAMES).map((p) => ({ email: p.email, fullName: p.fullName, stage: p.stage, list: "untracked" as const })),
  ];
  return { untracked: untracked.length, stalled: stalled.length, text: teamNotificationText(untracked, stalled, link), shown };
}

/** Keeps a posted message, so its thread's replies can act on whom it named. */
export async function recordTeamPost(channelId: string, ts: string, people: TeamPostPerson[]): Promise<void> {
  await db.insert(slackTeamPosts).values({ channelId, ts, people }).onConflictDoNothing();
}
