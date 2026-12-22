/**
 * The cohort Slack sync, everything the app's Slack bot does, in one logged
 * run:
 *
 * - Channels: while a bootcamp is active in the Scheduler, puts everyone on
 *   the active bootcamp's Cohort tab, and the Additional Channel Contacts, in
 *   that bootcamp's channels (see `slack-plan.ts` for which), and takes out
 *   anyone it invited who no longer belongs. Someone it did not invite is
 *   never removed, and a class's channels are left alone once its scores
 *   are released.
 * - Messages: the intake form's reminders that are due, one direct message
 *   to each person (see `lib/logistics/intake-reminders.ts` for whom, and when).
 *
 * Both run after each scheduled HiBob sync, the channels first and then the
 * reminders, and both with Sync Now on the active bootcamp's Slack tab.
 *
 * Until an administrator turns it live, every run is a dry run: it reads
 * Slack and logs what it would do and send, and to whom, but invites,
 * removes, creates and sends nothing. Preview makes any run a dry run. QA
 * shares production's Slack workspace, so QA stays in dry run, or has no
 * token at all.
 *
 * A run has a deadline. Slack's rate limits can make a first run, which looks
 * up every email, take longer than a request may; it then stops, marked
 * unfinished, and the next run carries on from what it has already stored.
 */

import "server-only";

import { and, asc, desc, eq, inArray, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { employeeName } from "@/lib/employee-name";
import { db } from "@/db";
import {
  EVALS_SETTINGS_KEYS,
  bootcamps,
  evalsSettings,
  slackChannelMembers,
  slackChannels,
  slackSyncChanges,
  slackSyncRuns,
  employees,
  events,
  eventTracks,
  users,
  type SlackSyncAction,
  type SlackSyncScope,
  type SlackSyncStatus,
  type SlackSyncTrigger,
} from "@/db/schema";
import { allChannelContacts } from "@/lib/cohorts/channel-contacts";
import {
  claimIntakeRemindersToday,
  getIntakeRemindersOn,
  intakeReminderSlack,
  intakeRemindersSentToday,
  outstandingIntake,
} from "@/lib/logistics/intake-reminders";
import { getTeamNotificationsOn, recordTeamPost, teamNotification, teamNotificationsSentToday } from "@/lib/cohorts/team-notifications";
import { STALLED_EVERY_REMINDERS, TEAM_CHANNEL } from "@/lib/cohorts/team-notifications-values";
import { INTAKE_FORM_HEADINGS, intakeInviteText, intakeReminderText } from "@/lib/logistics/intake-values";
import { answeredIntake, getIntakeForm } from "@/lib/logistics/intake";
import { cohortStageOf } from "@/lib/evals/current-cohort";
import {
  channelAudience,
  cohortChannels,
  openChannels,
  planMembership,
  type CohortChannel,
  type CohortChannelKind,
  type CohortStage,
} from "@/lib/cohorts/slack-plan";
import { classAttendees } from "@/lib/reporting/bootcamp";
import { forgetTestArtifact, getTestGroup, outboundCohort, recordTestArtifact, testArtifacts } from "@/lib/cohorts/test-group";
import type { SlackSyncChangeSort, SlackSyncSort } from "@/lib/list-specs";
import { pageWindow, toPage, type ListQuery, type Page } from "@/lib/paging";
import { orderFor, searchAny } from "@/lib/paging-sql";
import { meetingGuestsByTrack, rosterEmails } from "@/lib/events/roster";
import { eventChannelName, type SlackChannelMode } from "@/lib/events/slack-values";
import { heldClasses } from "@/lib/scheduler/timeline";
import { nextBootcamp } from "@/lib/evals/tracks";
import { activeBootcamp } from "@/lib/scheduler/bootcamps";
import { SlackError, SlackOutOfTime, slackClient, slackToken, type SlackClient } from "@/lib/slack";

/** A run still marked running after this was cut off. */
const STALE_MS = 10 * 60_000;
/** How long an email Slack had no account for goes before it is asked about again. */
const NOT_FOUND_RETRY_MS = 24 * 60 * 60_000;
/** `conversations.invite` takes up to 1,000 users at once. */
const INVITE_BATCH = 1_000;

/* ------------------------------------------------------------------ */
/* Live or dry run                                                     */
/* ------------------------------------------------------------------ */

/** Whether the sync may change Slack; false, a dry run, until someone says otherwise. */
export async function getSlackSyncLive(): Promise<boolean> {
  const [row] = await db
    .select({ value: evalsSettings.value })
    .from(evalsSettings)
    .where(eq(evalsSettings.key, EVALS_SETTINGS_KEYS.slackSyncLive));
  return row?.value === "true";
}

export async function setSlackSyncLive(actorId: string, live: boolean): Promise<void> {
  const value = live ? "true" : "false";
  await db
    .insert(evalsSettings)
    .values({ key: EVALS_SETTINGS_KEYS.slackSyncLive, value, updatedBy: actorId })
    .onConflictDoUpdate({
      target: evalsSettings.key,
      set: { value, updatedBy: actorId, updatedAt: new Date() },
    });
}

/* ------------------------------------------------------------------ */
/* The run log                                                         */
/* ------------------------------------------------------------------ */

export type SlackSyncError = "not_configured" | "already_running" | "slack_error";

export const STATUS_FOR: Record<SlackSyncError, number> = {
  not_configured: 409,
  already_running: 409,
  slack_error: 502,
};

const LOGGED: Record<Exclude<SlackSyncError, "already_running">, string> = {
  not_configured: "Slack is not connected — add the app to Slack on Scheduler → Active bootcamp → Slack.",
  slack_error: "Slack refused the sync.",
};

async function closeStaleRuns(): Promise<void> {
  await db
    .update(slackSyncRuns)
    .set({ status: "failed", finishedAt: new Date(), error: "Did not finish — the server stopped mid-sync." })
    .where(and(eq(slackSyncRuns.status, "running"), lt(slackSyncRuns.startedAt, new Date(Date.now() - STALE_MS))));
}

/**
 * Opens a run, or null if one is already running — the partial unique index
 * allows one for the cohort, and one for each event.
 */
async function startRun(
  trigger: SlackSyncTrigger,
  actorId: string | null,
  dryRun: boolean,
  scope: SlackSyncScope,
  eventId: string | null = null,
): Promise<string | null> {
  await closeStaleRuns();
  const [run] = await db
    .insert(slackSyncRuns)
    .values({ trigger, triggeredBy: actorId, dryRun, scope, eventId })
    .onConflictDoNothing()
    .returning({ id: slackSyncRuns.id });
  return run?.id ?? null;
}

type Tally = { invited: number; removed: number; messaged: number; notInSlack: number; failures: number };

type ChangeRow = { channelName: string; action: SlackSyncAction; email?: string; detail?: string | null; at?: Date };

/** What a run has done so far, written out a channel at a time so a cut-off run still shows its work. */
class RunLog {
  readonly tally: Tally = { invited: 0, removed: 0, messaged: 0, notInSlack: 0, failures: 0 };
  private pending: ChangeRow[] = [];
  /** Each email already counted as having no Slack account, so the channels and the messages count one once. */
  private missing = new Set<string>();
  /** When the last change was noted; each is a millisecond after the one before, so the log lists them in the order they happened. */
  private lastAt = 0;
  constructor(readonly runId: string) {}

  note(row: ChangeRow): void {
    this.lastAt = Math.max(Date.now(), this.lastAt + 1);
    this.pending.push({ ...row, at: new Date(this.lastAt) });
    if (row.action === "invited") this.tally.invited++;
    else if (row.action === "removed") this.tally.removed++;
    else if (row.action === "messaged") this.tally.messaged++;
    else if (row.action === "not_in_slack" && !this.missing.has(row.email ?? "")) {
      this.missing.add(row.email ?? "");
      this.tally.notInSlack++;
    } else if (row.action === "failed") this.tally.failures++;
  }

  async flush(): Promise<void> {
    const rows = this.pending;
    this.pending = [];
    for (let i = 0; i < rows.length; i += 500) {
      await db.insert(slackSyncChanges).values(
        rows.slice(i, i + 500).map((r) => ({
          runId: this.runId,
          channelName: r.channelName,
          action: r.action,
          email: r.email ?? "",
          detail: r.detail ?? null,
          at: r.at,
        })),
      );
    }
  }
}

async function finishRun(
  runId: string,
  status: Exclude<SlackSyncStatus, "running">,
  fields: Partial<Tally> & { unfinished?: boolean; error?: string | null; bootcampId?: string | null; notes?: string[] },
): Promise<void> {
  await db
    .update(slackSyncRuns)
    .set({ status, finishedAt: new Date(), ...fields })
    .where(eq(slackSyncRuns.id, runId));
}

/* ------------------------------------------------------------------ */
/* Slack lookups                                                       */
/* ------------------------------------------------------------------ */

/**
 * Each email's Slack user id, or null for one Slack has no active account for,
 * or that no employee has: anyone the app reaches in Slack is in HiBob.
 * Read from `employees.slack_user_id` where it can be, asking Slack only for
 * the rest; each answer is stored as it comes, so a run cut off part-way keeps
 * its progress. The intake reminders (`lib/logistics/intake-reminders.ts`)
 * find people by it too.
 */
export async function resolveSlackUsers(slack: SlackClient, emails: string[]): Promise<Map<string, string | null>> {
  const known = new Map<string, { id: string | null; at: Date | null }>();
  for (let i = 0; i < emails.length; i += 500) {
    const rows = await db
      .select({ email: employees.email, slackUserId: employees.slackUserId, lookedUpAt: employees.slackLookedUpAt })
      .from(employees)
      .where(inArray(employees.email, emails.slice(i, i + 500)));
    for (const r of rows) known.set(r.email, { id: r.slackUserId, at: r.lookedUpAt });
  }

  const retryBefore = Date.now() - NOT_FOUND_RETRY_MS;
  const ids = new Map<string, string | null>();
  for (const email of emails) {
    const cached = known.get(email);
    if (!cached) {
      ids.set(email, null);
      continue;
    }
    if (cached.at && (cached.id || cached.at.getTime() > retryBefore)) {
      ids.set(email, cached.id);
      continue;
    }
    let id: string | null;
    try {
      const { user } = await slack.call<{ user: { id: string; deleted?: boolean } }>("users.lookupByEmail", { email });
      id = user.deleted ? null : user.id;
    } catch (err) {
      if (err instanceof SlackError && err.error === "users_not_found") id = null;
      else throw err;
    }
    await db.update(employees).set({ slackUserId: id, slackLookedUpAt: new Date() }).where(eq(employees.email, email));
    ids.set(email, id);
  }
  return ids;
}

type ListedChannel = { id: string; name: string; is_member?: boolean; is_archived?: boolean; is_private?: boolean };

/** The unarchived channels of `types` among `names`, by name, from one pass over the list; a private one is listed only if the app is in it. */
async function findChannels(slack: SlackClient, names: readonly string[], types = "public_channel"): Promise<Map<string, ListedChannel>> {
  const wanted = new Set(names);
  const found = new Map<string, ListedChannel>();
  let cursor = "";
  do {
    const page = await slack.call<{ channels: ListedChannel[]; response_metadata?: { next_cursor?: string } }>("conversations.list", {
      types,
      exclude_archived: "true",
      limit: "1000",
      ...(cursor ? { cursor } : {}),
    });
    for (const ch of page.channels) if (wanted.has(ch.name)) found.set(ch.name, ch);
    cursor = page.response_metadata?.next_cursor ?? "";
  } while (cursor && found.size < wanted.size);
  return found;
}

const wrongVisibility = (isPrivate: boolean) =>
  `The channel already exists as a ${isPrivate ? "private" : "public"} channel, which the app cannot change; choose another name.`;

/** Everyone in a channel, by Slack user id. */
export async function channelMembers(slack: SlackClient, channelId: string): Promise<Set<string>> {
  const members = new Set<string>();
  let cursor = "";
  do {
    const page = await slack.call<{ members: string[]; response_metadata?: { next_cursor?: string } }>("conversations.members", {
      channel: channelId,
      limit: "1000",
      ...(cursor ? { cursor } : {}),
    });
    for (const m of page.members) members.add(m);
    cursor = page.response_metadata?.next_cursor ?? "";
  } while (cursor);
  return members;
}

/**
 * Each channel's id, the bot in it: the stored id while Slack still has it
 * unarchived, else the channel of that name, else a new one. In a dry run
 * nothing is created or joined, and a channel still to be created has a null
 * id. A channel Slack refuses is logged and left out. A channel with
 * `private` is made private, and found among the private channels the app is
 * in; one that already exists with the other visibility is logged and left
 * out, since an app cannot change it.
 */
async function ensureChannels(
  slack: SlackClient,
  channels: readonly (Pick<CohortChannel, "name"> & { private?: boolean })[],
  dryRun: boolean,
  log: RunLog,
): Promise<Map<string, string | null>> {
  const names = channels.map((c) => c.name);
  const privateNames = new Set(channels.filter((c) => c.private).map((c) => c.name));
  const stored = new Map((await db.select().from(slackChannels).where(inArray(slackChannels.name, names))).map((r) => [r.name, r]));

  const ids = new Map<string, string | null>();
  const isMember = new Map<string, boolean>();
  const toFind: string[] = [];

  for (const name of names) {
    const row = stored.get(name);
    if (!row) {
      toFind.push(name);
      continue;
    }
    try {
      const { channel } = await slack.call<{ channel: ListedChannel }>("conversations.info", {
        channel: row.slackChannelId,
      });
      if (channel.is_archived) throw new SlackError("conversations.info", "is_archived");
      if (channel.is_private !== undefined && channel.is_private !== privateNames.has(name)) {
        log.note({ channelName: name, action: "failed", detail: wrongVisibility(channel.is_private) });
        continue;
      }
      ids.set(name, channel.id);
      isMember.set(name, channel.is_member ?? false);
    } catch (err) {
      if (!(err instanceof SlackError) || !["channel_not_found", "is_archived"].includes(err.error)) throw err;
      // Deleted or archived since: find, or make, another of that name.
      await db.delete(slackChannels).where(eq(slackChannels.name, name));
      toFind.push(name);
    }
  }

  // Creating first saves listing the whole workspace when the name is free.
  const toList: string[] = [];
  for (const name of toFind) {
    if (dryRun) {
      toList.push(name);
      continue;
    }
    try {
      const { channel } = await slack.call<{ channel: ListedChannel }>("conversations.create", {
        name,
        is_private: privateNames.has(name) ? "true" : "false",
      });
      await db.insert(slackChannels).values({ name, slackChannelId: channel.id, created: true }).onConflictDoNothing();
      log.note({ channelName: name, action: "created" });
      ids.set(name, channel.id);
      isMember.set(name, true);
    } catch (err) {
      if (err instanceof SlackError && err.error === "name_taken") toList.push(name);
      else if (err instanceof SlackError && !isFatal(err)) log.note({ channelName: name, action: "failed", detail: err.error });
      else throw err;
    }
  }

  if (toList.length > 0) {
    const publicNames = toList.filter((n) => !privateNames.has(n));
    const privateOnes = toList.filter((n) => privateNames.has(n));
    const found = new Map<string, ListedChannel>();
    if (publicNames.length > 0) for (const [n, ch] of await findChannels(slack, publicNames)) found.set(n, ch);
    if (privateOnes.length > 0) for (const [n, ch] of await findChannels(slack, privateOnes, "private_channel")) found.set(n, ch);
    for (const name of toList) {
      const ch = found.get(name);
      if (ch) {
        await db.insert(slackChannels).values({ name, slackChannelId: ch.id }).onConflictDoNothing();
        ids.set(name, ch.id);
        isMember.set(name, ch.is_member ?? false);
      } else if (dryRun) {
        log.note({ channelName: name, action: "created" });
        ids.set(name, null);
      } else {
        // Taken, yet not among the unarchived channels of its kind that the app can see.
        log.note({
          channelName: name,
          action: "failed",
          detail: privateNames.has(name)
            ? "A public channel, or a private one the app is not in, or an archived one, already has this name; rename it, or choose another name."
            : "A private or archived channel already has this name; rename it, or make it public and unarchive it.",
        });
      }
    }
  }

  for (const [name, id] of ids) {
    if (!id || isMember.get(name)) continue;
    if (dryRun) {
      log.note({ channelName: name, action: "joined" });
      continue;
    }
    try {
      await slack.call("conversations.join", { channel: id });
      log.note({ channelName: name, action: "joined" });
    } catch (err) {
      if (!(err instanceof SlackError) || isFatal(err)) throw err;
      log.note({ channelName: name, action: "failed", detail: `Could not join: ${err.error}` });
      ids.delete(name);
    }
  }
  return ids;
}

/** Errors that would fail every call alike, so the whole run stops rather than logging one per person. */
export function isFatal(err: SlackError): boolean {
  return (
    [
      "invalid_auth",
      "not_authed",
      "account_inactive",
      "token_revoked",
      "token_expired",
      "missing_scope",
      "not_allowed_token_type",
    ].includes(err.error) || err.error.startsWith("unreachable")
  );
}

/**
 * Brings one channel's membership in line, or in a dry run logs what that
 * would take. `addOnly` invites whoever is missing and removes no one, as an
 * event's channel does.
 */
async function syncChannel(
  slack: SlackClient,
  channel: Pick<CohortChannel, "name">,
  channelId: string | null,
  wanted: Map<string, string>,
  dryRun: boolean,
  log: RunLog,
  addOnly = false,
): Promise<void> {
  // A channel a dry run would create starts empty: everyone wanted would be invited.
  if (!channelId) {
    for (const email of [...wanted.values()].sort()) log.note({ channelName: channel.name, action: "invited", email });
    return;
  }

  const [members, invitedRows] = await Promise.all([
    channelMembers(slack, channelId),
    db.select().from(slackChannelMembers).where(eq(slackChannelMembers.slackChannelId, channelId)),
  ]);
  const invitedBySync = new Map(invitedRows.map((r) => [r.slackUserId, r.email]));
  const planned = planMembership({ wanted: new Set(wanted.keys()), members, invitedBySync: new Set(invitedBySync.keys()) });
  const plan = addOnly ? { ...planned, remove: [] } : planned;
  const emailOf = (id: string) => wanted.get(id) ?? invitedBySync.get(id) ?? "";

  if (dryRun) {
    for (const id of plan.invite) log.note({ channelName: channel.name, action: "invited", email: emailOf(id) });
    for (const id of plan.remove) log.note({ channelName: channel.name, action: "removed", email: emailOf(id) });
    return;
  }

  // Forgotten first, so someone who left and is invited again is remembered afresh.
  if (plan.forget.length > 0) {
    await db
      .delete(slackChannelMembers)
      .where(and(eq(slackChannelMembers.slackChannelId, channelId), inArray(slackChannelMembers.slackUserId, plan.forget)));
  }

  for (let i = 0; i < plan.invite.length; i += INVITE_BATCH) {
    const batch = plan.invite.slice(i, i + INVITE_BATCH);
    const refused = new Map<string, string>();
    try {
      await slack.call("conversations.invite", { channel: channelId, users: batch.join(","), force: "true" });
    } catch (err) {
      if (!(err instanceof SlackError) || isFatal(err)) throw err;
      // With force, Slack invites the rest and names each it refused.
      const errors = Array.isArray(err.body?.errors) ? (err.body.errors as { user?: string; error?: string }[]) : null;
      if (errors?.some((e) => e.user)) {
        for (const e of errors) if (e.user) refused.set(e.user, e.error ?? err.error);
      } else {
        for (const id of batch) refused.set(id, err.error);
      }
    }
    const invited = batch.filter((id) => !refused.has(id) || refused.get(id) === "already_in_channel");
    const newlyInvited = batch.filter((id) => !refused.has(id));
    if (newlyInvited.length > 0) {
      await db
        .insert(slackChannelMembers)
        .values(newlyInvited.map((id) => ({ slackChannelId: channelId, slackUserId: id, email: emailOf(id) })))
        .onConflictDoNothing();
    }
    for (const id of newlyInvited) log.note({ channelName: channel.name, action: "invited", email: emailOf(id) });
    for (const [id, error] of refused) {
      if (!invited.includes(id)) log.note({ channelName: channel.name, action: "failed", email: emailOf(id), detail: `Invite: ${error}` });
    }
  }

  for (const id of plan.remove) {
    try {
      await slack.call("conversations.kick", { channel: channelId, user: id });
      log.note({ channelName: channel.name, action: "removed", email: emailOf(id) });
    } catch (err) {
      if (!(err instanceof SlackError) || isFatal(err)) throw err;
      if (err.error !== "not_in_channel") {
        log.note({ channelName: channel.name, action: "failed", email: emailOf(id), detail: `Remove: ${err.error}` });
        continue;
      }
    }
    await db
      .delete(slackChannelMembers)
      .where(and(eq(slackChannelMembers.slackChannelId, channelId), eq(slackChannelMembers.slackUserId, id)));
  }
}

/* ------------------------------------------------------------------ */
/* Channels                                                            */
/* ------------------------------------------------------------------ */

/**
 * The active bootcamp's channels brought in step, or a note saying why there
 * were none to sync. With no `slack`, in a dry run with Slack not connected,
 * it cannot see who is already in a channel: every channel the sync has not
 * found or made is one to create, and everyone it should hold is one to add.
 */
/**
 * Which of `bootcampId`'s classes have their scores released, and, once its
 * Bootcamp class is, everyone scored in it, lowercased: they finished it.
 */
async function classProgress(bootcampId: string): Promise<{ released: Record<CohortStage, boolean>; finishedBootcamp: Set<string> }> {
  const [row] = await db
    .select({ btc: bootcamps.btcReleasedAt, int: bootcamps.intReleasedAt })
    .from(bootcamps)
    .where(eq(bootcamps.id, bootcampId));
  const released = { bootcamp: Boolean(row?.btc), intermediate: Boolean(row?.int) };
  const finishedBootcamp = new Set(released.bootcamp ? (await classAttendees(bootcampId, "bootcamp")).map((e) => e.toLowerCase()) : []);
  return { released, finishedBootcamp };
}

async function syncChannels(slack: SlackClient | null, runId: string, dryRun: boolean, log: RunLog): Promise<string | null> {
  const bootcamp = await activeBootcamp();
  if (!bootcamp) return "No bootcamp is active in the Scheduler, so no channels were synced.";
  await db.update(slackSyncRuns).set({ bootcampId: bootcamp.id }).where(eq(slackSyncRuns.id, runId));

  // With the test group on, its own channels and its own people; the channel contacts are real people, so none.
  const { cohort, testSuffix } = await outboundCohort();
  const { released, finishedBootcamp } = await classProgress(bootcamp.id);
  const channels = openChannels(cohortChannels(bootcamp.startDate, heldClasses(bootcamp), testSuffix), released);
  if (channels.length === 0) return "Every class of the active bootcamp is released, so its channels were left as they are.";
  const contacts = testSuffix === null ? await allChannelContacts() : [];
  if (testSuffix !== null && !dryRun) {
    for (const channel of channels) await recordTestArtifact("slack_channel", channel.name);
  }
  const audiences = new Map(channels.map((ch) => [ch.name, channelAudience(ch, cohort, contacts, finishedBootcamp)]));

  if (!slack) {
    const known = new Set(
      (
        await db
          .select({ name: slackChannels.name })
          .from(slackChannels)
          .where(
            inArray(
              slackChannels.name,
              channels.map((ch) => ch.name),
            ),
          )
      ).map((r) => r.name),
    );
    for (const channel of channels) {
      if (!known.has(channel.name)) log.note({ channelName: channel.name, action: "created" });
      for (const email of [...audiences.get(channel.name)!].sort()) log.note({ channelName: channel.name, action: "invited", email });
      await log.flush();
    }
    return null;
  }

  const everyone = [...new Set([...audiences.values()].flatMap((a) => [...a]))].sort();
  const slackIds = await resolveSlackUsers(slack, everyone);

  const missing = everyone.filter((email) => !slackIds.get(email));
  for (const email of missing) log.note({ channelName: "", action: "not_in_slack", email });
  await log.flush();

  const channelIds = await ensureChannels(slack, channels, dryRun, log);
  await log.flush();

  for (const channel of channels) {
    if (!channelIds.has(channel.name)) continue;
    const wanted = new Map<string, string>();
    for (const email of audiences.get(channel.name)!) {
      const id = slackIds.get(email);
      if (id) wanted.set(id, email);
    }
    await syncChannel(slack, channel, channelIds.get(channel.name)!, wanted, dryRun, log);
    await log.flush();
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Messages                                                            */
/* ------------------------------------------------------------------ */

/**
 * The intake form reminders that are due, one direct message each, or a
 * note saying why none were. Each message's text is logged as its detail,
 * so a dry run shows exactly what each person would be sent. None are due
 * while no bootcamp is active or scheduled to come. A live run
 * claims the day first, so no one is reminded twice in it.
 */
async function sendReminders(slack: SlackClient | null, dryRun: boolean, appUrl: string, log: RunLog): Promise<string | null> {
  if (!(await getIntakeRemindersOn())) {
    return "The daily reminder is off, so no intake form reminders were sent. Turn it on above.";
  }
  // Asking people whether they are coming is pointless with no bootcamp to come to; checked before the day is claimed.
  if (!(await nextBootcamp())) {
    return "No bootcamp is scheduled, so no intake form reminders were sent.";
  }
  const { missingScopes } = await intakeReminderSlack();
  if (missingScopes.length > 0) {
    return `Intake form reminders were not sent: the Slack app is missing ${missingScopes.join(", ")}. Add it again above to grant them.`;
  }
  const alreadySent = dryRun ? await intakeRemindersSentToday() : !(await claimIntakeRemindersToday());
  if (alreadySent) return "Today's intake form reminders have already gone out.";

  const { outstanding } = await outstandingIntake({ outbound: true });
  if (outstanding.length === 0) return "Everyone in the current cohort has answered their intake form, so no reminders were due.";

  const link = `${appUrl.replace(/\/+$/, "")}/intake`;
  // Not connected, so a dry run cannot ask who has an account: it takes it that everyone does.
  const slackIds = slack
    ? await resolveSlackUsers(
        slack,
        outstanding.map((p) => p.email),
      )
    : new Map(outstanding.map((p) => [p.email, p.email]));
  for (const person of outstanding) {
    const user = slackIds.get(person.email);
    if (!user) {
      log.note({
        channelName: "",
        action: "not_in_slack",
        email: person.email,
        detail: `Not reminded about the ${INTAKE_FORM_HEADINGS[person.form]} form`,
      });
      continue;
    }
    const text = intakeReminderText(person.fullName, person.form, link);
    if (dryRun || !slack) {
      log.note({ channelName: "", action: "messaged", email: person.email, detail: text });
      continue;
    }
    try {
      const { channel } = await slack.call<{ channel: { id: string } }>("conversations.open", { users: user });
      await slack.call("chat.postMessage", { channel: channel.id, text, unfurl_links: "false" });
      log.note({ channelName: "", action: "messaged", email: person.email, detail: text });
    } catch (err) {
      if (!(err instanceof SlackError) || isFatal(err)) throw err;
      log.note({ channelName: "", action: "failed", email: person.email, detail: `Message: ${err.error}` });
    }
  }
  await log.flush();
  return null;
}

/**
 * The Team Notifications message, posted to the team's channel once a day while
 * it is on: who needs a track and has none, and who has been reminded to RSVP
 * the 5th, 10th, ... time and still has not. Nothing is posted while the test
 * group is on, since it would name the real cohort, or on a day with no one
 * to name. See `lib/cohorts/team-notifications.ts`.
 */
async function sendTeamNotification(
  slack: SlackClient | null,
  dryRun: boolean,
  appUrl: string,
  log: RunLog,
  force: boolean,
): Promise<string | null> {
  if (!(await getTeamNotificationsOn())) {
    return `Team Notifications are off, so nothing was posted to #${TEAM_CHANNEL}. Turn them on above.`;
  }
  if ((await getTestGroup()).on) {
    return `The test group is on, so nothing was posted to #${TEAM_CHANNEL}: it would name the real cohort.`;
  }
  const { text, shown } = await teamNotification(`${appUrl.replace(/\/+$/, "")}/scheduler/active/cohort`);
  if (!text)
    return `No one needs a track, and no one has just been sent their ${STALLED_EVERY_REMINDERS}th, 10th, ... RSVP reminder, so nothing was posted to #${TEAM_CHANNEL}.`;
  // One message a day; Sync Now, pressed by a person, sends another.
  if (!force && (await teamNotificationsSentToday())) return `Today's message to #${TEAM_CHANNEL} has already gone out.`;

  if (dryRun || !slack) {
    log.note({ channelName: TEAM_CHANNEL, action: "messaged", detail: text });
    await log.flush();
    return null;
  }
  const channel = (await findChannels(slack, [TEAM_CHANNEL], "public_channel,private_channel")).get(TEAM_CHANNEL);
  if (!channel) {
    log.note({
      channelName: TEAM_CHANNEL,
      action: "failed",
      detail: "No channel of that name that the Slack app is in; add the app to it",
    });
    await log.flush();
    return null;
  }
  try {
    const posted = await slack.call<{ ts: string; channel: string }>("chat.postMessage", {
      channel: channel.id,
      text,
      unfurl_links: "false",
    });
    log.note({ channelName: TEAM_CHANNEL, action: "messaged", detail: text });
    // Its thread is where the team answers it (`lib/cohorts/team-replies.ts`).
    await recordTeamPost(posted.channel, posted.ts, shown);
  } catch (err) {
    if (!(err instanceof SlackError) || isFatal(err)) throw err;
    log.note({ channelName: TEAM_CHANNEL, action: "failed", detail: `Message: ${err.error}` });
  }
  await log.flush();
  return null;
}

/* ------------------------------------------------------------------ */
/* One registration link, now                                          */
/* ------------------------------------------------------------------ */

/**
 * Why a registration link was not sent: `not_live` while the sync is in dry
 * run, as QA always is, when it is logged instead; `test_group` while the test
 * group is on, when nothing goes to anyone real.
 */
export type RegistrationLinkReason =
  | "not_in_cohort"
  | "no_questions"
  | "answered"
  | "test_group"
  | "not_live"
  | "not_configured"
  | "missing_scopes"
  | "not_in_slack"
  | "busy"
  | "slack_error";

export type RegistrationLinkResult = { sent: true } | { sent: false; reason: RegistrationLinkReason; detail?: string };

/**
 * Sends `email` their stage's registration form in Slack now, rather than in
 * the next morning's reminders, which then follow each day they still have
 * not answered. Logged as a run of its own, so the Slack tab's log shows it
 * with the reminders. Sends only what the daily reminder would: to someone
 * in the cohort, whose form asks something and who has not answered it, and
 * only while the sync is live and the test group off.
 */
export async function sendRegistrationLink(actorId: string, email: string, appUrl: string): Promise<RegistrationLinkResult> {
  const lower = email.trim().toLowerCase();
  const stage = await cohortStageOf(lower);
  if (!stage) return { sent: false, reason: "not_in_cohort" };
  const [{ questions }, answered] = await Promise.all([getIntakeForm(stage), answeredIntake(stage, [lower])]);
  if (questions.length === 0) return { sent: false, reason: "no_questions" };
  if (answered.has(lower)) return { sent: false, reason: "answered" };
  if ((await getTestGroup()).on) return { sent: false, reason: "test_group" };

  const [person] = await db.select({ fullName: employees.fullName }).from(employees).where(eq(employees.email, lower)).limit(1);
  const text = intakeInviteText(person?.fullName ?? "", stage, `${appUrl.replace(/\/+$/, "")}/intake`);
  const live = await getSlackSyncLive();
  const token = await slackToken();
  if (live && !token) return { sent: false, reason: "not_configured" };
  if (live) {
    const { missingScopes } = await intakeReminderSlack();
    if (missingScopes.length > 0) return { sent: false, reason: "missing_scopes", detail: missingScopes.join(", ") };
  }

  const runId = await startRun("manual", actorId, !live, "reminders");
  if (!runId) return { sent: false, reason: "busy" };
  const log = new RunLog(runId);
  try {
    if (!live) {
      log.note({ channelName: "", action: "messaged", email: lower, detail: text });
      await log.flush();
      await finishRun(runId, "succeeded", { ...log.tally });
      return { sent: false, reason: "not_live" };
    }
    const slack = slackClient(token!, Date.now() + 30_000);
    const user = (await resolveSlackUsers(slack, [lower])).get(lower);
    if (!user) {
      log.note({ channelName: "", action: "not_in_slack", email: lower, detail: `Not sent the ${INTAKE_FORM_HEADINGS[stage]} form` });
      await log.flush();
      await finishRun(runId, "succeeded", { ...log.tally });
      return { sent: false, reason: "not_in_slack" };
    }
    const { channel } = await slack.call<{ channel: { id: string } }>("conversations.open", { users: user });
    await slack.call("chat.postMessage", { channel: channel.id, text, unfurl_links: "false" });
    log.note({ channelName: "", action: "messaged", email: lower, detail: text });
    await log.flush();
    await finishRun(runId, "succeeded", { ...log.tally });
    return { sent: true };
  } catch (err) {
    const detail = err instanceof SlackError ? err.error : err instanceof Error ? err.message.slice(0, 200) : "failed";
    log.note({ channelName: "", action: "failed", email: lower, detail: `Message: ${detail}` });
    await log.flush().catch(() => {});
    await finishRun(runId, "failed", { ...log.tally, error: `The registration link was not sent: ${detail}` }).catch(() => {});
    if (err instanceof SlackError || err instanceof SlackOutOfTime) return { sent: false, reason: "slack_error", detail };
    throw err;
  }
}

/* ------------------------------------------------------------------ */
/* The sync                                                            */
/* ------------------------------------------------------------------ */

export type SlackSyncResult =
  | ({
      ok: true;
      runId: string;
      status: "succeeded" | "skipped";
      dryRun: boolean;
      unfinished: boolean;
      /** Why a part of the run did nothing. */
      notes: string[];
    } & Tally)
  | { ok: false; runId: string | null; error: SlackSyncError; detail?: string };

/** Why a dry run with Slack not connected lists what it does. */
const OFFLINE_NOTE =
  "Slack is not connected, so this dry run could not check Slack. It lists every channel not yet created as one to create, everyone each channel should hold as one to add, and a message to everyone due a reminder, as though no one were in Slack yet. Add the app above for a dry run that checks.";

export type SlackSyncOptions = {
  /** What to do; `all` unless said otherwise. */
  scope?: SlackSyncScope;
  /** A dry run whether or not the sync is live, to see what it would do and send. */
  preview?: boolean;
  /** The app's own origin, for the link in each reminder; needed unless `scope` is `channels`. */
  appUrl?: string;
};

/**
 * One run, logged. `actorId` is whoever pressed the button, or null for the
 * schedule; `deadline` is when it must stop by, as `Date.now()` counts.
 */
export async function runSlackSync(
  trigger: SlackSyncTrigger,
  actorId: string | null,
  deadline: number,
  { scope = "all", preview = false, appUrl = "" }: SlackSyncOptions = {},
): Promise<SlackSyncResult> {
  const dryRun = preview || !(await getSlackSyncLive());
  const runId = await startRun(trigger, actorId, dryRun, scope);
  if (!runId) return { ok: false, runId: null, error: "already_running" };

  const log = new RunLog(runId);
  const notes: string[] = [];
  try {
    // A live run needs Slack; a dry run without it still says what it would do, from the app's side alone.
    const token = await slackToken();
    if (!token && !dryRun) {
      await finishRun(runId, "failed", { error: LOGGED.not_configured });
      return { ok: false, runId, error: "not_configured" };
    }
    if (!token) notes.push(OFFLINE_NOTE);

    const slack = token ? slackClient(token, deadline) : null;
    let unfinished = false;
    let partsSkipped = 0;
    const parts = [
      scope !== "reminders" && (() => syncChannels(slack, runId, dryRun, log)),
      scope !== "channels" && (() => sendReminders(slack, dryRun, appUrl, log)),
      scope !== "channels" && (() => sendTeamNotification(slack, dryRun, appUrl, log, trigger === "manual" && !preview)),
    ].filter((part) => part !== false);
    try {
      // Fails fast, and plainly, on a token Slack no longer takes.
      if (slack) await slack.call("auth.test", {});
      for (const part of parts) {
        const note = await part();
        if (note) {
          notes.push(note);
          partsSkipped++;
        }
      }
    } catch (err) {
      if (err instanceof SlackOutOfTime) unfinished = true;
      else if (err instanceof SlackError) {
        await log.flush();
        await finishRun(runId, "failed", { ...log.tally, notes, error: `${LOGGED.slack_error} ${err.message}` });
        return { ok: false, runId, error: "slack_error", detail: err.message };
      } else throw err;
    }

    await log.flush();
    // Nothing to do in any part it set out to do: skipped, with why.
    const status = !unfinished && partsSkipped === parts.length ? "skipped" : "succeeded";
    await finishRun(runId, status, {
      ...log.tally,
      unfinished,
      notes,
      ...(status === "skipped" && { error: notes.join(" ") }),
    });
    return { ok: true, runId, status, dryRun, unfinished, notes, ...log.tally };
  } catch (err) {
    // Anything else — the database, most likely — still ends the run.
    await finishRun(runId, "failed", {
      ...log.tally,
      notes,
      error: err instanceof Error ? err.message.slice(0, 500) : "The sync failed.",
    }).catch(() => {});
    throw err;
  }
}

/* ------------------------------------------------------------------ */
/* An event's channel                                                  */
/* ------------------------------------------------------------------ */

/**
 * What an event's sync does beside its channels: sends, or in a dry run logs,
 * the event's reminders. Given a way to log each person's outcome, it returns
 * notes to show. Passed in, since the reminders' own module imports this one.
 */
export type EventReminders = (
  log: (change: { action: "messaged" | "not_in_slack" | "failed"; email: string; detail: string }) => void,
  preview: boolean,
) => Promise<string[]>;

/**
 * An event's Sync now, or Preview: makes its channel if Slack has none of that
 * name, then invites everyone on the roster with an email who is not in it,
 * the excluded and those who have left aside. It removes no one. Logged as a
 * run of its own, marked with the event. A live run needs the event's Slack
 * switch on, Slack connected and the sync live (Admin Settings → External
 * Connectors); Preview, or a sync not yet live, logs what it would do.
 */
export async function runEventSlackSync(
  eventId: string,
  actorId: string,
  deadline: number,
  { preview = false, remind }: { preview?: boolean; remind?: EventReminders } = {},
): Promise<SlackSyncResult | { ok: false; runId: null; error: "not_found" | "off" }> {
  const [event] = await db
    .select({
      name: events.name,
      status: events.status,
      slackEnabled: events.slackEnabled,
      slackChannel: events.slackChannel,
      slackChannelMode: events.slackChannelMode,
    })
    .from(events)
    .where(eq(events.id, eventId));
  if (!event) return { ok: false, runId: null, error: "not_found" };
  // An inactive event is no longer managed: nothing syncs, preview included.
  if (event.status !== "active" || (!event.slackEnabled && !preview)) return { ok: false, runId: null, error: "off" };
  const dryRun = preview || !(await getSlackSyncLive());
  const runId = await startRun("manual", actorId, dryRun, "event", eventId);
  if (!runId) return { ok: false, runId: null, error: "already_running" };

  const log = new RunLog(runId);
  const notes: string[] = [];
  try {
    // The event's channel, then each track's: those not off, each name once.
    const trackRows = await db
      .select({ id: eventTracks.id, name: eventTracks.name, channel: eventTracks.slackChannel, mode: eventTracks.slackChannelMode })
      .from(eventTracks)
      .where(and(eq(eventTracks.eventId, eventId), ne(eventTracks.slackChannelMode, "off")))
      .orderBy(asc(eventTracks.position), asc(eventTracks.name))
      .limit(100);
    const wantedChannels: { name: string; mode: Exclude<SlackChannelMode, "off">; trackId: string | null }[] = [];
    if (event.slackChannelMode !== "off") {
      wantedChannels.push({ name: event.slackChannel || eventChannelName(event.name), mode: event.slackChannelMode, trackId: null });
    }
    for (const t of trackRows) {
      const name = t.channel || eventChannelName(t.name);
      if (t.mode === "off") continue;
      if (wantedChannels.some((c) => c.name === name)) {
        log.note({
          channelName: name,
          action: "failed",
          detail: `The track ${t.name} has the same channel name as another of this event's.`,
        });
        continue;
      }
      wantedChannels.push({ name, mode: t.mode, trackId: t.id });
    }
    if (wantedChannels.length === 0) notes.push("Every channel is off.");
    const token = await slackToken();
    if (!token && !dryRun) {
      await finishRun(runId, "failed", { error: LOGGED.not_configured });
      return { ok: false, runId, error: "not_configured" };
    }
    // Who each channel holds: the event's, everyone on the roster; a track's, those on it not saying they are not coming.
    const emailsOf = new Map<string, string[]>();
    if (wantedChannels.length > 0) {
      const everyone = (await rosterEmails(eventId)).map((e) => e.toLowerCase());
      const byTrack = wantedChannels.some((c) => c.trackId) ? await meetingGuestsByTrack(eventId) : new Map<string, string[]>();
      for (const c of wantedChannels) emailsOf.set(c.name, c.trackId ? (byTrack.get(c.trackId) ?? []) : everyone);
    }
    const emails = [...new Set([...emailsOf.values()].flat())];
    let unfinished = false;
    try {
      if (!token) {
        // A dry run with Slack not connected cannot see who is in the channel already.
        notes.push(OFFLINE_NOTE);
        for (const c of wantedChannels)
          for (const email of emailsOf.get(c.name) ?? []) log.note({ channelName: c.name, action: "invited", email });
      } else if (wantedChannels.length > 0) {
        const slack = slackClient(token, deadline);
        await slack.call("auth.test", {});
        const ids = await resolveSlackUsers(slack, emails);
        const channelIds = await ensureChannels(
          slack,
          wantedChannels.map((c) => ({ name: c.name, private: c.mode === "private" })),
          dryRun,
          log,
        );
        for (const c of wantedChannels) {
          const wanted = new Map<string, string>();
          for (const email of emailsOf.get(c.name) ?? []) {
            const id = ids.get(email);
            if (id) wanted.set(id, email);
            else log.note({ channelName: c.name, action: "not_in_slack", email });
          }
          if (channelIds.has(c.name)) await syncChannel(slack, c, channelIds.get(c.name) ?? null, wanted, dryRun, log, true);
        }
      }
    } catch (err) {
      if (err instanceof SlackOutOfTime) unfinished = true;
      else if (err instanceof SlackError) {
        await log.flush();
        await finishRun(runId, "failed", { ...log.tally, notes, error: `${LOGGED.slack_error} ${err.message}` });
        return { ok: false, runId, error: "slack_error", detail: err.message };
      } else throw err;
    }
    if (emails.length === 0 && wantedChannels.length > 0) notes.push("No one on the roster has an email to invite.");
    if (remind && !unfinished) {
      try {
        notes.push(...(await remind((change) => log.note({ channelName: "", ...change }), preview)));
      } catch (err) {
        if (err instanceof SlackOutOfTime) unfinished = true;
        else if (err instanceof SlackError) notes.push(`Leader reminders stopped: ${err.message}`);
        else throw err;
      }
    }
    await log.flush();
    await finishRun(runId, "succeeded", { ...log.tally, unfinished, notes });
    return { ok: true, runId, status: "succeeded", dryRun, unfinished, notes, ...log.tally };
  } catch (err) {
    await finishRun(runId, "failed", {
      ...log.tally,
      notes,
      error: err instanceof Error ? err.message.slice(0, 500) : "The sync failed.",
    }).catch(() => {});
    throw err;
  }
}

/* ------------------------------------------------------------------ */
/* Reading it back                                                     */
/* ------------------------------------------------------------------ */

/** The active bootcamp's channels, with each one's Slack id once the sync has found or made it; null with none active. */
export async function activeCohortChannels(): Promise<{
  bootcampId: string;
  startDate: string;
  channels: { kind: CohortChannelKind; name: string; slackChannelId: string | null; created: boolean }[];
} | null> {
  const bootcamp = await activeBootcamp();
  if (!bootcamp) return null;
  const channels = cohortChannels(bootcamp.startDate, heldClasses(bootcamp));
  const stored = new Map(
    (
      await db
        .select()
        .from(slackChannels)
        .where(
          inArray(
            slackChannels.name,
            channels.map((c) => c.name),
          ),
        )
    ).map((r) => [r.name, r]),
  );
  return {
    bootcampId: bootcamp.id,
    startDate: bootcamp.startDate,
    channels: channels.map((c) => ({
      kind: c.kind,
      name: c.name,
      slackChannelId: stored.get(c.name)?.slackChannelId ?? null,
      created: stored.get(c.name)?.created ?? false,
    })),
  };
}

export type SlackSyncRunSummary = {
  id: string;
  /** The event whose channel it synced; null for the cohort sync's. */
  eventId: string | null;
  trigger: SlackSyncTrigger;
  scope: SlackSyncScope;
  triggeredBy: string | null;
  status: SlackSyncStatus;
  dryRun: boolean;
  startedAt: Date;
  finishedAt: Date | null;
  invited: number;
  removed: number;
  messaged: number;
  notInSlack: number;
  failures: number;
  unfinished: boolean;
  error: string | null;
  notes: string[];
};

const RUN_SORT_COLUMNS = {
  startedAt: slackSyncRuns.startedAt,
  triggeredBy: sql`lower(case when ${slackSyncRuns.trigger} = 'schedule' then 'Schedule' else coalesce(nullif(${users.name}, ''), ${users.email}) end)`,
  status: slackSyncRuns.status,
} as const;

const runColumns = {
  id: slackSyncRuns.id,
  eventId: slackSyncRuns.eventId,
  trigger: slackSyncRuns.trigger,
  scope: slackSyncRuns.scope,
  triggeredByName: users.name,
  triggeredByEmail: users.email,
  status: slackSyncRuns.status,
  dryRun: slackSyncRuns.dryRun,
  startedAt: slackSyncRuns.startedAt,
  finishedAt: slackSyncRuns.finishedAt,
  invited: slackSyncRuns.invited,
  removed: slackSyncRuns.removed,
  messaged: slackSyncRuns.messaged,
  notInSlack: slackSyncRuns.notInSlack,
  failures: slackSyncRuns.failures,
  unfinished: slackSyncRuns.unfinished,
  error: slackSyncRuns.error,
  notes: slackSyncRuns.notes,
};

type RunRow = { triggeredByName: string | null; triggeredByEmail: string | null } & Omit<SlackSyncRunSummary, "triggeredBy">;

function summarize({ triggeredByName, triggeredByEmail, ...rest }: RunRow, staleBefore: number): SlackSyncRunSummary {
  return {
    ...rest,
    triggeredBy: triggeredByName ?? triggeredByEmail,
    // The next run closes it for good; until then, say what happened.
    ...(rest.status === "running" && rest.startedAt.getTime() < staleBefore
      ? { status: "failed" as const, error: "Did not finish — the server stopped mid-sync." }
      : {}),
  };
}

/**
 * One page of the run log, newest first unless asked otherwise: the cohort
 * sync's, or with `eventId` that event's. The search matches who started it,
 * how, the status and the error.
 */
export async function listSlackSyncRuns(
  query: ListQuery<SlackSyncSort>,
  eventId: string | null = null,
): Promise<Page<SlackSyncRunSummary>> {
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select(runColumns)
    .from(slackSyncRuns)
    .leftJoin(users, eq(users.id, slackSyncRuns.triggeredBy))
    .where(
      and(
        eventId === null ? isNull(slackSyncRuns.eventId) : eq(slackSyncRuns.eventId, eventId),
        searchAny(query.q, [users.name, users.email, slackSyncRuns.trigger, slackSyncRuns.status, slackSyncRuns.error]),
      ),
    )
    .orderBy(...orderFor(RUN_SORT_COLUMNS[query.sort], query.dir, desc(slackSyncRuns.startedAt), slackSyncRuns.id))
    .limit(limit)
    .offset(offset);
  const staleBefore = Date.now() - STALE_MS;
  return toPage(
    rows.map((r) => summarize(r, staleBefore)),
    query.page,
  );
}

/** One run, or null. */
export async function getSlackSyncRun(id: string): Promise<SlackSyncRunSummary | null> {
  const [row] = await db
    .select(runColumns)
    .from(slackSyncRuns)
    .leftJoin(users, eq(users.id, slackSyncRuns.triggeredBy))
    .where(eq(slackSyncRuns.id, id));
  return row ? summarize(row, Date.now() - STALE_MS) : null;
}

/** Whether a run is under way, the cohort sync's or with `eventId` that event's: one marked running that has not gone stale. */
export async function slackSyncInProgress(eventId: string | null = null): Promise<boolean> {
  const [row] = await db
    .select({ id: slackSyncRuns.id })
    .from(slackSyncRuns)
    .where(
      and(
        eq(slackSyncRuns.status, "running"),
        eventId === null ? isNull(slackSyncRuns.eventId) : eq(slackSyncRuns.eventId, eventId),
        sql`${slackSyncRuns.startedAt} >= ${new Date(Date.now() - STALE_MS)}`,
      ),
    )
    .limit(1);
  return Boolean(row);
}

export type SlackSyncChangeRow = {
  id: string;
  channelName: string;
  action: SlackSyncAction;
  email: string;
  fullName: string | null;
  detail: string | null;
  at: Date;
};

const CHANGE_SORT_COLUMNS = {
  at: slackSyncChanges.at,
  channelName: slackSyncChanges.channelName,
  action: slackSyncChanges.action,
  email: slackSyncChanges.email,
} as const;

/**
 * Which of a run's changes to list: those to a channel, the direct messages
 * (and the ones Slack refused), or what went wrong — refusals and emails
 * with no Slack account.
 */
export const SLACK_CHANGE_KINDS = ["channels", "messages", "problems"] as const;
export type SlackChangeKind = (typeof SLACK_CHANGE_KINDS)[number];

export function isSlackChangeKind(value: unknown): value is SlackChangeKind {
  return SLACK_CHANGE_KINDS.includes(value as SlackChangeKind);
}

const sc = slackSyncChanges;
const OF_KIND: Record<SlackChangeKind, SQL> = {
  channels: ne(sc.channelName, ""),
  messages: or(eq(sc.action, "messaged"), and(eq(sc.action, "failed"), eq(sc.channelName, "")))!,
  problems: inArray(sc.action, ["failed", "not_in_slack"]),
};

/** How many of a run's changes are of each kind, whatever the search. */
export async function countSlackSyncChanges(runId: string): Promise<Record<SlackChangeKind | "all", number>> {
  const [row] = await db
    .select({
      all: sql<number>`count(*)::int`,
      channels: sql<number>`count(*) filter (where ${OF_KIND.channels})::int`,
      messages: sql<number>`count(*) filter (where ${OF_KIND.messages})::int`,
      problems: sql<number>`count(*) filter (where ${OF_KIND.problems})::int`,
    })
    .from(sc)
    .where(eq(sc.runId, runId));
  return row ?? { all: 0, channels: 0, messages: 0, problems: 0 };
}

/**
 * One page of what a run did, only of one kind when `kind` is given. The
 * search matches the channel, the action, the email, the name or the detail.
 */
export async function listSlackSyncChanges(
  runId: string,
  query: ListQuery<SlackSyncChangeSort>,
  kind: SlackChangeKind | null = null,
): Promise<Page<SlackSyncChangeRow>> {
  const { limit, offset } = pageWindow(query.page);
  // A sync replaces `employees` wholesale, so the name is looked up now rather than kept.
  const fullName = employeeName(sql`slack_sync_changes.email`);
  const rows = await db
    .select({
      id: slackSyncChanges.id,
      channelName: slackSyncChanges.channelName,
      action: slackSyncChanges.action,
      email: slackSyncChanges.email,
      fullName,
      detail: slackSyncChanges.detail,
      at: slackSyncChanges.at,
    })
    .from(slackSyncChanges)
    .where(
      and(
        eq(slackSyncChanges.runId, runId),
        kind ? OF_KIND[kind] : undefined,
        searchAny(query.q, [
          slackSyncChanges.channelName,
          slackSyncChanges.action,
          slackSyncChanges.email,
          slackSyncChanges.detail,
          fullName,
        ]),
      ),
    )
    .orderBy(...orderFor(CHANGE_SORT_COLUMNS[query.sort], query.dir, slackSyncChanges.at, slackSyncChanges.id))
    .limit(limit)
    .offset(offset);
  return toPage(rows, query.page);
}

/* ------------------------------------------------------------------ */
/* Taking the test group's channels away                               */
/* ------------------------------------------------------------------ */

/**
 * Archives each channel the test group made, and forgets it. Slack's API
 * archives a channel but cannot delete one. A channel the sync only found, not
 * made, is left alone. One Slack refuses is named in `failures` and stays
 * recorded, so the next try finds it.
 */
export async function archiveTestChannels(): Promise<{ archived: string[]; failures: string[] }> {
  const artifacts = await testArtifacts("slack_channel");
  const archived: string[] = [];
  const failures: string[] = [];
  if (artifacts.length === 0) return { archived, failures };

  const token = await slackToken();
  const slack = token ? slackClient(token, Date.now() + 120_000) : null;
  const rows = new Map(
    (
      await db
        .select()
        .from(slackChannels)
        .where(
          inArray(
            slackChannels.name,
            artifacts.map((a) => a.key),
          ),
        )
    ).map((r) => [r.name, r]),
  );

  for (const { key: name } of artifacts) {
    const row = rows.get(name);
    if (row?.created) {
      if (!slack) {
        failures.push(`#${name}: Slack is not connected`);
        continue;
      }
      try {
        await slack.call("conversations.archive", { channel: row.slackChannelId });
        archived.push(name);
      } catch (err) {
        const gone = err instanceof SlackError && ["channel_not_found", "already_archived"].includes(err.error);
        if (!gone) {
          failures.push(`#${name}: ${(err as Error).message}`);
          continue;
        }
      }
    }
    if (row) {
      await db.delete(slackChannelMembers).where(eq(slackChannelMembers.slackChannelId, row.slackChannelId));
      await db.delete(slackChannels).where(eq(slackChannels.name, name));
    }
    await forgetTestArtifact("slack_channel", name);
  }
  return { archived, failures };
}
