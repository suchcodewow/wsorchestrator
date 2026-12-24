/**
 * What each of the app's own timed jobs does when the dispatcher
 * (`dispatchTimedJobs` in `lib/timed-jobs.ts`) finds it due. Each runs the
 * same code as its Sync Now button, logged as the schedule's, so it keeps to
 * the same rules: the Google Meetings and Slack syncs are dry runs while they
 * are not live, and with the test group on they work on the group's invites
 * and channels and leave the real cohort's alone. `test/unit/timed-jobs.test.ts`
 * holds each run to its button's code.
 *
 * A run answers as its button's route does; `runTimedJob` records a non-2xx
 * answer as a failure, and `{ skipped: reason }` as a skip.
 */

import { runDueCustomJobs } from "@/lib/events/custom-jobs/jobs";
import "server-only";

import { NextResponse } from "next/server";
import { scheduledStep } from "@/lib/canary-wire/pull";
import { runSlackSync } from "@/lib/cohorts/slack-sync";
import { STATUS_FOR, syncHibobEmployees } from "@/lib/evals/hibob";
import { syncWorkdayEmployees } from "@/lib/evals/workday";
import { runMeetingSync, SYNC_STATUS_FOR } from "@/lib/evals/meeting-sync";
import { runAllEventMeetings } from "@/lib/events/meetings";
import { runActiveBootcampMeetings } from "@/lib/scheduler/bootcamp-meetings";
import { runEventLeaderReminders } from "@/lib/events/leader-reminders";
import { runEventRsvpReminders } from "@/lib/events/rsvp-reminders";
import { runEventWrapupReminders } from "@/lib/events/wrapup-reminders";
import { REMINDER_STATUS_FOR, runDiagnosticReminders } from "@/lib/iris/reminders";
import { runTeamReplies } from "@/lib/val/dispatch";
import { runWeeklyDigest } from "@/lib/weekly-digest";

export type TimedJobContext = {
  /** The app's own URL, for links a run sends out. */
  appUrl: string;
  /** When the run must stop by, leaving time to record it and answer. */
  deadline: number;
};

export type TimedJobRun = {
  run: (ctx: TimedJobContext) => Promise<Response>;
  /** A success body as the detail shown on the Timed Jobs tab. */
  describe: (body: Record<string, unknown>) => string | null;
};

export const TIMED_JOB_RUNS: Record<string, TimedJobRun> = {
  /**
   * The HiBob sync, with the Workday sync beside it (read only, and its
   * failure is logged on Admin Settings → Workday without failing the job),
   * then the cohort Slack sync: the channels, which skip
   * themselves when no bootcamp is active, then the day's intake form
   * reminders, which skip themselves while the daily reminder is off. The
   * Slack sync's failure is logged on Scheduler → Active bootcamp → Slack and does not
   * fail the job: the HiBob sync it follows went through.
   */
  "hibob-sync": {
    async run({ appUrl, deadline }) {
      const result = await syncHibobEmployees("schedule", null);
      // Workday is not yet read by anything, so it neither waits on HiBob nor fails the job; its log says how it went.
      await syncWorkdayEmployees("schedule", null).catch(() => null);
      if (!result.ok) {
        return NextResponse.json({ error: result.error, detail: result.detail }, { status: STATUS_FOR[result.error] });
      }
      const slack = await runSlackSync("schedule", null, deadline, { scope: "all", appUrl }).catch((err: unknown) => ({
        ok: false as const,
        runId: null,
        error: "failed",
        detail: err instanceof Error ? err.message : String(err),
      }));
      return NextResponse.json({ count: result.count, skipped: result.skipped, slack });
    },
    describe: (body) => (typeof body.count === "number" ? `${body.count} employees synced` : null),
  },

  /**
   * Sync Now on eVals Settings → Google Meetings, without preview, then each
   * event's and the active bootcamp's Meetings tab sync; the events' failure is logged on their tabs and
   * does not fail the job.
   */
  "google-meetings-sync": {
    async run({ deadline }) {
      const result = await runMeetingSync("schedule", null, deadline);
      const eventMeetings = await runAllEventMeetings(deadline).catch((err: unknown) => ({
        error: err instanceof Error ? err.message : String(err),
      }));
      const bootcampMeetings = await runActiveBootcampMeetings(deadline).catch((err: unknown) => ({
        error: err instanceof Error ? err.message : String(err),
      }));
      if (!result.ok) {
        return NextResponse.json(
          { error: result.error, detail: result.detail, runId: result.runId },
          { status: SYNC_STATUS_FOR[result.error] },
        );
      }
      return NextResponse.json({ ...result, eventMeetings, bootcampMeetings });
    },
    describe: (body) => {
      if (typeof body.invited !== "number" || typeof body.removed !== "number") return null;
      const summary = `${body.invited} invited, ${body.removed} removed`;
      return body.dryRun === true ? `Dry run: ${summary}` : summary;
    },
  },

  /** Each event's Daily RSVP Reminders, on its Slack tab; a dry run while the Slack sync is. */
  "custom-jobs": {
    async run({ appUrl, deadline }) {
      const pass = await runDueCustomJobs(new Date(), deadline, appUrl);
      if (pass.due === 0 && pass.note === null) return NextResponse.json({ skipped: "No custom job was due" });
      return NextResponse.json(pass);
    },
    describe: (body) => (typeof body.ran === "number" ? `${body.ran} custom jobs run, ${body.failed} failed` : null),
  },
  "event-rsvp-reminders": {
    async run({ appUrl, deadline }) {
      const result = await runEventRsvpReminders(deadline, appUrl);
      // Daily Leader Reminders go out on the same tick, after the RSVP reminders.
      const leaders = await runEventLeaderReminders(deadline, appUrl);
      // And the wrap-up reminders, to the administrators of an event whose tracks are all over but which is still active.
      const wrapup = await runEventWrapupReminders(deadline, appUrl);
      if (
        result.events === 0 &&
        result.note === null &&
        leaders.events === 0 &&
        leaders.note === null &&
        wrapup.events === 0 &&
        wrapup.note === null
      )
        return NextResponse.json({ skipped: "No event had reminders due" });
      return NextResponse.json({ ...result, leaders, wrapup });
    },
    describe: (body) => {
      if (typeof body.messaged !== "number") return null;
      let summary = `${body.messaged} reminded, ${body.notInSlack} not in Slack, ${body.failed} failed`;
      const leaders = body.leaders as { messaged?: unknown } | undefined;
      if (leaders && typeof leaders.messaged === "number" && leaders.messaged > 0) summary += `; ${leaders.messaged} leaders reminded`;
      const wrapup = body.wrapup as { messaged?: unknown } | undefined;
      if (wrapup && typeof wrapup.messaged === "number" && wrapup.messaged > 0) summary += `; ${wrapup.messaged} wrap-up reminders`;
      return body.dryRun === true ? `Dry run: ${summary}` : summary;
    },
  },

  /** Remind Now on Diagnostic Settings → Slack, which sends once a day from the schedule and is a dry run until live. */
  "diagnostic-reminders": {
    async run({ appUrl, deadline }) {
      const result = await runDiagnosticReminders("schedule", null, deadline, { appUrl });
      if (!result.ok) {
        return NextResponse.json(
          { error: result.error, detail: result.detail, runId: result.runId },
          { status: REMINDER_STATUS_FOR[result.error] },
        );
      }
      if (result.status === "skipped") return NextResponse.json({ skipped: result.note ?? "Nothing was due", runId: result.runId });
      return NextResponse.json(result);
    },
    describe: (body) => {
      if (typeof body.messaged !== "number") return null;
      const summary = `${body.messaged} reminded, ${body.notInSlack} not in Slack, ${body.failed} failed`;
      return body.dryRun === true ? `Dry run: ${summary}` : summary;
    },
  },

  /** Val's weekly "what I did last week" message, to the person it is set up for; nothing is sent while the Slack sync is a dry run. */
  "weekly-digest": {
    async run({ deadline }) {
      const result = await runWeeklyDigest(deadline);
      if (result.dryRun) return NextResponse.json({ skipped: result.note ?? "Slack is a dry run" });
      return NextResponse.json(result);
    },
    describe: (body) =>
      typeof body.sent === "number" ? `${body.sent} sent, ${body.notInSlack} not in Slack, ${body.failed} failed` : null,
  },

  /**
   * One step of the Canary Wire's pull: work on one already running, or start
   * one if none started in the last 90 minutes. A deployment with no
   * Mindtickle tenant skips it.
   */
  "canary-wire-pull": {
    async run() {
      const { outcome, pull } = await scheduledStep();
      if (outcome === "not_configured") return NextResponse.json({ skipped: "Mindtickle is not configured" });
      return NextResponse.json({ outcome, pull });
    },
    describe: (body) => (typeof body.outcome === "string" ? `Pull ${body.outcome}` : null),
  },

  /** Replies in the Team Notifications threads, acted on as they come; skips itself while Team Notifications are off or Slack is in dry run. */
  "team-notification-replies": {
    async run({ appUrl, deadline }) {
      return NextResponse.json(await runTeamReplies(deadline, appUrl));
    },
    describe: (body) =>
      typeof body.read === "number"
        ? `${body.read} replies read, ${body.changed} changed tracks, ${body.unclear} unclear, ${body.failed} failed`
        : null,
  },
};
