import { GoogleAuth } from "google-auth-library";
import { accountQuota, assumeRole, awsErrorOf, callerIdentity, envCredentials, organizationAccounts } from "./aws.js";
import { appUrl, notifyAdmins, slackAuthTest } from "./slack-notice.js";
import { awsCfg, azureCfg, gcpCfg, harnessCfg } from "./config.js";
import {
  destroyFailedRuns,
  liveAwsAccountIds,
  loadRoutineChecks,
  log,
  pruneRoutineChecks,
  saveRoutineCheck,
  upcomingRuns,
  type CheckStatus,
  type Cloud,
  type RunRow,
} from "./db.js";
import { workspaceUserCount } from "./directory.js";
import { armGet, azureSignIn, graphGet, tapPolicy } from "./graph.js";
import { harnessPing, latestDelegateImage } from "./harness.js";
import { httpStatusOf, mapConcurrent, summarize } from "./retry.js";

/**
 * Proving, ahead of time, that everything a workshop build leans on still
 * works: every credential the runner holds, the quotas a build spends, and the
 * leftovers that would trip one up.
 *
 * Two callers. `routineChecks` runs every hour on the scheduler's tick and tells
 * the administrators in Slack when something stops working, before a workshop is
 * built on it. `preflight` runs the checks one build needs at the start of that
 * build, so a credential that broke since the last hour fails the build in
 * seconds, with its name, instead of twenty minutes in with half a workshop
 * standing.
 *
 * Every check is read-only and costs nothing: it signs in, reads one thing, and
 * stops. Nothing here creates an account, a project or an org — QA and
 * production share every one of these accounts, so a check that built something
 * would be building it in production.
 */

/** What one check found. */
export type CheckOutcome = {
  status: CheckStatus;
  /** One line a person can act on. */
  detail: string;
  /**
   * Set on a failure that is certain to fail a build that depends on it: a
   * credential refused, a quota with no room. `preflight` stops a build on
   * these and on nothing else, so a check that merely could not run never
   * blocks a workshop.
   */
  blocking?: boolean;
};

type Check = {
  key: string;
  label: string;
  /** The clouds whose builds depend on this, or "all" for every build. */
  needs: Cloud[] | "all";
  /** Whether a build's preflight runs it, not only the hourly sweep. */
  preflight: boolean;
  /** Whether it applies on this deployment at all; a skipped check is reported as such. */
  configured: () => boolean;
  run: (run?: RunRow) => Promise<CheckOutcome>;
};

const ok = (detail: string): CheckOutcome => ({ status: "ok", detail });
const warn = (detail: string): CheckOutcome => ({ status: "warn", detail });
const fail = (detail: string, blocking = false): CheckOutcome => ({ status: "fail", detail, blocking });

/** A refusal of the credential itself, as opposed to the call not getting through. */
const refused = (status: number | undefined) => status === 401 || status === 403;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Warn this long before a credential with an expiry date stops working. */
const EXPIRY_WARNING_DAYS = 14;

/** vCPUs one workshop's AKS cluster takes: one Standard_D4as_v6 node. */
const AKS_VCPUS_PER_WORKSHOP = 4;

/** The quota family the AKS node size is counted in (see `modules/aks/variables.tf`). */
const AKS_VM_FAMILY = process.env.AZURE_AKS_VM_FAMILY?.trim() || "standardDav6Family";

/** A state lock older than this outlived whatever took it. */
const STALE_LOCK_MS = 2 * 60 * 60 * 1000;

const has = (name: string) => !!process.env[name]?.trim();

/** A Google API read as the runner's own service account. */
async function googleGet<T>(url: string): Promise<{ status: number; data?: T }> {
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-platform"] });
  const client = await auth.getClient();
  try {
    const res = await client.request<T>({ url, timeout: 30_000 });
    return { status: res.status, data: res.data };
  } catch (err) {
    const status = httpStatusOf(err);
    if (status === undefined) throw err;
    return { status };
  }
}

function daysUntil(when: Date): number {
  return Math.floor((when.getTime() - Date.now()) / DAY_MS);
}

/* ------------------------------------------------------------------ */
/* The checks                                                          */
/* ------------------------------------------------------------------ */

const CHECKS: Check[] = [
  {
    key: "google-workspace",
    label: "Google Workspace (attendee accounts)",
    needs: "all",
    preflight: true,
    configured: () => has("GOOGLE_WORKSPACE_DOMAIN") && has("GOOGLE_WORKSPACE_ADMIN_EMAIL"),
    run: async () => {
      let count: number;
      try {
        count = await workspaceUserCount();
      } catch (err) {
        const message = summarize(err);
        // A refused delegation is the credential, and certain to fail the
        // build's first step; anything else may be Google having a minute.
        return fail(
          `Directory API: ${message}`,
          /delegation|unauthorized_client|not authorized/i.test(message) || refused(httpStatusOf(err)),
        );
      }
      const limit = Number(process.env.GOOGLE_WORKSPACE_USER_LIMIT);
      if (Number.isFinite(limit) && limit > 0) {
        if (count >= limit) return fail(`The domain holds ${count} of its ${limit} users, so no attendee account can be created`, true);
        if (count >= limit * 0.9) return warn(`The domain holds ${count} of its ${limit} users`);
        return ok(`${count} of ${limit} users`);
      }
      return ok(`${count} users in the domain`);
    },
  },
  {
    key: "harness-api",
    label: "Harness API key",
    needs: "all",
    preflight: true,
    configured: () => has("HARNESS_API_KEY") && has("HARNESS_ACCOUNT_ID"),
    run: async () => {
      const res = await harnessPing();
      if (res.status >= 200 && res.status < 300) return ok(`signed in to account ${harnessCfg().accountId}`);
      if (refused(res.status)) return fail(`Harness refused the API key (HTTP ${res.status}): ${res.text.slice(0, 200)}`, true);
      return fail(`Harness answered HTTP ${res.status || "nothing"}: ${res.text.slice(0, 200)}`);
    },
  },
  {
    key: "harness-delegate-image",
    label: "Harness delegate version",
    needs: "all",
    preflight: false,
    configured: () => has("HARNESS_API_KEY") && harnessCfg().delegatesEnabled && !harnessCfg().delegateImage,
    run: async () => {
      const image = await latestDelegateImage();
      return image
        ? ok(image)
        : warn(
            "Harness would not say which delegate version it supports, so new delegates fall back to the Helm chart's image, which may be expired",
          );
    },
  },
  {
    key: "tfstate-bucket",
    label: "Terraform state bucket",
    needs: "all",
    preflight: true,
    configured: () => has("GCP_TFSTATE_BUCKET"),
    run: async () => {
      const bucket = gcpCfg().stateBucket;
      // List one object rather than read the bucket: the runner holds
      // roles/storage.objectAdmin, which lets it use state but not
      // storage.buckets.get, so reading the bucket answers 403 on a healthy one.
      const res = await googleGet(`https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o?maxResults=1&fields=kind`);
      if (res.status === 200) return ok(`gs://${bucket}`);
      return fail(`gs://${bucket} answered HTTP ${res.status}`, refused(res.status) || res.status === 404);
    },
  },
  {
    key: "tfstate-locks",
    label: "Leftover Terraform state locks",
    needs: "all",
    preflight: false,
    configured: () => has("GCP_TFSTATE_BUCKET"),
    run: async () => {
      const bucket = gcpCfg().stateBucket;
      const res = await googleGet<{ items?: { name: string; timeCreated: string }[] }>(
        `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o?matchGlob=${encodeURIComponent("**.tflock")}&fields=items(name,timeCreated)&maxResults=1000`,
      );
      if (res.status !== 200) return warn(`could not list gs://${bucket} (HTTP ${res.status})`);
      const stale = (res.data?.items ?? []).filter((o) => Date.now() - new Date(o.timeCreated).getTime() > STALE_LOCK_MS);
      if (stale.length === 0) return ok("none");
      // A build releases its own run's stale locks by itself; this is for the
      // ones a teardown would trip over, and a sign something was killed.
      return warn(
        `${stale.length} lock(s) older than two hours: ${stale
          .map((o) => o.name)
          .slice(0, 5)
          .join(", ")}`,
      );
    },
  },
  {
    key: "gcp-billing",
    label: "GCP billing account",
    needs: ["gcp"],
    preflight: true,
    configured: () => has("GCP_BILLING_ACCOUNT_ID"),
    run: async () => {
      const id = gcpCfg().billingAccount.replace(/^billingAccounts\//, "");
      const res = await googleGet<{ open?: boolean; displayName?: string }>(
        `https://cloudbilling.googleapis.com/v1/billingAccounts/${encodeURIComponent(id)}`,
      );
      if (res.status === 200) {
        return res.data?.open === false
          ? fail(`billing account ${id} is closed, so no workshop project can be created`, true)
          : ok(`${res.data?.displayName ?? id} is open`);
      }
      if (res.status === 403) return warn(`the runner cannot read billing account ${id} (HTTP 403), so whether it is open is unknown`);
      return fail(`billing account ${id} answered HTTP ${res.status}`);
    },
  },
  {
    key: "aws-credentials",
    label: "AWS orchestrator key",
    needs: ["aws"],
    preflight: true,
    configured: () => envCredentials() !== null,
    run: async () => {
      const id = await callerIdentity(envCredentials()!);
      if (id.ok) return ok(id.arn);
      return fail(`AWS refused the key: ${awsErrorOf(id.reply)}`, refused(id.reply.status) || id.reply.status === 400);
    },
  },
  {
    key: "aws-account-quota",
    label: "AWS Organizations account quota",
    needs: ["aws"],
    preflight: true,
    configured: () => envCredentials() !== null,
    run: async (run) => {
      const creds = envCredentials()!;
      const accounts = await organizationAccounts(creds);
      if (!accounts.ok) return warn(`could not list the organization's accounts: ${awsErrorOf(accounts.reply)}`);
      // A closed account counts against the quota until AWS removes it, about
      // ninety days later.
      const used = Object.values(accounts.byStatus).reduce((a, b) => a + b, 0);
      const quota = await accountQuota(creds);
      if (!quota.ok) return ok(`${used} account(s) in the organization (the quota could not be read: ${awsErrorOf(quota.reply)})`);
      const left = quota.value - used;
      const summary = `${used} of ${quota.value} accounts used (${Object.entries(accounts.byStatus)
        .map(([s, n]) => `${n} ${s.toLowerCase()}`)
        .join(", ")})`;
      // A build needs one account, or one per competitor in a challenge.
      const needed = run?.mode === "challenge" ? run.user_count : 1;
      if (left < needed) return fail(`${summary}: no room for this build's ${needed} new account(s). Ask AWS to raise L-29A0C5DF.`, true);
      if (left < 5) return warn(`${summary}: room for ${left} more`);
      return ok(summary);
    },
  },
  {
    key: "aws-assume-role",
    label: "AWS access into member accounts",
    needs: ["aws"],
    preflight: false,
    configured: () => envCredentials() !== null,
    run: async () => {
      const accounts = await liveAwsAccountIds();
      if (accounts.length === 0) return { status: "skipped", detail: "no live AWS workshop to try it against" };
      const role = awsCfg().accountAccessRole;
      const reasons: string[] = [];
      for (const account of accounts) {
        const assumed = await assumeRole(envCredentials()!, `arn:aws:iam::${account}:role/${role}`);
        if (assumed.ok) return ok(`assumed ${role} in ${account}`);
        reasons.push(`${account}: ${awsErrorOf(assumed.reply)}`);
      }
      return fail(`could not assume ${role} into any live member account — ${reasons.join("; ")}`);
    },
  },
  {
    key: "azure-signin",
    label: "Azure client secret",
    needs: ["azure"],
    preflight: true,
    configured: () => has("ARM_CLIENT_ID") && has("ARM_CLIENT_SECRET") && has("AZURE_TENANT_ID"),
    run: async () => {
      try {
        await azureSignIn();
        return ok(`signed in as ${azureCfg().clientId}`);
      } catch (err) {
        const message = summarize(err);
        return fail(`Entra refused the runner's sign-in: ${message}`, /AADSTS|invalid_client|\(40[01]\)/.test(message));
      }
    },
  },
  {
    key: "azure-secret-expiry",
    label: "Azure client secret expiry",
    needs: ["azure"],
    preflight: false,
    configured: () => has("ARM_CLIENT_ID") && has("ARM_CLIENT_SECRET") && has("AZURE_TENANT_ID"),
    run: async () => {
      let app: { passwordCredentials?: { displayName?: string; endDateTime?: string }[] } | undefined;
      try {
        app = await graphGet(`/applications(appId='${azureCfg().clientId}')?$select=passwordCredentials`);
      } catch (err) {
        if (refused(httpStatusOf(err))) {
          return { status: "skipped", detail: "reading the expiry needs Application.Read.All on the runner's app registration" };
        }
        throw err;
      }
      const live = (app?.passwordCredentials ?? [])
        .map((c) => ({ name: c.displayName ?? "unnamed", ends: c.endDateTime ? new Date(c.endDateTime) : null }))
        .filter((c) => !c.ends || c.ends.getTime() > Date.now());
      if (live.length === 0) return fail("every client secret on the runner's app registration has expired", true);
      const soonest = live.filter((c) => c.ends).sort((a, b) => a.ends!.getTime() - b.ends!.getTime())[0];
      if (!soonest) return ok("the client secret does not expire");
      const days = daysUntil(soonest.ends!);
      const line = `secret "${soonest.name}" expires ${soonest.ends!.toISOString().slice(0, 10)}`;
      return days < EXPIRY_WARNING_DAYS ? warn(`${line}, in ${days} day(s)`) : ok(line);
    },
  },
  {
    key: "azure-subscription",
    label: "Azure subscription",
    needs: ["azure"],
    preflight: true,
    configured: () => has("AZURE_SUBSCRIPTION_ID") && has("ARM_CLIENT_SECRET"),
    run: async () => {
      const sub = azureCfg().subscriptionId;
      try {
        const res = await armGet<{ state?: string; displayName?: string }>(`/subscriptions/${sub}?api-version=2022-12-01`);
        if (res.state === "Enabled") return ok(`${res.displayName ?? sub} is enabled`);
        return fail(`subscription ${sub} is ${res.state ?? "not enabled"}`, true);
      } catch (err) {
        return fail(`subscription ${sub}: ${summarize(err)}`, refused(httpStatusOf(err)));
      }
    },
  },
  {
    key: "azure-vcpu-quota",
    label: "Azure vCPU quota for AKS",
    needs: ["azure"],
    preflight: true,
    configured: () => has("AZURE_SUBSCRIPTION_ID") && has("ARM_CLIENT_SECRET"),
    run: async (run) => {
      const { subscriptionId, locations } = azureCfg();
      // Only a workshop builds a cluster at the start; a challenge's clusters
      // are its scenarios', and are counted the same way per competitor.
      const clusters = !run ? 1 : run.mode === "challenge" ? (run.scenarios.length > 0 ? run.user_count : 0) : 1;
      if (clusters === 0) return ok("this build makes no cluster");
      const needed = clusters * AKS_VCPUS_PER_WORKSHOP;
      // A build falls back to the next region, so it only fails when none has
      // room; the first region with room is the one to report.
      const results = [];
      for (const location of locations) {
        const res = await armGet<{ value?: { name?: { value?: string }; currentValue?: number; limit?: number }[] }>(
          `/subscriptions/${subscriptionId}/providers/Microsoft.Compute/locations/${location}/usages?api-version=2023-09-01`,
        );
        const rows = ["cores", AKS_VM_FAMILY].map((name) => {
          const row = res.value?.find((u) => u.name?.value === name);
          return { name, left: row ? (row.limit ?? 0) - (row.currentValue ?? 0) : undefined, row };
        });
        const short = rows.some((r) => r.left !== undefined && r.left < needed);
        const summary = rows.map((r) => (r.row ? `${r.name} ${r.row.currentValue}/${r.row.limit}` : `${r.name} not listed`)).join(", ");
        const tight = rows.some((r) => r.left !== undefined && r.left < needed + 2 * AKS_VCPUS_PER_WORKSHOP);
        results.push({ location, short, tight, summary });
      }
      const usable = results.filter((r) => !r.short);
      if (usable.length === 0) {
        return fail(results.map((r) => `${r.summary} in ${r.location}`).join("; ") + `: no room for ${needed} more vCPU(s)`, true);
      }
      const best = usable[0];
      if (best.tight && usable.every((r) => r.tight)) {
        return warn(`${best.summary} in ${best.location}: room for fewer than three more clusters`);
      }
      const unusable = results.filter((r) => r.short).map((r) => r.location);
      return ok(`${best.summary} in ${best.location}` + (unusable.length > 0 ? ` (no room in ${unusable.join(", ")})` : ""));
    },
  },
  {
    key: "azure-access-pass",
    label: "Azure Temporary Access Pass policy",
    needs: ["azure"],
    preflight: false,
    configured: () => has("ARM_CLIENT_SECRET") && azureCfg().tapEnabled,
    run: async () => {
      let policy;
      try {
        policy = await tapPolicy();
      } catch (err) {
        return fail(`could not read the policy (needs Policy.Read.AuthenticationMethod): ${summarize(err)}`);
      }
      if (policy?.state !== "enabled") {
        return fail("Temporary Access Pass is switched off in the tenant, so attendees cannot sign in to the Azure portal");
      }
      return ok(`enabled, ${policy.minimumLifetimeInMinutes}–${policy.maximumLifetimeInMinutes} minutes`);
    },
  },
  {
    key: "github-pat",
    label: "GitHub token (repository imports)",
    needs: "all",
    preflight: false,
    configured: () => has("GITHUB_PAT"),
    run: async () => {
      const res = await fetch("https://api.github.com/user", {
        headers: { Authorization: `Bearer ${process.env.GITHUB_PAT!.trim()}`, "User-Agent": "workshop-orchestrator" },
        signal: AbortSignal.timeout(30_000),
      });
      if (res.status === 401) return fail("GitHub refused the token, so repositories will not be imported into new workshops");
      if (!res.ok) return fail(`GitHub answered HTTP ${res.status}`);
      const login = ((await res.json()) as { login?: string }).login ?? "unknown";
      const expiry = res.headers.get("github-authentication-token-expiration");
      if (!expiry) return ok(`signed in as ${login}`);
      const ends = new Date(expiry.replace(" UTC", "Z").replace(" ", "T"));
      const days = daysUntil(ends);
      const line = `signed in as ${login}; expires ${ends.toISOString().slice(0, 10)}`;
      return days < EXPIRY_WARNING_DAYS ? warn(`${line}, in ${days} day(s)`) : ok(line);
    },
  },
  {
    key: "slack",
    label: "Slack bot",
    needs: "all",
    preflight: false,
    configured: () => true,
    run: async () => {
      const res = await slackAuthTest();
      if (res.ok) return ok(`connected to ${res.team || "the workspace"}`);
      if (res.error === "not connected") return { status: "skipped", detail: "the Slack app is not connected" };
      return fail(`Slack refused the bot token (${res.error}), so no build or routine-check alert can be sent`);
    },
  },
  {
    key: "upcoming-builds",
    label: "Workshops starting within the hour",
    needs: "all",
    preflight: false,
    configured: () => true,
    run: async () => {
      // Builds start `PROVISION_LEAD_HOURS` ahead, so within the hour every
      // workshop should be ready or nearly. One never started, or failed, is
      // behind already; one still building is behind once half an hour is left.
      const behind = (await upcomingRuns(1)).filter(
        (r) => r.status === "scheduled" || r.status === "failed" || r.scheduled_start.getTime() < Date.now() + 30 * 60_000,
      );
      if (behind.length === 0) return ok("none behind schedule");
      return fail(
        `${behind.length} not ready yet: ` +
          behind.map((r) => `${r.name} (${r.status}, starts ${r.scheduled_start.toISOString().slice(11, 16)} UTC)`).join(", "),
      );
    },
  },
  {
    key: "destroy-failed",
    label: "Teardowns waiting for a person",
    needs: "all",
    preflight: false,
    configured: () => true,
    run: async () => {
      const stuck = await destroyFailedRuns();
      if (stuck.length === 0) return ok("none");
      // Each one still holds cloud resources that cost money, and attendee
      // accounts that hold Workspace seats — which is how the domain reaches
      // its user limit and a later build fails.
      return warn(
        `${stuck.length} run(s) in destroy_failed: ${stuck
          .slice(0, 5)
          .map((r) => r.name)
          .join(", ")}${stuck.length > 5 ? ", …" : ""}`,
      );
    },
  },
];

/** Every check's key, in order, for the frontend's listing and for tests. */
export const CHECK_KEYS = CHECKS.map((c) => c.key);

/** Longest one check may take before it counts as failed. */
const CHECK_TIMEOUT_MS = 45_000;

async function runCheck(check: Check, run?: RunRow): Promise<CheckOutcome> {
  if (!check.configured()) return { status: "skipped", detail: "not configured on this deployment" };
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      check.run(run),
      new Promise<CheckOutcome>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer within ${CHECK_TIMEOUT_MS / 1000}s`)), CHECK_TIMEOUT_MS);
      }),
    ]);
  } catch (err) {
    // The check could not run: a network failure, a provider down. Never
    // blocking — only a definite refusal stops a build.
    return fail(`could not check: ${summarize(err)}`);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Run a check, and once more after a pause if it did not pass, so one blip is not an alert. */
async function runCheckSteadily(check: Check, run?: RunRow): Promise<CheckOutcome> {
  const first = await runCheck(check, run);
  if (first.status === "ok" || first.status === "skipped") return first;
  await new Promise((r) => setTimeout(r, 15_000));
  return runCheck(check, run);
}

const dependsOn = (check: Check, clouds: Cloud[]) =>
  check.needs === "all" || (check.needs.length === 0 ? clouds.length === 0 : check.needs.some((c) => clouds.includes(c)));

/* ------------------------------------------------------------------ */
/* Before a build                                                      */
/* ------------------------------------------------------------------ */

/**
 * The checks this one build depends on, at its start.
 *
 * Stops the build only on a blocking failure — a credential the provider
 * refused, a quota with no room — and says which, before anything has been
 * created. Everything else it finds is written to the run's log and the build
 * goes on: a check that could not run is not evidence the build will fail.
 */
export async function preflight(run: RunRow): Promise<void> {
  const relevant = CHECKS.filter((c) => c.preflight && dependsOn(c, run.clouds))
    // A sandbox run creates no Workspace accounts and no cloud.
    .filter((c) => !run.harness_only || c.key === "harness-api");

  const results = await mapConcurrent(relevant, 4, async (check) => ({ check, outcome: await runCheckSteadily(check, run) }));

  const blocking = results.filter((r) => r.outcome.status === "fail" && r.outcome.blocking);
  for (const { check, outcome } of results) {
    if (outcome.status === "ok" || outcome.status === "skipped") continue;
    if (blocking.some((b) => b.check === check)) continue;
    await log(run.id, "system", `Preflight: ${check.label} — ${outcome.detail}. Building anyway.`);
  }
  if (blocking.length > 0) {
    throw new Error(
      `Preflight check failed, so nothing was built: ` +
        blocking.map((b) => `${b.check.label} — ${b.outcome.detail}`).join("; ") +
        `. Fix it and press Retry.`,
    );
  }
  await log(run.id, "system", `Preflight: ${results.length} check(s) passed`);
}

/* ------------------------------------------------------------------ */
/* Every hour                                                          */
/* ------------------------------------------------------------------ */

/** A still-failing check is mentioned again after this long, rather than every hour. */
const REMIND_AFTER_MS = 6 * 60 * 60 * 1000;

const ICON: Record<CheckStatus, string> = { ok: ":white_check_mark:", warn: ":warning:", fail: ":red_circle:", skipped: ":white_circle:" };

/**
 * Run every check, keep each result, and tell the administrators in Slack
 * about anything that stopped working, still is not working after a while, or
 * has recovered. Returns a one-line summary for the Timed Jobs tab.
 *
 * Told on change, not on every run: an hourly message repeating the same
 * expired secret would be muted by the second day, and then the next real
 * failure would be missed too.
 */
export async function routineChecks(): Promise<string> {
  const previous = new Map((await loadRoutineChecks()).map((c) => [c.key, c]));
  const results = await mapConcurrent(CHECKS, 6, async (check) => ({ check, outcome: await runCheckSteadily(check) }));

  const problems: string[] = [];
  const recovered: string[] = [];
  const notify = new Set<string>();

  for (const { check, outcome } of results) {
    const before = previous.get(check.key);
    const bad = outcome.status === "warn" || outcome.status === "fail";
    const wasBad = before?.status === "warn" || before?.status === "fail";
    const changed = before?.status !== outcome.status;
    const due = !before?.notified_at || Date.now() - before.notified_at.getTime() > REMIND_AFTER_MS;

    if (bad && (changed || due)) {
      const since = !changed && before ? ` (since ${before.changed_at.toISOString().slice(0, 16).replace("T", " ")} UTC)` : "";
      problems.push(`${ICON[outcome.status]} *${check.label}*: ${outcome.detail}${since}`);
      notify.add(check.key);
    } else if (wasBad && outcome.status === "ok") {
      recovered.push(`${ICON.ok} *${check.label}* is working again: ${outcome.detail}`);
      notify.add(check.key);
    }
  }

  let sent = false;
  if (problems.length > 0 || recovered.length > 0) {
    const failingClouds = new Set<Cloud>();
    let failingAll = false;
    for (const { check, outcome } of results) {
      if (outcome.status !== "fail") continue;
      if (check.needs === "all") failingAll = true;
      else check.needs.forEach((c) => failingClouds.add(c));
    }
    const atRisk = (await upcomingRuns(24)).filter((r) => failingAll || r.clouds.some((c) => failingClouds.has(c)));

    const base = appUrl();
    const lines = [
      problems.length > 0
        ? `The hourly routine checks found ${problems.length} problem(s) with what workshop builds depend on:`
        : "The hourly routine checks found everything working again:",
      ...problems,
      ...recovered,
      ...(atRisk.length > 0
        ? [
            `Workshops in the next 24 hours that depend on something failing: ` +
              atRisk.map((r) => `${r.name} (${r.scheduled_start.toISOString().slice(0, 16).replace("T", " ")} UTC)`).join(", "),
          ]
        : []),
      ...(base
        ? [`Every check's last result is on <${base.replace(/\/+$/, "")}/admin-settings/timed-jobs|Admin Settings → Timed Jobs>.`]
        : []),
    ];
    try {
      // Marked notified only once it reached Slack: a deployment that connects
      // Slack, or goes live, hears about what is already failing straight away
      // rather than after the reminder interval.
      const { sent: posted, outcome } = await notifyAdmins(lines.join("\n"));
      console.log(`routine checks: Slack: ${outcome}`);
      sent = posted;
    } catch (err) {
      // Nothing else can tell anyone, so it goes to Cloud Logging at error
      // severity and is tried again next hour (nothing is marked notified).
      console.error(`routine checks: could not alert ${problems.length} problem(s) in Slack: ${summarize(err)}`);
    }
  }

  for (const { check, outcome } of results) {
    await saveRoutineCheck(check.key, check.label, outcome.status, outcome.detail, sent && notify.has(check.key));
  }
  await pruneRoutineChecks(CHECK_KEYS);

  const count = (s: CheckStatus) => results.filter((r) => r.outcome.status === s).length;
  return `${count("ok")} passing, ${count("warn")} warning, ${count("fail")} failing, ${count("skipped")} skipped`;
}
