import { openSecret } from "./secret-box.js";
import {
  adminContacts,
  cachedSlackChannel,
  captureNoticeContext,
  forgetSlackChannel,
  log,
  recordRunAudit,
  runNoticeContext,
  saveSlackChannel,
  slackInstallationToken,
  slackLive,
} from "./db.js";

/**
 * Telling people how a build is going, in Slack: the creator when it starts and
 * when it is ready, and the administrators' private channel when it fails.
 *
 * Nothing here may cost a build anything. Every send is best-effort, bounded in
 * time, and logged on the run rather than thrown, so a Slack that is down, an
 * app that was never installed or a person who is not in the workspace changes
 * nothing about the workshop. Slack stays in dry run until someone turns it
 * live on Admin Settings → External Connectors; QA shares production's
 * workspace, so there a notice is only logged.
 */

/** The private channel the administrators are gathered in to hear about failures. */
export const ADMIN_CHANNEL = "val-admin-team";

/** All the time one notice may spend on Slack, rate limits included. */
const DEADLINE_MS = 30_000;

export type BuildNotice = "started" | "ready" | "failed";

export type Admin = { email: string; name: string | null; slackUserId: string | null };

/** The app's own address, which the links in a notice are built from; null when the runner was not told it. */
export function appUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const url = (env.APP_URL || env.AUTH_URL || "").trim().replace(/\/+$/, "");
  return url || null;
}

/** The build page: the run, its log and its error. */
export function buildPageUrl(base: string, runId: string): string {
  return `${base}/runs/${runId}`;
}

/** The page attendees open to claim their accounts, which is what a creator shares. */
export function userPageUrl(base: string, runId: string): string {
  return `${base}/attend/${runId}`;
}

/** Slack treats these three as markup in a message's text. */
export function escapeSlack(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function startedText(workshop: string, buildUrl: string): string {
  return `:building_construction: Setup is underway for your workshop *${escapeSlack(workshop)}*. Follow the build here: <${buildUrl}|build page>`;
}

export function readyText(workshop: string, userUrl: string): string {
  return `:white_check_mark: Your workshop *${escapeSlack(workshop)}* is ready. Attendees claim their accounts here: <${userUrl}|workshop user page>`;
}

/** Val's ways of saying a capture is done, so no two messages read alike. */
const CAPTURE_READY_LINES = [
  "All done: I've captured what changed in *{w}*.",
  "Good news, I finished capturing *{w}*!",
  "I'm back with your capture of *{w}*. It's ready for you.",
  "Your capture of *{w}* is complete, and I think you'll want to take a look.",
  "Finished! I've gone through *{w}* and gathered up what changed.",
];

const CAPTURE_FAILED_LINES = [
  "I couldn't finish capturing *{w}*.",
  "Sorry, my capture of *{w}* didn't work out.",
  "I hit a snag capturing *{w}*.",
];

export function capturePageUrl(base: string, captureId: string): string {
  return `${base}/contribute/${captureId}`;
}

/** What Val says when a capture ends, with the page that shows it. `pick` is a number in [0, 1) so a test can fix the wording. */
export function captureText(workshop: string, ok: boolean, pageUrl: string, pick: number = Math.random()): string {
  const lines = ok ? CAPTURE_READY_LINES : CAPTURE_FAILED_LINES;
  const line = lines[Math.floor(pick * lines.length)]!.replace("{w}", escapeSlack(workshop));
  return `${ok ? ":white_check_mark:" : ":warning:"} ${line} <${pageUrl}|${ok ? "Open the capture" : "See what happened"}>`;
}

/**
 * The alert for the administrators' channel. Each administrator with a Slack
 * account is tagged; one without is named instead, so nobody drops out of the
 * message silently. The error itself stays on the build page, which is where a
 * link to it leads, and out of a channel that is wider than the run.
 */
export function failedText(workshop: string, creator: string | null, admins: Admin[], buildUrl: string): string {
  const tags = admins.filter((a) => a.slackUserId).map((a) => `<@${a.slackUserId}>`);
  const untagged = admins.filter((a) => !a.slackUserId).map((a) => escapeSlack(a.name ?? a.email));
  const by = creator ? ` created by ${escapeSlack(creator)}` : "";
  return [
    `:rotating_light: ${tags.join(" ")}`.trimEnd(),
    `The build of workshop *${escapeSlack(workshop)}*${by} failed. See what went wrong on the <${buildUrl}|failed build page>.`,
    ...(untagged.length ? [`Not in Slack, so not tagged: ${untagged.join(", ")}.`] : []),
  ].join("\n");
}

/* ------------------------------------------------------------------ */
/* Slack                                                               */
/* ------------------------------------------------------------------ */

class SlackFailure extends Error {
  constructor(
    readonly method: string,
    readonly error: string,
  ) {
    super(`Slack ${method} answered ${error}`);
  }
}

type Call = <T = Record<string, unknown>>(method: string, params: Record<string, string>) => Promise<T>;

/** One Web API call as the bot, waiting out a rate limit unless that would pass the deadline. */
function caller(token: string, deadline: number): Call {
  return async <T>(method: string, params: Record<string, string>): Promise<T> => {
    for (;;) {
      if (Date.now() >= deadline) throw new SlackFailure(method, "out_of_time");
      let res: Response;
      try {
        res = await fetch(`https://slack.com/api/${method}`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams(params),
          signal: AbortSignal.timeout(Math.max(1_000, Math.min(15_000, deadline - Date.now()))),
        });
      } catch (err) {
        throw new SlackFailure(method, `unreachable (${err instanceof Error ? err.message : "fetch failed"})`);
      }
      if (res.status === 429) {
        const wait = (Number(res.headers.get("retry-after")) || 1) * 1_000;
        if (Date.now() + wait >= deadline) throw new SlackFailure(method, "rate_limited");
        await new Promise((r) => setTimeout(r, wait));
        continue;
      }
      const json = (await res.json().catch(() => null)) as ({ ok?: boolean; error?: string } & T) | null;
      if (!json) throw new SlackFailure(method, `HTTP ${res.status} with no JSON`);
      if (!json.ok) throw new SlackFailure(method, json.error ?? "unknown_error");
      return json;
    }
  };
}

async function lookupUser(call: Call, email: string): Promise<string | null> {
  try {
    const { user } = await call<{ user: { id: string; deleted?: boolean } }>("users.lookupByEmail", { email });
    return user.deleted ? null : user.id;
  } catch (err) {
    if (err instanceof SlackFailure && err.error === "users_not_found") return null;
    throw err;
  }
}

type Page = { response_metadata?: { next_cursor?: string } };

async function memberIds(call: Call, channel: string): Promise<Set<string>> {
  const members = new Set<string>();
  let cursor = "";
  do {
    const page = await call<{ members: string[] } & Page>("conversations.members", {
      channel,
      limit: "1000",
      ...(cursor ? { cursor } : {}),
    });
    for (const m of page.members) members.add(m);
    cursor = page.response_metadata?.next_cursor ?? "";
  } while (cursor);
  return members;
}

/** A private channel the bot is in, by name; the API lists no private channel it has not been added to. */
async function findPrivateChannel(call: Call, name: string): Promise<string | null> {
  let cursor = "";
  do {
    const page = await call<{ channels: { id: string; name: string }[] } & Page>("conversations.list", {
      types: "private_channel",
      exclude_archived: "true",
      limit: "1000",
      ...(cursor ? { cursor } : {}),
    });
    const hit = page.channels.find((c) => c.name === name);
    if (hit) return hit.id;
    cursor = page.response_metadata?.next_cursor ?? "";
  } while (cursor);
  return null;
}

/** The administrators' channel, made private if it does not exist, with the bot in it. */
async function ensureAdminChannel(call: Call): Promise<string> {
  const stored = await cachedSlackChannel(ADMIN_CHANNEL);
  if (stored) {
    try {
      const { channel } = await call<{ channel: { is_archived?: boolean } }>("conversations.info", { channel: stored });
      if (!channel.is_archived) return stored;
    } catch (err) {
      if (!(err instanceof SlackFailure) || err.error !== "channel_not_found") throw err;
    }
    await forgetSlackChannel(ADMIN_CHANNEL);
  }

  const found = await findPrivateChannel(call, ADMIN_CHANNEL);
  if (found) {
    await saveSlackChannel(ADMIN_CHANNEL, found, false);
    return found;
  }
  try {
    const { channel } = await call<{ channel: { id: string } }>("conversations.create", {
      name: ADMIN_CHANNEL,
      is_private: "true",
    });
    await saveSlackChannel(ADMIN_CHANNEL, channel.id, true);
    return channel.id;
  } catch (err) {
    if (err instanceof SlackFailure && err.error === "name_taken") {
      throw new Error(`${ADMIN_CHANNEL} exists, but the bot is not in it: add the Slack app to it`);
    }
    throw err;
  }
}

/** Puts every administrator with a Slack account in the channel, leaving anyone already there. */
async function gather(call: Call, channel: string, admins: Admin[]): Promise<void> {
  const present = await memberIds(call, channel);
  const missing = admins.flatMap((a) => (a.slackUserId && !present.has(a.slackUserId) ? [a.slackUserId] : []));
  for (let i = 0; i < missing.length; i += 1000) {
    await call("conversations.invite", { channel, users: missing.slice(i, i + 1000).join(","), force: "true" });
  }
}

async function botToken(): Promise<string | null> {
  const sealed = await slackInstallationToken();
  if (sealed) return openSecret(sealed);
  return process.env.SLACK_BOT_TOKEN?.trim() || null;
}

/* ------------------------------------------------------------------ */
/* The notices                                                         */
/* ------------------------------------------------------------------ */

async function send(runId: string, kind: BuildNotice): Promise<string> {
  const base = appUrl();
  if (!base) return "no APP_URL, so there is no page to link to";
  const run = await runNoticeContext(runId);
  if (!run) return "the run is gone";

  const live = await slackLive();
  const token = await botToken();
  if (!token) return "Slack is not connected";
  const call = caller(token, Date.now() + DEADLINE_MS);

  if (kind === "failed") {
    const admins: Admin[] = [];
    const contacts = await adminContacts();
    if (!live) return `Slack is in dry run; would have alerted ${contacts.length} administrator(s) in ${ADMIN_CHANNEL}`;
    for (const c of contacts) {
      admins.push({ ...c, slackUserId: await lookupUser(call, c.email) });
    }
    const channel = await ensureAdminChannel(call);
    await gather(call, channel, admins);
    await call("chat.postMessage", {
      channel,
      text: failedText(run.name, run.creatorName ?? run.creatorEmail, admins, buildPageUrl(base, runId)),
      unfurl_links: "false",
    });
    return `alerted ${admins.length} administrator(s) in ${ADMIN_CHANNEL}`;
  }

  if (!run.creatorEmail) return "the creator has no email address";
  if (!live) return `Slack is in dry run; would have messaged ${run.creatorEmail}`;
  const id = await lookupUser(call, run.creatorEmail);
  if (!id) return `${run.creatorEmail} is not in Slack`;
  // A user id opens the bot's direct message with them.
  await call("chat.postMessage", {
    channel: id,
    text: kind === "started" ? startedText(run.name, buildPageUrl(base, runId)) : readyText(run.name, userPageUrl(base, runId)),
    unfurl_links: "false",
  });
  return `messaged ${run.creatorEmail}`;
}

/**
 * Whether the bot's token still works, for the routine checks: `auth.test` is
 * Slack's own "who am I". "not connected" when there is no token to try.
 */
export async function slackAuthTest(): Promise<{ ok: true; team: string } | { ok: false; error: string }> {
  const token = await botToken();
  if (!token) return { ok: false, error: "not connected" };
  try {
    const call = caller(token, Date.now() + DEADLINE_MS);
    const { team } = await call<{ team?: string }>("auth.test", {});
    return { ok: true, team: team ?? "" };
  } catch (err) {
    return { ok: false, error: err instanceof SlackFailure ? err.error : err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Post a message to the administrators' channel, tagging every administrator
 * who is in Slack, for anything that is not one run's build: the routine
 * checks. Says what happened in words, and whether anything was posted;
 * throws only when Slack itself does. Not connected, or in dry run, it sends
 * nothing and says what it would have done.
 */
export async function notifyAdmins(body: string): Promise<{ sent: boolean; outcome: string }> {
  const token = await botToken();
  if (!token) return { sent: false, outcome: "Slack is not connected" };
  const contacts = await adminContacts();
  if (!(await slackLive())) {
    return { sent: false, outcome: `Slack is in dry run; would have alerted ${contacts.length} administrator(s) in ${ADMIN_CHANNEL}` };
  }

  const call = caller(token, Date.now() + DEADLINE_MS);
  const admins: Admin[] = [];
  for (const c of contacts) admins.push({ ...c, slackUserId: await lookupUser(call, c.email) });
  const channel = await ensureAdminChannel(call);
  await gather(call, channel, admins);
  const tags = admins.flatMap((a) => (a.slackUserId ? [`<@${a.slackUserId}>`] : []));
  await call("chat.postMessage", {
    channel,
    text: [`:rotating_light: ${tags.join(" ")}`.trimEnd(), body].join("\n"),
    unfurl_links: "false",
  });
  return { sent: true, outcome: `alerted ${admins.length} administrator(s) in ${ADMIN_CHANNEL}` };
}

/**
 * Sends one notice about a run and records how it went on the run's log and
 * audit trail. Never throws.
 */
export async function notifyBuild(runId: string, kind: BuildNotice): Promise<void> {
  const action = `runner.slack.${kind}`;
  try {
    const outcome = await send(runId, kind);
    await log(runId, "system", `Slack (${kind}): ${outcome}`);
    await recordRunAudit(runId, action, `Slack notice: ${outcome}.`, "succeeded", { kind });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`slack notice ${kind} for ${runId}:`, err);
    await log(runId, "system", `Slack (${kind}) failed: ${message}`).catch(() => {});
    await recordRunAudit(runId, action, "Could not send a Slack notice.", "failed", { kind, error: message }).catch(() => {});
  }
}

/**
 * Tells whoever asked for a capture that it is done, in a direct message from
 * Val with a link to the capture. Best-effort like every notice here: never
 * throws, and says how it went on the run's log when the run is still there.
 */
export async function notifyCapture(captureId: string, ok: boolean): Promise<void> {
  const context = await captureNoticeContext(captureId).catch(() => null);
  const record = async (outcome: string) => {
    if (context?.runId) await log(context.runId, "system", `Slack (capture): ${outcome}`).catch(() => {});
  };
  try {
    const base = appUrl();
    if (!context) return;
    if (!base) return await record("no APP_URL, so there is no page to link to");
    if (!context.email) return await record("the person who asked has no email address");
    if (!(await slackLive())) return await record(`Slack is in dry run; would have messaged ${context.email}`);
    const token = await botToken();
    if (!token) return await record("Slack is not connected");
    const call = caller(token, Date.now() + DEADLINE_MS);
    const id = await lookupUser(call, context.email);
    if (!id) return await record(`${context.email} is not in Slack`);
    await call("chat.postMessage", {
      channel: id,
      text: captureText(context.workshop, ok, capturePageUrl(base, captureId)),
      unfurl_links: "false",
    });
    await record(`messaged ${context.email}`);
  } catch (err) {
    console.error(`slack capture notice for ${captureId}:`, err);
    await record(`failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}
