/**
 * Val's weekly "what I did last week" message: the week's counts from the
 * logs the app already keeps (the HiBob, Slack, Google Meetings, bootcamp and
 * event meeting syncs, Diagnostic reminders, Team Notifications, Val's
 * replies, the roster history and the audit log), written as one sentence for
 * each area (`weekly-digest-values.ts`) and sent as a direct message from Val.
 *
 * It goes only to `DIGEST_RECIPIENTS`, for now just the person who asked for
 * it; widening it to #enablement-team later is a change to that list and to
 * `postDigest`. It counts what was really done: a dry run is left out. Like
 * the reminders it follows the Slack sync's mode, so while that is a dry run
 * it sends nothing. The timed job's schedule claims each Monday once, so a
 * retried tick sends nothing twice.
 */

import "server-only";

import { sql } from "drizzle-orm";
import { db } from "@/db";
import { getSlackSyncLive, isFatal, resolveSlackUsers } from "@/lib/cohorts/slack-sync";
import { SlackError, SlackOutOfTime, slackClient, slackToken } from "@/lib/slack";
import { SLACK_DM_SCOPES, getSlackInstallation } from "@/lib/slack-app";
import { digestText, type DigestStats } from "@/lib/weekly-digest-values";

/** Who the digest goes to, by email. One person while it is being tried out. */
export const DIGEST_RECIPIENTS: readonly string[] = ["shawn.pearson@harness.io"];

const num = (row: Record<string, unknown> | undefined, key: string): number => Number(row?.[key] ?? 0);

/** What the app did in the seven days before `now`. */
export async function gatherDigestStats(now: Date): Promise<DigestStats> {
  const since = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const day = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" }).format(d);
  const one = async (query: ReturnType<typeof sql>) => (await db.execute<Record<string, unknown>>(query)).rows[0];

  const [hibob, counts, starters, leavers, slack, iris, posts, replies, cohort, bootcamp, eventMeet, roster, leader, failed] =
    await Promise.all([
      one(sql`select count(*)::int syncs from hibob_sync_runs where status = 'succeeded' and started_at > ${since}`),
      one(sql`select
      (select employee_count from hibob_sync_runs where status = 'succeeded' and started_at > ${since} order by started_at limit 1) as first_in,
      (select employee_count from hibob_sync_runs where status = 'succeeded' and started_at <= ${since} order by started_at desc limit 1) as before,
      (select employee_count from hibob_sync_runs where status = 'succeeded' order by started_at desc limit 1) as now`),
      one(sql`select count(*)::int n from employees where active and start_date >= (${since}::date) and start_date <= (${now}::date)`),
      one(
        sql`select count(*)::int n from event_roster_changes where cause = 'hibob' and at > ${since} and summary like 'Removed: left the company%'`,
      ),
      one(sql`select count(*)::int syncs, coalesce(sum(invited),0)::int invited, coalesce(sum(removed),0)::int removed, coalesce(sum(messaged),0)::int messaged
              from slack_sync_runs where not dry_run and started_at > ${since}`),
      one(sql`select coalesce(sum(messaged),0)::int messaged from iris_reminder_runs where not dry_run and started_at > ${since}`),
      one(sql`select count(*)::int n from slack_team_posts where posted_at > ${since}`),
      one(sql`select count(*)::int n from val_messages where status = 'answered' and at > ${since}`),
      one(sql`select count(*)::int syncs, coalesce(sum(invited),0)::int invited, coalesce(sum(removed),0)::int removed
              from meeting_sync_runs where not dry_run and started_at > ${since}`),
      one(sql`select count(*)::int syncs, coalesce(sum(created),0)::int created, coalesce(sum(invited),0)::int invited, coalesce(sum(removed),0)::int removed
              from bootcamp_meeting_runs where not dry_run and started_at > ${since}`),
      one(sql`select coalesce(sum(created),0)::int created, coalesce(sum(invited),0)::int invited, coalesce(sum(removed),0)::int removed
              from event_meeting_runs where not dry_run and started_at > ${since}`),
      one(sql`select count(*)::int n from event_roster_changes where at > ${since}`),
      one(
        sql`select count(*)::int n from audit_events where at > ${since} and action = 'PUT /api/events/{id}/leader-choice' and outcome::text = 'succeeded'`,
      ),
      one(sql`select count(*)::int n, (select left(detail, 160) from meeting_sync_changes where action = 'failed' and at > ${since} and detail is not null
                                      group by detail order by count(*) desc limit 1) as top
              from meeting_sync_changes where action = 'failed' and at > ${since}`),
    ]);

  return {
    from: day(since),
    to: day(now),
    hibob: {
      syncs: num(hibob, "syncs"),
      headcountBefore: (counts?.before ?? counts?.first_in ?? null) as number | null,
      headcountNow: (counts?.now ?? null) as number | null,
      starters: num(starters, "n"),
      leavers: num(leavers, "n"),
    },
    slack: {
      channelSyncs: num(slack, "syncs"),
      invited: num(slack, "invited"),
      removed: num(slack, "removed"),
      messages: num(slack, "messaged") + num(iris, "messaged") + num(posts, "n") + num(replies, "n"),
    },
    meetings: {
      cohortSyncs: num(cohort, "syncs"),
      cohortInvited: num(cohort, "invited"),
      cohortRemoved: num(cohort, "removed"),
      bootcampSyncs: num(bootcamp, "syncs"),
      bootcampCreated: num(bootcamp, "created"),
      bootcampInvited: num(bootcamp, "invited"),
      bootcampRemoved: num(bootcamp, "removed"),
      eventCreated: num(eventMeet, "created"),
      eventInvited: num(eventMeet, "invited"),
      eventRemoved: num(eventMeet, "removed"),
    },
    events: { rosterChanges: num(roster, "n"), leaderChoiceSaves: num(leader, "n") },
    failures: { count: num(failed, "n"), topReason: (failed?.top as string | null) ?? null },
  };
}

export type WeeklyDigestResult = { sent: number; notInSlack: number; failed: number; dryRun: boolean; note: string | null };

/** One run: gathers the week and messages each of `DIGEST_RECIPIENTS`. `deadline` is when it must stop by, as `Date.now()` counts. */
export async function runWeeklyDigest(deadline: number, now = new Date()): Promise<WeeklyDigestResult> {
  const result: WeeklyDigestResult = { sent: 0, notInSlack: 0, failed: 0, dryRun: false, note: null };
  const live = await getSlackSyncLive();
  const token = await slackToken();
  if (!live || !token) {
    result.dryRun = true;
    result.note = !token ? "Slack is not connected, so nothing was sent." : "The Slack sync is a dry run, so nothing was sent.";
    return result;
  }
  const installation = await getSlackInstallation();
  const missing = installation?.readable ? SLACK_DM_SCOPES.filter((s) => !installation.scopes.includes(s)) : [];
  if (missing.length > 0) {
    result.dryRun = true;
    result.note = `The Slack app is missing ${missing.join(", ")}, so nothing was sent. Add it again on Scheduler → Active bootcamp → Slack.`;
    return result;
  }

  const text = digestText(await gatherDigestStats(now));
  const slack = slackClient(token, deadline);
  try {
    const ids = await resolveSlackUsers(slack, [...DIGEST_RECIPIENTS]);
    for (const email of DIGEST_RECIPIENTS) {
      const user = ids.get(email);
      if (!user) {
        result.notInSlack++;
        continue;
      }
      try {
        const { channel } = await slack.call<{ channel: { id: string } }>("conversations.open", { users: user });
        await slack.call("chat.postMessage", { channel: channel.id, text, unfurl_links: "false" });
        result.sent++;
      } catch (err) {
        if (!(err instanceof SlackError) || isFatal(err)) throw err;
        result.failed++;
      }
    }
  } catch (err) {
    if (err instanceof SlackOutOfTime) result.note = "Ran out of time waiting on Slack, so the digest was not sent.";
    else throw err;
  }
  return result;
}
