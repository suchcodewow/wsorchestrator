import { featureFlagCfg, harnessCfg } from "./config.js";
import { loadFeatureFlagGroups, log, recordResource, type RunRow } from "./db.js";
import { accountFlagEnvironment } from "./harness.js";

/**
 * Turn on, in the Harness account a workshop deploys into, the feature flags
 * of every group its organizer ticked: the site's (Orchestrator Settings →
 * Flags) and their own (My settings → Flags).
 *
 * Harness keeps account feature flags in its own feature flag service on
 * harness0, where each customer account is a target. Turning a flag on is
 * adding that target to the flag's `true` variation — `Update-FeatureFlag` in
 * `harnessevents.ps1` — and the change takes a few seconds to show, so this
 * reads the account's flags back until every one it set is on, as the
 * reference's wait loop does.
 *
 * Run first in the Harness half of a provision, before the org and its
 * content: a template or connector behind a flag is refused until the flag is
 * on, the reason the reference sets its flags before anything else.
 *
 * Never fatal. A missing token, an unreadable account or a flag Harness no
 * longer has is logged and the build goes on: a room waiting on a workshop is
 * worse off without it than without a preview feature.
 *
 * Nothing is turned back off at teardown. Every workshop shares this account,
 * so a flag one workshop turned on may be one another still running needs — the
 * reference skips its "after event" flags on the shared account for the same
 * reason.
 */
export async function applyFeatureFlags(run: RunRow): Promise<void> {
  const groups = await loadFeatureFlagGroups(run);
  const wanted = [...new Set(groups.flatMap((g) => g.flags))];
  if (wanted.length === 0) {
    if (run.feature_flag_group_ids.length > 0) {
      await log(run.id, "system", "the feature flag groups this workshop was booked with are gone or empty — no flags to set");
    }
    return;
  }

  const cfg = featureFlagCfg();
  if (!cfg.token) {
    await log(
      run.id,
      "stderr",
      `${wanted.length} feature flag(s) from ${groups.map((g) => g.name).join(", ")} skipped — this runner has no HARNESS_FF_TOKEN`,
    );
    return;
  }

  const target = harnessCfg().accountId;
  const guard = await flagEnvironmentFor(target).catch((err): EnvironmentGuard => ({
    ok: false,
    reason: `could not check the account's environment (${err instanceof Error ? err.message : String(err)})`,
  }));
  if (!guard.ok) {
    await log(run.id, "stderr", `${wanted.length} feature flag(s) skipped — ${guard.reason}`);
    return;
  }
  const environment = guard.environment;

  await log(run.id, "system", `Turning on ${wanted.length} feature flag(s) from ${groups.map((g) => g.name).join(", ")} (${environment})`);

  try {
    const before = await flagVariations(environment, target);
    const missing: string[] = [];
    const set: string[] = [];

    const failed: string[] = [];

    for (const flag of wanted) {
      if (before.get(flag) === "true") continue;
      try {
        await setFlagVariation(environment, target, flag, "true");
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err);
        // The reference's sign of a flag Harness has since deleted.
        if (isMissingFlag(text)) missing.push(flag);
        else {
          failed.push(flag);
          await log(run.id, "stderr", `feature flag ${flag} not set — ${text}`);
        }
        continue;
      }
      set.push(flag);
      await log(run.id, "stdout", `feature flag ${flag} -> true`);
    }

    if (missing.length > 0) {
      await log(run.id, "stderr", `feature flag(s) Harness does not have, skipped: ${missing.join(", ")} — remove them from their group`);
    }

    const pending = await waitForFlags(environment, target, set);
    if (pending.length > 0) {
      await log(run.id, "stderr", `feature flag(s) still not on after ${WAIT_MS / 1000}s: ${pending.join(", ")}`);
    }

    const on = wanted.length - missing.length - failed.length - pending.length;
    const already = wanted.length - missing.length - failed.length - set.length;
    await log(run.id, "stdout", `${on} of ${wanted.length} feature flag(s) on (${already} already were)`);
    await recordResource(run.id, {
      kind: "harness_feature_flags",
      label: "Feature flags",
      detail: groups.map((g) => g.name).join(", "),
      done: on,
      total: wanted.length,
    });
  } catch (err) {
    await log(run.id, "stderr", `feature flags not set — ${err instanceof Error ? err.message : String(err)}`);
  }
}

export type EnvironmentGuard = { ok: true; environment: string } | { ok: false; reason: string };

/**
 * The FF environment an account's flags live in, or why none can be trusted.
 *
 * The environment is not a setting: it is wherever the account's own Harness
 * cluster is, read from the account with its own token (`prod-1` → `Prod1`),
 * the way the reference's `Test-Connectivity` does.
 *
 * And the account must already be a target there. The FF service does not
 * refuse a write naming an environment the account is not in: it creates the
 * target and reports success, so the flags land where the account never reads
 * them and read back as on. That is not hypothetical — on 2026-11-29 the
 * HarnessEvents account (cluster prod-1, a Prod1 target since 2025 carrying its
 * SDK's attributes) also had an empty Prod2 target created on 2026-05-03,
 * holding no flags. A target the account's platform evaluates against exists
 * before anybody sets a flag, so requiring one means a wrong environment is
 * refused rather than written to.
 */
export async function flagEnvironmentFor(target: string): Promise<EnvironmentGuard> {
  const environment = await accountFlagEnvironment();
  if (!environment) return { ok: false, reason: "could not read which Harness cluster the account is on" };

  const found = await flagTargetExists(environment, target);
  if (found === "no_environment") {
    return { ok: false, reason: `the account's cluster maps to ${environment}, which the feature flag service has no environment for` };
  }
  if (found === "no_target") {
    return {
      ok: false,
      reason: `the account is not a target in ${environment}, its cluster's environment — refusing to create one, which would set flags the account never reads`,
    };
  }
  return { ok: true, environment };
}

/** Whether `target` is a target in `environment`, read without creating anything. */
export async function flagTargetExists(environment: string, target: string): Promise<"found" | "no_target" | "no_environment"> {
  try {
    await ffRequest("GET", `/cf/admin/targets/${encodeURIComponent(target)}`, { environmentIdentifier: environment });
    return "found";
  } catch (err) {
    return targetLookupOutcome(err instanceof Error ? err.message : String(err));
  }
}

/**
 * What a failed target lookup means, from the FF service's own messages (both
 * seen on 2026-11-29): `No Matching Environment [Prod0] For Project …` and
 * `No Matching Target`. Anything else — an expired token, an outage — is not an
 * answer about the environment, so it is thrown on.
 */
export function targetLookupOutcome(message: string): "no_target" | "no_environment" {
  if (/no matching environment/i.test(message)) return "no_environment";
  if (/no matching target/i.test(message)) return "no_target";
  throw new Error(message);
}

/** What the FF service answers a flag it does not have with, as the reference matches it. */
export const isMissingFlag = (message: string) => /failed to find feature activation/i.test(message);

/** How long to wait for flags just set to read back as on. */
// Seen taking ~22s on 2026-11-29 (PL_UNIFIED_OPT_IN_ENABLED, Prod1).
const WAIT_MS = 90_000;
const POLL_MS = 2_000;

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The flags of `set` that are still not on once the wait is over. */
async function waitForFlags(environment: string, target: string, set: string[]): Promise<string[]> {
  let pending = set;
  const deadline = Date.now() + WAIT_MS;
  while (pending.length > 0 && Date.now() < deadline) {
    await wait(POLL_MS);
    const now = await flagVariations(environment, target);
    pending = pending.filter((flag) => now.get(flag) !== "true");
  }
  return pending;
}

type FlagFeature = {
  identifier: string;
  envProperties?: { variationMap?: { variation: string; targets?: { identifier: string }[] }[] };
};

/**
 * Every flag the FF service knows, with the variation `target` is served, or
 * an empty string where it is on none. `Get-FeatureFlagStatus` in the reference.
 */
export async function flagVariations(environment: string, target: string): Promise<Map<string, string>> {
  const body = (await ffRequest("GET", "/cf/admin/features", {
    environmentIdentifier: environment,
    targetIdentifierFilter: target,
    pageSize: "10000",
  })) as { features?: FlagFeature[] };
  return variationsFor(body.features ?? [], target);
}

/** The variation each feature serves `target`, from a `/cf/admin/features` page. */
export function variationsFor(features: FlagFeature[], target: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const feature of features) {
    const entry = feature.envProperties?.variationMap?.find((v) => v.targets?.some((t) => t.identifier === target));
    out.set(feature.identifier, entry?.variation ?? "");
  }
  return out;
}

/** Serve `variation` of `flag` to `target`. `Update-FeatureFlag` in the reference. */
export async function setFlagVariation(environment: string, target: string, flag: string, variation: string): Promise<void> {
  await ffRequest(
    "PATCH",
    `/cf/admin/targets/${encodeURIComponent(target)}`,
    { environmentIdentifier: environment },
    {
      instructions: [
        {
          kind: "addTargetToFlagsVariationTargetMap",
          parameters: { features: [{ identifier: flag, variation }] },
        },
      ],
    },
  );
}

const ATTEMPTS = 4;

/** One FF admin request, retried on a 5xx or the rate limiter, returning its JSON. */
async function ffRequest(method: "GET" | "PATCH", path: string, query: Record<string, string>, body?: unknown): Promise<unknown> {
  const cfg = featureFlagCfg();
  const params = new URLSearchParams({
    accountIdentifier: cfg.accountId,
    orgIdentifier: cfg.orgId,
    projectIdentifier: cfg.projectId,
    ...query,
  });

  let last = "";
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${cfg.baseUrl}${path}?${params}`, {
        method,
        headers: { "x-api-key": cfg.token, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      });
    } catch (err) {
      last = `could not reach ${cfg.baseUrl} (${err instanceof Error ? err.message : String(err)})`;
      await wait(1000 * 2 ** (attempt - 1));
      continue;
    }

    const text = await res.text();
    if (res.ok) return text ? JSON.parse(text) : {};
    last = `${res.status}: ${messageOf(text)}`;
    if (res.status < 500 && res.status !== 429) break;
    await wait(1000 * 2 ** (attempt - 1));
  }
  throw new Error(`Harness feature flags ${method} ${path} failed (${last})`);
}

function messageOf(text: string): string {
  try {
    return (JSON.parse(text) as { message?: string }).message ?? text;
  } catch {
    return text;
  }
}
