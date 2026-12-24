/**
 * Every timed job, for the Timed Jobs tab. Pure, so the page, the API
 * reference and the unit test can all read it.
 *
 * Two kinds. The Cloud Run jobs (reaper, scheduler) have a Cloud Scheduler
 * job each, so their schedule is the one in `infra/admin/scheduler.tf` and
 * `test/unit/timed-jobs.test.ts` fails when the two disagree. The app's own
 * jobs are started by its dispatcher (`lib/timed-jobs.ts`), which Cloud
 * Scheduler's `timed-jobs-tick` calls every five minutes; their schedule here
 * is only the default, which an administrator can change on the tab.
 */

export type TimedJobDef = {
  key: string;
  name: string;
  /** What the job does, in a sentence. */
  summary: string;
  /**
   * `dispatcher` for the app's own jobs, whose schedule is kept in the
   * database and can be changed; `cloud-scheduler` for one Terraform fixes;
   * `runner-tick` for one the runner runs on another job's Cloud Scheduler
   * tick, less often than the tick fires (it keeps its own cadence by when it
   * last started), so its schedule is fixed too.
   */
  via: "dispatcher" | "cloud-scheduler" | "runner-tick";
  /** The cron expression: scheduler.tf's exactly, or the dispatcher's default. */
  cron: string;
  /** IANA zone the cron is read in. */
  timeZone: string;
  /** The default schedule in words. */
  schedule: string;
  /** The Cloud Scheduler job that calls it, or the dispatcher's tick. */
  resource: string;
  /** What switching it off costs, shown beside the switch while it is off. */
  offWarning?: string;
};

/** The Cloud Scheduler job that calls the dispatcher. */
export const TICK_RESOURCE = "timed-jobs-tick";

export const TIMED_JOBS: readonly TimedJobDef[] = [
  {
    key: "reaper",
    name: "Reaper",
    summary: "Destroys expired workshop runs and rewrites deployed secrets.",
    cron: "*/5 * * * *",
    timeZone: "UTC",
    schedule: "Every 5 minutes",
    via: "cloud-scheduler",
    resource: "tf-reaper-trigger",
    offWarning: "Expired workshops are not torn down while this is off, and keep costing money.",
  },
  {
    key: "scheduler",
    name: "Workshop scheduler",
    summary: "Starts provisioning for workshops whose start time is near.",
    cron: "*/5 * * * *",
    timeZone: "UTC",
    schedule: "Every 5 minutes",
    via: "cloud-scheduler",
    resource: "tf-scheduler-trigger",
    offWarning: "Scheduled workshops are not started while this is off, so they are not ready on time.",
  },
  {
    key: "routine-checks",
    name: "Routine checks",
    summary:
      "Tests every credential, quota and leftover a workshop build depends on, read-only, and alerts val-admin-team in Slack when one stops working or recovers.",
    cron: "0 * * * *",
    timeZone: "UTC",
    schedule: "Hourly, on the workshop scheduler's tick",
    via: "runner-tick",
    resource: "tf-scheduler-trigger",
    offWarning: "A credential that stops working is not noticed until a workshop build fails on it.",
  },
  {
    key: "hibob-sync",
    name: "HiBob sync",
    summary:
      "Syncs employees from HiBob and, beside it, Workday, then the cohort Slack channels, then sends the day's intake form reminders.",
    cron: "0 3 * * *",
    timeZone: "America/New_York",
    schedule: "Daily at 3:00 AM Eastern",
    via: "dispatcher",
    resource: TICK_RESOURCE,
  },
  {
    key: "event-rsvp-reminders",
    name: "Event RSVP reminders",
    summary:
      "Sends everyone on the roster of an event with Daily RSVP Reminders on, required or optional, who has not RSVP'd a Slack message with a link to it, then each Leader Choice leader of an event with Daily Leader Reminders on who has anyone still to decide; a dry run while the Slack sync is.",
    cron: "0 9 * * *",
    timeZone: "America/New_York",
    schedule: "Daily at 9:00 AM Eastern",
    via: "dispatcher",
    resource: TICK_RESOURCE,
  },
  {
    key: "custom-jobs",
    name: "Custom jobs",
    summary:
      "Starts each event's Custom jobs that have come due, for the events that are active, each on its own schedule; a job's failure is sent to the event's administrators.",
    cron: "*/5 * * * *",
    timeZone: "UTC",
    schedule: "Every 5 minutes",
    via: "dispatcher",
    resource: TICK_RESOURCE,
  },
  {
    key: "google-meetings-sync",
    name: "Google Meetings sync",
    summary:
      "Reads the Revenue Enablement calendar and Zoom attendance, then invites the cohort to its meetings, then makes each event's Google meetings on the GTM calendar for the events with Meetings on, and the active bootcamp's on the Revenue Enablement calendar when its Meetings tab is on.",
    cron: "0 4 * * *",
    timeZone: "America/New_York",
    schedule: "Daily at 4:00 AM Eastern",
    via: "dispatcher",
    resource: TICK_RESOURCE,
  },
  {
    key: "diagnostic-reminders",
    name: "Diagnostic reminders",
    summary:
      "Sends each Diagnostic Participant with tests left a Slack message with where they stand; a dry run until it is put live on Diagnostic Settings → Slack.",
    cron: "0 10 * * *",
    timeZone: "America/New_York",
    schedule: "Daily at 10:00 AM Eastern",
    via: "dispatcher",
    resource: TICK_RESOURCE,
  },
  {
    key: "canary-wire-pull",
    name: "Canary Wire pull",
    summary:
      "Pulls completions from Mindtickle, a step at a time: a pull takes three or four runs five minutes apart, so a schedule needs a burst like the default's.",
    cron: "0,5,10,15,20,25,30 */2 * * *",
    timeZone: "America/New_York",
    schedule: "Every 5 minutes for the first half hour of every second hour, Eastern",
    via: "dispatcher",
    resource: TICK_RESOURCE,
  },
  {
    key: "team-notification-replies",
    name: "Team Notifications replies",
    summary:
      "Catches any reply tagging the app in the last week's Team Notifications threads that Slack did not deliver at once, and sets the track a Training administrator asks for there, answering in the thread. Reads nothing while Team Notifications are off or Slack is in dry run.",
    cron: "*/5 * * * *",
    timeZone: "UTC",
    schedule: "Every 5 minutes",
    via: "dispatcher",
    resource: TICK_RESOURCE,
    offWarning: "A reply Slack fails to deliver at once goes unanswered while this is off.",
  },
  {
    key: "weekly-digest",
    name: "Weekly digest",
    summary:
      'Sends Val\'s "what I did last week" message, one sentence for each area (HiBob, Slack, meetings, events, anything failing), as a direct message to the one person it is set up for, for now; a dry run while the Slack sync is.',
    cron: "0 8 * * 1",
    timeZone: "America/New_York",
    schedule: "Mondays at 8:00 AM Eastern",
    via: "dispatcher",
    resource: TICK_RESOURCE,
  },
];

export function timedJobDef(key: string): TimedJobDef | undefined {
  return TIMED_JOBS.find((job) => job.key === key);
}
