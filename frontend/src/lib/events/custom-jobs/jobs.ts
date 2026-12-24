/**
 * An event's Custom jobs: listing them, saving one with the sheets and Slack
 * channels it may use (each checked as it is saved), the run history, and the
 * dispatcher's pass that starts the ones that are due while their event is active.
 */

import "server-only";

import { and, asc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import {
  EVENT_CUSTOM_JOB_STATUSES,
  eventCustomJobChannels,
  eventCustomJobRuns,
  eventCustomJobSheets,
  eventCustomJobs,
  events,
} from "@/db/schema";
import { getSlackSyncLive, isFatal, resolveSlackUsers } from "@/lib/cohorts/slack-sync";
import { checkChannel } from "@/lib/events/custom-jobs/channels";
import { jobsConfigured, runCustomJob } from "@/lib/events/custom-jobs/engine";
import { listChanges, undoableRun, type ChangeRow } from "@/lib/events/custom-jobs/history";
import { openSheet } from "@/lib/events/custom-jobs/sheets";
import { recipientsOf } from "@/lib/events/wrapup-reminders";
import { lastDue, parseCron, scheduleProblem } from "@/lib/cron";
import type { EventCustomJobSort, EventCustomRunSort } from "@/lib/list-specs";
import { pageWindow, toPage, type ListQuery, type Page } from "@/lib/paging";
import { orderFor, searchAny } from "@/lib/paging-sql";
import { SlackError, slackClient, slackToken } from "@/lib/slack";

export const customJobSchema = z.object({
  name: z.string().trim().min(1).max(120),
  prompt: z.string().trim().min(1).max(20_000),
  cron: z.string().trim().min(1).max(100),
  timeZone: z.string().trim().min(1).max(100),
  enabled: z.boolean().default(true),
  sheets: z
    .array(z.object({ name: z.string().trim().min(1).max(80), url: z.string().trim().min(1).max(500) }))
    .max(20)
    .default([]),
  channels: z
    .array(z.object({ name: z.string().trim().min(1).max(80), channel: z.string().trim().min(1).max(120) }))
    .max(20)
    .default([]),
});
export type CustomJobInput = z.infer<typeof customJobSchema>;

export type CustomJobRow = {
  id: string;
  name: string;
  enabled: boolean;
  cron: string;
  timeZone: string;
  lastStartedAt: Date | null;
  lastStatus: (typeof EVENT_CUSTOM_JOB_STATUSES)[number] | null;
  lastDetail: string | null;
  sheets: number;
  channels: number;
};

const SORTS = {
  name: sql`lower(${eventCustomJobs.name})`,
  lastRun: eventCustomJobs.lastStartedAt,
  status: eventCustomJobs.lastStatus,
};

export async function listCustomJobs(eventId: string, query: ListQuery<EventCustomJobSort>): Promise<Page<CustomJobRow>> {
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select({
      id: eventCustomJobs.id,
      name: eventCustomJobs.name,
      enabled: eventCustomJobs.enabled,
      cron: eventCustomJobs.cron,
      timeZone: eventCustomJobs.timeZone,
      lastStartedAt: eventCustomJobs.lastStartedAt,
      lastStatus: eventCustomJobs.lastStatus,
      lastDetail: eventCustomJobs.lastDetail,
      sheets: sql<number>`(select count(*)::int from ${eventCustomJobSheets} s where s.job_id = ${eventCustomJobs.id})`,
      channels: sql<number>`(select count(*)::int from ${eventCustomJobChannels} c where c.job_id = ${eventCustomJobs.id})`,
    })
    .from(eventCustomJobs)
    .where(and(eq(eventCustomJobs.eventId, eventId), searchAny(query.q, [eventCustomJobs.name, eventCustomJobs.prompt])))
    .orderBy(...orderFor(SORTS[query.sort], query.dir, eventCustomJobs.id))
    .limit(limit)
    .offset(offset);
  return toPage(rows, query.page);
}

export type CustomJobDetail = CustomJobRow & {
  prompt: string;
  sheetList: { id: string; name: string; url: string; title: string }[];
  channelList: { id: string; name: string; channelId: string; channelName: string }[];
  canUndo: boolean;
};

export async function getCustomJob(eventId: string, jobId: string): Promise<CustomJobDetail | null> {
  const [job] = await db
    .select()
    .from(eventCustomJobs)
    .where(and(eq(eventCustomJobs.id, jobId), eq(eventCustomJobs.eventId, eventId)));
  if (!job) return null;
  const [sheets, channels, undo] = await Promise.all([
    db.select().from(eventCustomJobSheets).where(eq(eventCustomJobSheets.jobId, jobId)).orderBy(asc(eventCustomJobSheets.name)).limit(100),
    db
      .select()
      .from(eventCustomJobChannels)
      .where(eq(eventCustomJobChannels.jobId, jobId))
      .orderBy(asc(eventCustomJobChannels.name))
      .limit(100),
    undoableRun(jobId),
  ]);
  return {
    id: job.id,
    name: job.name,
    prompt: job.prompt,
    enabled: job.enabled,
    cron: job.cron,
    timeZone: job.timeZone,
    lastStartedAt: job.lastStartedAt,
    lastStatus: job.lastStatus,
    lastDetail: job.lastDetail,
    sheets: sheets.length,
    channels: channels.length,
    sheetList: sheets.map((s) => ({ id: s.id, name: s.name, url: s.url, title: s.title })),
    channelList: channels.map((c) => ({ id: c.id, name: c.name, channelId: c.channelId, channelName: c.channelName })),
    canUndo: undo !== null,
  };
}

export type SaveJobResult =
  | { ok: true; id: string }
  | { ok: false; error: "not_found" | "schedule" | "sheet" | "channel" | "limit"; message: string; index?: number };

/** At most this many jobs on one event. */
export const JOBS_PER_EVENT = 50;

/** Creates (no `jobId`) or replaces a job, after checking the schedule and opening each sheet and confirming Val is in each channel. */
export async function saveCustomJob(eventId: string, jobId: string | null, input: CustomJobInput, actorId: string): Promise<SaveJobResult> {
  const problem = scheduleProblem(input.cron, input.timeZone);
  if (problem) return { ok: false, error: "schedule", message: problem };
  if (jobId) {
    const [exists] = await db
      .select({ id: eventCustomJobs.id })
      .from(eventCustomJobs)
      .where(and(eq(eventCustomJobs.id, jobId), eq(eventCustomJobs.eventId, eventId)));
    if (!exists) return { ok: false, error: "not_found", message: "That job no longer exists." };
  } else {
    const [{ n } = { n: 0 }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(eventCustomJobs)
      .where(eq(eventCustomJobs.eventId, eventId));
    if (n >= JOBS_PER_EVENT) return { ok: false, error: "limit", message: `An event can have at most ${JOBS_PER_EVENT} custom jobs.` };
  }

  const sheets: { name: string; url: string; spreadsheetId: string; title: string }[] = [];
  for (const [index, sheet] of input.sheets.entries()) {
    const opened = await openSheet(sheet.url);
    if (!opened.ok) return { ok: false, error: "sheet", index, message: `${sheet.name}: ${opened.message}` };
    sheets.push({ name: sheet.name, url: sheet.url, spreadsheetId: opened.spreadsheetId, title: opened.title });
  }
  const channels: { name: string; channelId: string; channelName: string }[] = [];
  for (const [index, channel] of input.channels.entries()) {
    const checked = await checkChannel(channel.channel);
    if (!checked.ok) return { ok: false, error: "channel", index, message: `${channel.name}: ${checked.message}` };
    channels.push({ name: channel.name, channelId: checked.channelId, channelName: checked.channelName });
  }

  const id = await db.transaction(async (tx) => {
    const values = { name: input.name, prompt: input.prompt, cron: input.cron, timeZone: input.timeZone, enabled: input.enabled };
    let id = jobId;
    if (id) {
      // A changed schedule must be able to fall due again: forget the time it was last claimed for.
      await tx
        .update(eventCustomJobs)
        .set({ ...values, scheduledFor: null, updatedAt: new Date() })
        .where(eq(eventCustomJobs.id, id));
      await tx.delete(eventCustomJobSheets).where(eq(eventCustomJobSheets.jobId, id));
      await tx.delete(eventCustomJobChannels).where(eq(eventCustomJobChannels.jobId, id));
    } else {
      const [created] = await tx
        .insert(eventCustomJobs)
        .values({ eventId, ...values, createdBy: actorId, scheduledFor: new Date() })
        .returning({ id: eventCustomJobs.id });
      id = created!.id;
    }
    if (sheets.length) await tx.insert(eventCustomJobSheets).values(sheets.map((s) => ({ jobId: id!, ...s })));
    if (channels.length) await tx.insert(eventCustomJobChannels).values(channels.map((c) => ({ jobId: id!, ...c })));
    return id!;
  });
  return { ok: true, id };
}

export async function deleteCustomJob(eventId: string, jobId: string): Promise<{ name: string } | null> {
  const [gone] = await db
    .delete(eventCustomJobs)
    .where(and(eq(eventCustomJobs.id, jobId), eq(eventCustomJobs.eventId, eventId)))
    .returning({ name: eventCustomJobs.name });
  return gone ?? null;
}

export type CustomRunRow = {
  id: string;
  trigger: "schedule" | "manual" | "test";
  status: (typeof EVENT_CUSTOM_JOB_STATUSES)[number];
  startedAt: Date;
  finishedAt: Date | null;
  summary: string | null;
  error: string | null;
  undoneAt: Date | null;
  undoNote: string | null;
  changes: ChangeRow[];
};

const RUN_SORTS = { startedAt: eventCustomJobRuns.startedAt, status: eventCustomJobRuns.status };

/** One page of a job's runs, each with its changes (a run's first hundred). */
export async function listCustomRuns(
  eventId: string,
  jobId: string,
  query: ListQuery<EventCustomRunSort>,
): Promise<Page<CustomRunRow> | null> {
  const [job] = await db
    .select({ id: eventCustomJobs.id })
    .from(eventCustomJobs)
    .where(and(eq(eventCustomJobs.id, jobId), eq(eventCustomJobs.eventId, eventId)));
  if (!job) return null;
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select({
      id: eventCustomJobRuns.id,
      trigger: eventCustomJobRuns.trigger,
      status: eventCustomJobRuns.status,
      startedAt: eventCustomJobRuns.startedAt,
      finishedAt: eventCustomJobRuns.finishedAt,
      summary: eventCustomJobRuns.summary,
      error: eventCustomJobRuns.error,
      undoneAt: eventCustomJobRuns.undoneAt,
      undoNote: eventCustomJobRuns.undoNote,
    })
    .from(eventCustomJobRuns)
    .where(and(eq(eventCustomJobRuns.jobId, jobId), searchAny(query.q, [eventCustomJobRuns.summary, eventCustomJobRuns.error])))
    .orderBy(...orderFor(RUN_SORTS[query.sort], query.dir, eventCustomJobRuns.id))
    .limit(limit)
    .offset(offset);
  const page = toPage(rows, query.page);
  const withChanges = await Promise.all(page.rows.map(async (run) => ({ ...run, changes: await listChanges(run.id) })));
  return { ...page, rows: withChanges };
}

/* ------------------------------------------------------------------ */
/* The dispatcher's pass                                               */
/* ------------------------------------------------------------------ */

export type CustomJobsPass = { due: number; ran: number; failed: number; note: string | null };

/** Val's message to the administrators when a scheduled job fails, in its own words each time, with a plain one if it can't be written. */
async function failureText(jobName: string, eventName: string, reason: string, link: string): Promise<string> {
  const plain = `The custom job "${jobName}" on ${eventName} just failed: ${reason.slice(0, 300)} Have a look here: ${link}`;
  if (!process.env.ANTHROPIC_API_KEY) return plain;
  try {
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const res = await new Anthropic().messages.create(
      {
        model: "claude-haiku-4-5",
        max_tokens: 300,
        system:
          "You are Val, a spirited, friendly digital assistant. Write a short Slack direct message in the first person to an event administrator saying a custom job you run failed. Mention the job and event by name and say what went wrong in plain words. Do not invent details. End with the link on its own. Plain text, no headings.",
        messages: [
          { role: "user", content: `Job: ${jobName}\nEvent: ${eventName}\nWhat went wrong: ${reason.slice(0, 400)}\nLink: ${link}` },
        ],
      },
      { timeout: 15_000 },
    );
    const written = res.content
      .flatMap((b) => (b.type === "text" ? [b.text] : []))
      .join("\n")
      .trim();
    return written.includes(link) ? written : `${written}\n${link}`;
  } catch {
    return plain;
  }
}

/** Tells everyone who administers the event, from Val, that a job failed. Quiet while Slack is not live. */
async function tellAdministrators(eventId: string, jobName: string, reason: string, appUrl: string, deadline: number): Promise<void> {
  const [event] = await db.select({ name: events.name, createdBy: events.createdBy }).from(events).where(eq(events.id, eventId));
  const token = await slackToken();
  if (!event || !token || !(await getSlackSyncLive())) return;
  const slack = slackClient(token, deadline);
  const emails = await recipientsOf(eventId, event.createdBy);
  const ids = await resolveSlackUsers(slack, emails);
  const link = `${appUrl.replace(/\/+$/, "")}/events/${eventId}/custom`;
  const body = await failureText(jobName, event.name, reason, link);
  for (const email of emails) {
    const user = ids.get(email);
    if (!user) continue;
    try {
      const { channel } = await slack.call<{ channel: { id: string } }>("conversations.open", { users: user });
      await slack.call("chat.postMessage", { channel: channel.id, text: body, unfurl_links: "false" });
    } catch (err) {
      if (!(err instanceof SlackError) || isFatal(err)) return;
    }
  }
}

/** Starts every enabled job of an active event whose schedule has fallen due since it was last claimed; each is claimed first, so no tick runs one twice. */
export async function runDueCustomJobs(now: Date, deadline: number, appUrl: string): Promise<CustomJobsPass> {
  const pass: CustomJobsPass = { due: 0, ran: 0, failed: 0, note: null };
  const jobs = await db
    .select({
      id: eventCustomJobs.id,
      eventId: eventCustomJobs.eventId,
      name: eventCustomJobs.name,
      cron: eventCustomJobs.cron,
      timeZone: eventCustomJobs.timeZone,
    })
    .from(eventCustomJobs)
    .innerJoin(events, eq(events.id, eventCustomJobs.eventId))
    .where(and(eq(eventCustomJobs.enabled, true), eq(events.status, "active")))
    .orderBy(asc(eventCustomJobs.id))
    .limit(100);
  if (jobs.length === 0) return pass;
  if (!jobsConfigured()) {
    pass.note = "ANTHROPIC_API_KEY is not set, so custom jobs cannot run.";
    return pass;
  }
  for (const job of jobs) {
    const parsed = parseCron(job.cron);
    const at = parsed.ok ? lastDue(parsed.cron, job.timeZone, now) : null;
    if (!at) continue;
    const claimed = await db
      .update(eventCustomJobs)
      .set({ scheduledFor: at })
      .where(and(eq(eventCustomJobs.id, job.id), or(isNull(eventCustomJobs.scheduledFor), lt(eventCustomJobs.scheduledFor, at))))
      .returning({ id: eventCustomJobs.id });
    if (claimed.length === 0) continue;
    pass.due++;
    const outcome = await runCustomJob(job.id, { trigger: "schedule", startedBy: null, deadline });
    if (!("runId" in outcome)) {
      if (outcome.error === "already_running") continue;
      pass.failed++;
      continue;
    }
    pass.ran++;
    if (outcome.status === "failed") {
      pass.failed++;
      await tellAdministrators(job.eventId, job.name, outcome.error ?? "It stopped without saying why.", appUrl, deadline + 30_000).catch(
        (err) => console.error("custom jobs: could not tell the administrators", err),
      );
    }
  }
  return pass;
}
