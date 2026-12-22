import pg from "pg";
import { PROVISION_LEAD_HOURS } from "./config.js";
import { deploymentEnvironment, localRunClause } from "./environment.js";

/** Exported for Contribute's own queries (`contribute/store.ts`); everything else goes through the functions here. */
export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 3,
});

// An idle client whose connection Cloud SQL drops emits `error` on the pool,
// and an EventEmitter error with no listener ends the process — mid-apply, with
// the state lock still held. The pool discards that client by itself; the next
// query opens a fresh connection, so noting it is all there is to do.
pool.on("error", (err) => {
  console.error(`database: an idle connection failed and was discarded: ${err.message}`);
});

export type Cloud = "aws" | "azure" | "gcp";

/** Mirrors the `workshop_mode` enum in the frontend's Drizzle schema. */
export type WorkshopMode = "workshop" | "challenge";

export type RunRow = {
  id: string;
  user_id: string;
  name: string;
  mode: WorkshopMode;
  slug: string;
  user_count: number;
  clouds: Cloud[];
  /**
   * Scenario ids the organizer has selected — the desired state, which the
   * provisioner reconciles against `outputs.scenarios_applied`. Ids, not
   * manifests: the catalog lives on disk (see `scenarios.ts`), and a run can
   * name a scenario the current code no longer ships.
   */
  scenarios: string[];
  status: string;
  org_unit_path: string | null;
  gcp_project_id: string | null;
  state_prefix: string;
  /** Build the Harness org and the catalog only — no Terraform. */
  harness_only: boolean;
  /** Candidate component set to overlay on the baseline, if any. */
  component_set_id: string | null;
  ttl_seconds: number;
  expires_at: Date | null;
  outputs: Record<string, unknown> | null;
  /** How many teardown attempts this run has had, in total. */
  destroy_attempts: number;
  /** Set while an attempt owns this teardown; see `claimDestroy`. */
  destroy_started_at: Date | null;
  /** How many times this build has been restarted on its own; see `scheduleBuildRetry`. */
  auto_retries: number;
  /** The feature flag groups ticked when it was booked; see `feature-flags.ts`. */
  feature_flag_group_ids: string[];
  /** The organizer's saved Harness token this run deploys into; null with a null account is the site's own. */
  harness_token_id: string | null;
  harness_account_id: string | null;
  /** Which org secrets and template sources go into the org; see `loadOrgSecrets` and `loadTemplateSources`. */
  site_org_secrets: boolean;
  my_org_secrets: boolean;
  site_templates: boolean;
  template_source_ids: string[];
  /** The My Content cards ticked when it was booked; see `deployMyContent`. */
  my_content_capture_ids: string[];
};

const RUN_COLUMNS = `id, user_id, name, mode, slug, user_count, clouds, scenarios,
                     status, org_unit_path, gcp_project_id, state_prefix,
                     harness_only, component_set_id, ttl_seconds, expires_at,
                     outputs, destroy_attempts, destroy_started_at, auto_retries,
                     feature_flag_group_ids, harness_token_id, harness_account_id,
                     site_org_secrets, my_org_secrets, site_templates, template_source_ids,
                     my_content_capture_ids`;

/**
 * One run, if this deployment may act on it. A run another deployment created —
 * production's rows in a QA database that imported a backup — reads as absent,
 * so a trigger for one does nothing. See `environment.ts`.
 */
export async function getRun(runId: string): Promise<RunRow | undefined> {
  const { rows } = await pool.query<RunRow>(
    `select ${RUN_COLUMNS} from workshop_runs
      where id = $1 and ${localRunClause(2)}`,
    [runId, deploymentEnvironment()],
  );
  return rows[0];
}

/**
 * Runs the reaper should tear down. Destruction happens for exactly two
 * reasons, and nothing else — a failure never triggers it:
 *
 *   1. Someone asked to delete the workshop in the UI (`delete_requested`).
 *   2. A live (`ready`) workshop has passed its real end time (`expires_at`,
 *      set only when it went ready and only ever pushed later, never to "now").
 *
 * `destroying` is included, but no longer so the teardown can be *retried* — a
 * failed teardown is flagged, not repeated (see `destroy-policy.ts`). It is here
 * because a run mid-attempt is in that status, and because an attempt that was
 * killed leaves the run there with a claim still set: selecting it is what lets
 * `claimDestroy` notice the death and flag it.
 *
 * `destroy_failed` has to be excluded explicitly. A run in that state usually
 * also has `delete_requested` set — that is what started the teardown — so the
 * first clause matches it forever otherwise, and the terminal state would not be
 * terminal. This is the whole of the original bug in one line.
 *
 * Only this deployment's runs. A QA database that imported a production backup
 * holds production's live workshops, and the accounts they name are shared, so
 * this guard is all that keeps QA's reaper from destroying them.
 */
export async function reapableRuns(): Promise<RunRow[]> {
  const { rows } = await pool.query<RunRow>(
    `select ${RUN_COLUMNS}
       from workshop_runs
      where (
              delete_requested
           or status = 'destroying'
           or (status = 'ready' and expires_at is not null and expires_at < now())
            )
        and status <> 'destroy_failed'
        and ${localRunClause(1)}`,
    [deploymentEnvironment()],
  );
  return rows;
}

/**
 * Append a line to a run's log.
 *
 * Retried once, a second later: a log write is the most frequent query a build
 * makes, so it is the one a dropped Cloud SQL connection lands on, and losing
 * the build over a line of output would be the wrong way round. A second
 * failure is thrown, so a database that is really gone still stops the build.
 */
export async function log(runId: string, stream: "stdout" | "stderr" | "system", message: string): Promise<void> {
  const insert = () => pool.query(`insert into run_logs (run_id, stream, message) values ($1, $2, $3)`, [runId, stream, message]);
  try {
    await insert();
  } catch (err) {
    console.error(`database: could not write a log line for ${runId}, retrying: ${err instanceof Error ? err.message : err}`);
    await new Promise((r) => setTimeout(r, 1_000));
    await insert();
  }
}

export type FeatureFlagGroupFlags = { name: string; flags: string[] };

/**
 * The flags of the groups a run was booked with, the site's and its creator's
 * own. A group deleted since is simply missing, and so is one that belongs to
 * someone else, which the app never lets a run name in the first place.
 */
export async function loadFeatureFlagGroups(run: RunRow): Promise<FeatureFlagGroupFlags[]> {
  if (run.feature_flag_group_ids.length === 0) return [];
  const { rows } = await pool.query<FeatureFlagGroupFlags>(
    `select name, flags
       from feature_flag_groups
      where id = any($1::uuid[])
        and (user_id is null or user_id = $2)
      order by lower(name)`,
    [run.feature_flag_group_ids, run.user_id],
  );
  return rows;
}

/* ------------------------------------------------------------------ *
 * The audit trail
 * ------------------------------------------------------------------ */

/**
 * The actor name the frontend shows for these rows; `SYSTEM_ACTORS.runner` in
 * `frontend/src/lib/audit.ts` is the same string.
 */
const AUDIT_ACTOR = "Runner";

type AuditOutcome = "succeeded" | "denied" | "failed";

/**
 * Write one row to the app's audit trail for something the runner did to a
 * run on its own. Called from the state transitions below rather than by their
 * callers, so a new caller cannot forget it.
 *
 * The run's name is copied in by the same statement, so the row still says
 * which workshop it was after the run is deleted — which is why `setDestroyed`
 * writes its row before the delete. Like the frontend's `recordAudit`, this
 * never fails the work it records: a database without `audit_events` yet, or
 * any other error, is logged and dropped.
 */
export async function recordRunAudit(
  runId: string,
  action: string,
  summary: string,
  outcome: AuditOutcome = "succeeded",
  detail?: Record<string, unknown>,
): Promise<void> {
  try {
    await pool.query(
      `insert into audit_events
              (actor_name, via, action, summary, target, target_label, outcome, detail)
       select $2, 'system', $3, $4, id, name, $5::audit_outcome, $6::jsonb
         from workshop_runs
        where id = $1`,
      [runId, AUDIT_ACTOR, action, summary, outcome, detail ? JSON.stringify(detail) : null],
    );
  } catch (err) {
    console.error(`audit: could not record ${action} for ${runId}:`, err);
  }
}

/** Errors are stored whole on the run; the trail keeps enough to search by. */
function errorDetail(error: string): Record<string, unknown> {
  return { error: error.length > 500 ? `${error.slice(0, 500)}…` : error };
}

/**
 * Start (or restart) a provision. The previous attempt's `error` is cleared
 * here rather than on success: a run that failed, was fixed, and re-provisioned
 * would otherwise sit at `ready` still showing the error it no longer has.
 */
export async function setProvisioning(runId: string) {
  await pool.query(`update workshop_runs set status = 'provisioning', error = null, retry_at = null where id = $1`, [runId]);
  await recordRunAudit(runId, "runner.provision.start", "Started provisioning the workshop.");
}

export async function setOrgUnitPath(runId: string, orgUnitPath: string) {
  await pool.query(`update workshop_runs set org_unit_path = $2 where id = $1`, [runId, orgUnitPath]);
}

export async function setApplying(runId: string, projectId: string | null) {
  await pool.query(`update workshop_runs set status = 'applying', gcp_project_id = $2 where id = $1`, [runId, projectId]);
}

export async function setReady(runId: string, outputs: Record<string, unknown>, expiresAt: Date) {
  await pool.query(
    `update workshop_runs
        set status = 'ready', outputs = $2::jsonb, expires_at = $3,
            auto_retries = 0, retry_at = null
      where id = $1`,
    [runId, JSON.stringify(outputs), expiresAt.toISOString()],
  );
  await recordRunAudit(runId, "runner.provision.ready", "Finished provisioning; the workshop is live.", "succeeded", {
    expiresAt: expiresAt.toISOString(),
  });
}

/**
 * Mark a first provision as failed. Deliberately does NOT set `expires_at`: a
 * failure must never make the reaper destroy anything on its own. A failed run
 * sits on the calendar with its error until someone deletes it in the UI, which
 * is what then triggers cleanup of whatever partial resources it created.
 */
export async function setFailed(runId: string, error: string) {
  await pool.query(`update workshop_runs set status = 'failed', error = $2 where id = $1`, [runId, error]);
  await recordRunAudit(runId, "runner.provision.failed", "Provisioning failed.", "failed", errorDetail(error));
}

/**
 * Record a failure on a workshop that was already live (a grow or retry) while
 * leaving it intact: status back to `ready`, the error surfaced, and — crucially
 * — the original `expires_at` untouched. Overwriting that with "now" (as
 * `setFailed` does for a first provision) would hand a healthy workshop to the
 * reaper over a transient hiccup, tearing down accounts and clouds that were
 * fine. The attempted change simply did not take; what already existed stays.
 */
export async function setLiveError(runId: string, error: string) {
  await pool.query(`update workshop_runs set status = 'ready', error = $2 where id = $1`, [runId, error]);
  await recordRunAudit(
    runId,
    "runner.update.failed",
    "A change to the live workshop failed; the workshop was left as it was.",
    "failed",
    errorDetail(error),
  );
}

/* ------------------------------------------------------------------ *
 * Owning a build, and starting it again when it does not finish
 * ------------------------------------------------------------------ */

/**
 * How stale a build's heartbeat has to be before the build counts as dead.
 * A live build beats every `BUILD_HEARTBEAT_MS` (in `run.ts`), so this is six
 * missed beats — long enough that a slow query never reads as a death, short
 * enough that a killed build is restarted within one scheduler tick or two.
 */
export const BUILD_STALE_AFTER = "3 minutes";

/**
 * How long a run may sit `requested` with nothing written to its log, and no
 * heartbeat ever, before the trigger is taken to have gone nowhere. A runner
 * writes its first line within a minute of starting, cold start included.
 */
const TRIGGER_LOST_AFTER = "15 minutes";

/** How many times a build is restarted on its own before a person is told. */
export const MAX_AUTO_RETRIES = 2;

/**
 * Make this execution the only one building `runId`, or report that another
 * live one already is.
 *
 * A heartbeat rather than an advisory lock, for one reason: the claim has to
 * outlive a dropped database connection. A session lock goes with its
 * connection, so a build whose Cloud SQL socket blipped would look abandoned
 * while its tofu was still applying, and a second execution would start on the
 * same state. A heartbeat only goes stale when the process stops beating.
 *
 * The claim is what makes a stale state lock safe to break: see
 * `applyAttemptOutcome`.
 */
export async function claimBuild(runId: string): Promise<boolean> {
  const { rowCount } = await pool.query(
    `update workshop_runs
        set build_heartbeat_at = now()
      where id = $1
        and (build_heartbeat_at is null or build_heartbeat_at < now() - $2::interval)`,
    [runId, BUILD_STALE_AFTER],
  );
  return (rowCount ?? 0) > 0;
}

/** Keep the claim fresh. */
export async function beatBuild(runId: string): Promise<void> {
  await pool.query(`update workshop_runs set build_heartbeat_at = now() where id = $1`, [runId]);
}

/** Let the claim go, on every way out of a build. */
export async function releaseBuild(runId: string): Promise<void> {
  await pool.query(`update workshop_runs set build_heartbeat_at = null where id = $1`, [runId]);
}

/**
 * Put a build that failed on something a retry can fix back in the queue, to
 * start again after `delayMs`.
 *
 * A first provision goes back to `requested`, which the app shows as a build
 * still on its way; a live workshop that failed to apply a change stays `ready`,
 * because it is — what it had is untouched. Either way the error is kept on the
 * row, saying that a retry is coming, and the scheduler's tick starts it
 * (`claimDueBuildRetries`). Nothing is sent to Slack: a retry that succeeds is
 * not news, and the one that does not is told by `setFailed`.
 */
export async function scheduleBuildRetry(runId: string, live: boolean, error: string, delayMs: number): Promise<number> {
  const { rows } = await pool.query<{ auto_retries: number }>(
    `update workshop_runs
        set status = $2::run_status,
            error = $3,
            retry_at = now() + ($4::int * interval '1 millisecond'),
            auto_retries = auto_retries + 1
      where id = $1
      returning auto_retries`,
    [runId, live ? "ready" : "requested", error, delayMs],
  );
  const attempt = rows[0]?.auto_retries ?? 0;
  await recordRunAudit(
    runId,
    "runner.provision.retry",
    `Build stopped; automatic retry ${attempt} of ${MAX_AUTO_RETRIES} scheduled.`,
    "failed",
    {
      ...errorDetail(error),
      delayMs,
    },
  );
  return attempt;
}

/**
 * Builds whose automatic retry has come due, claimed so two scheduler ticks
 * cannot both start one. Only this deployment's runs, and none a live
 * execution is still holding.
 */
export async function claimDueBuildRetries(): Promise<{ id: string }[]> {
  const { rows } = await pool.query<{ id: string }>(
    `update workshop_runs
        set status = 'requested',
            retry_at = null
      where retry_at is not null
        and retry_at <= now()
        and status in ('requested', 'ready', 'failed')
        and (build_heartbeat_at is null or build_heartbeat_at < now() - $1::interval)
        and ${localRunClause(2)}
      returning id`,
    [BUILD_STALE_AFTER, deploymentEnvironment()],
  );
  return rows;
}

/** Try a retry trigger again on the next tick, after the trigger itself failed. */
export async function deferBuildRetry(runId: string): Promise<void> {
  await pool.query(`update workshop_runs set retry_at = now() + interval '5 minutes' where id = $1`, [runId]);
}

export type DeadBuild = { id: string; status: string; auto_retries: number; live: boolean; reason: string };

/**
 * Builds that stopped without saying so: the container was killed (the job's
 * timeout, an OOM, a rolled deploy) or the trigger never started one.
 *
 * Two shapes. A build that claimed its run and then stopped beating is dead the
 * moment the heartbeat goes stale. A run that never got a heartbeat at all is
 * either still waiting for its container or was never picked up, and the only
 * way to tell is silence: nothing in its log for `TRIGGER_LOST_AFTER`. The
 * second shape also covers a build started by a runner from before the
 * heartbeat existed, which logs continuously while it is alive.
 */
export async function deadBuilds(): Promise<DeadBuild[]> {
  const { rows } = await pool.query<DeadBuild>(
    `select r.id, r.status, r.auto_retries, r.expires_at is not null as live,
            case when r.build_heartbeat_at is not null
                 then 'the build stopped reporting (its container was stopped or ran out of time)'
                 else 'the build never started (the request to start it went nowhere)'
            end as reason
       from workshop_runs r
      where r.status in ('requested', 'provisioning', 'applying')
        and r.retry_at is null
        and (
              r.build_heartbeat_at < now() - $1::interval
           or (r.build_heartbeat_at is null
               and coalesce((select max(l.ts) from run_logs l where l.run_id = r.id), r.created_at) < now() - $2::interval)
            )
        -- Only builds that stopped recently. A run left 'requested' for days
        -- before this existed is somebody's abandoned row, and restarting it
        -- would build real accounts nobody is waiting for.
        and coalesce((select max(l.ts) from run_logs l where l.run_id = r.id), r.created_at) > now() - interval '1 day'
        and ${localRunClause(3)}
      limit 100`,
    [BUILD_STALE_AFTER, TRIGGER_LOST_AFTER, deploymentEnvironment()],
  );
  return rows;
}

/** Restart a dead build now: counted like any other automatic retry. */
export async function restartDeadBuild(runId: string): Promise<void> {
  await pool.query(
    `update workshop_runs
        set retry_at = now(), auto_retries = auto_retries + 1, build_heartbeat_at = null
      where id = $1`,
    [runId],
  );
  await recordRunAudit(runId, "runner.provision.restart", "The build stopped without finishing and was restarted.", "failed");
}

/**
 * Give up on a dead build that has had its retries. A live workshop goes back
 * to `ready` with the error, as `setLiveError` would; a first provision fails.
 */
export async function failDeadBuild(runId: string, live: boolean, error: string): Promise<void> {
  await pool.query(`update workshop_runs set build_heartbeat_at = null where id = $1`, [runId]);
  if (live) await setLiveError(runId, error);
  else await setFailed(runId, error);
}

/**
 * Take ownership of a teardown attempt, or report that the last one died.
 *
 * The claim is written *before* any destroy work starts, and cleared on every way
 * out of it — success, or a caught failure. So a claim that is still set means the
 * previous attempt neither finished nor recorded a failure, which for a process is
 * only possible if it was killed: the job timeout, an OOM, a rolled deploy.
 *
 * That inference needs one thing to be sound, and it is the caller's job: this must
 * be called while holding the run's advisory lock. `withRunLock` takes a
 * session-scoped `pg_try_advisory_lock`, which Postgres releases when the
 * connection dies — so if a destroy really is still running elsewhere, the lock is
 * held, the caller never gets here, and the run is skipped rather than declared
 * dead. Holding the lock *and* seeing a claim is proof the claimant is gone.
 *
 * The update is a single statement rather than a read then a write, so two reapers
 * racing the same run cannot both come away thinking they claimed it.
 */
export async function claimDestroy(
  runId: string,
): Promise<{ outcome: "claimed"; attempt: number } | { outcome: "abandoned"; attempts: number }> {
  const { rows } = await pool.query<{ destroy_attempts: number }>(
    `update workshop_runs
        set status = 'destroying',
            destroy_started_at = now(),
            destroy_attempts = destroy_attempts + 1
      where id = $1
        and destroy_started_at is null
      returning destroy_attempts`,
    [runId],
  );
  // The post-increment count, which is this attempt's number. Read from the
  // `returning` rather than from the RunRow the reaper already holds: that was
  // selected before the claim, and two reapers racing the same run would both
  // compute the same stale number from it.
  if (rows.length === 0) {
    // How many attempts the dead one made it, for `MAX_DIED_ATTEMPTS`.
    const prior = await pool.query<{ destroy_attempts: number }>(`select destroy_attempts from workshop_runs where id = $1`, [runId]);
    return { outcome: "abandoned", attempts: prior.rows[0]?.destroy_attempts ?? 1 };
  }
  const attempt = rows[0].destroy_attempts;
  await recordRunAudit(runId, "runner.teardown.start", "Started tearing down the workshop.", "succeeded", {
    attempt,
  });
  return { outcome: "claimed", attempt };
}

/**
 * Hand a teardown back for another tick, without burning it.
 *
 * The mirror of `setDestroyFailed` for the one case that earns a retry — see rule
 * 3 in `destroy-policy.ts`. The run stays in `destroying`, which is a status
 * `reapableRuns` already selects, so nothing needs to schedule the next attempt:
 * the five-minute cron is the backoff, and it is the same interval every recorded
 * recovery of this failure actually used.
 *
 * Clearing the claim is what makes the run eligible rather than abandoned. Were
 * it left set, the next tick would hold the advisory lock, see a claim, and
 * correctly conclude the previous attempt had been killed — flagging the run for
 * a death that never happened.
 *
 * `note` is stored on `error` so the page can explain the pause; `setDestroyed`
 * clears it when the retry works, and `setDestroyFailed` overwrites it when the
 * attempts run out.
 */
export async function setDestroyRetry(runId: string, note: string): Promise<void> {
  await pool.query(
    `update workshop_runs
        set status = 'destroying',
            destroy_started_at = null,
            error = $2
      where id = $1`,
    [runId, note],
  );
  await recordRunAudit(
    runId,
    "runner.teardown.retry",
    "Teardown paused; it is retried on the next reaper tick.",
    "failed",
    errorDetail(note),
  );
}

/**
 * Stop tearing this run down and leave it for a person. The only outcome of a
 * teardown that does not succeed.
 *
 * The error is stored on the row rather than only logged, because the run page
 * shows `error` and nobody reads a log they have no reason to open. `expires_at`,
 * `delete_requested` and the roster are all left exactly as they are: the run may
 * still own cloud resources, and every one of those fields is a record of what
 * there is left to remove. `retryTeardown` in the frontend is what clears this.
 *
 * The claim is released, so a person's retry starts clean. `destroy_attempts` is
 * left for that retry to reset: it is the budget `destroy-policy.ts` spends, and
 * a person who has dealt with the cause has earned the teardown a fresh one.
 */
export async function setDestroyFailed(runId: string, error: string): Promise<void> {
  await pool.query(
    `update workshop_runs
        set status = 'destroy_failed',
            destroy_started_at = null,
            error = $2
      where id = $1`,
    [runId, error],
  );
  await recordRunAudit(runId, "runner.teardown.failed", "Teardown failed and was left for a person.", "failed", errorDetail(error));
}

/**
 * Finish a teardown.
 *
 * A run somebody deleted is removed outright — its accounts and logs go with
 * it through the cascade. The row had to survive this long because it is the
 * only record of what there was to tear down; now that nothing is left, the
 * delete they asked for can actually happen. Everything else is marked
 * destroyed and stays on the calendar.
 *
 * Callers must log *before* calling this: run_logs references the run, so a
 * line written after the delete would have nothing to hang off.
 */
export async function setDestroyed(runId: string) {
  // Before the delete: the row is where the audit entry gets the run's name.
  await recordRunAudit(runId, "runner.teardown.done", "Finished tearing down the workshop.");
  const { rowCount } = await pool.query(`delete from workshop_runs where id = $1 and delete_requested`, [runId]);
  if (rowCount && rowCount > 0) return;

  // The claim is released and the error a previous attempt may have left is
  // cleared: this teardown succeeded, so a row that keeps showing the attempt
  // that did not would be lying about a run with nothing left to tear down.
  // `destroy_attempts` stays — it is the record of how many tries this took.
  await pool.query(
    `update workshop_runs
        set status = 'destroyed',
            destroyed_at = now(),
            destroy_started_at = null,
            error = null
      where id = $1`,
    [runId],
  );
}

/* ------------------------------------------------------------------ *
 * The Harness component catalog
 * ------------------------------------------------------------------ */

/** Mirrors `COMPONENT_KINDS` in the frontend's Drizzle schema. */
export type ComponentKind = "secret_text" | "secret_file" | "connector" | "template";

/**
 * One secret, connector, or template the runner creates in a workshop's org.
 *
 * The row as the runner needs it: `spec`, `requires`, and `dependsOn` come back
 * from `jsonb` already parsed, so nothing here re-parses them.
 */
export type Component = {
  identifier: string;
  kind: ComponentKind;
  scope: string;
  name: string;
  spec: unknown;
  requires: string[];
  dependsOn: string[];
  /** Templates only: the version label this component creates. */
  versionLabel: string;
  builtin: boolean;
};

/** A `jsonb` column that should hold an array of strings, defensively read. */
const stringArray = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

/**
 * The component catalog to deploy: the published baseline, optionally overlaid
 * by one candidate set.
 *
 * The overlay is by identifier, which is what lets a candidate propose
 * *replacing* a baseline component rather than only adding beside it — a
 * contributor fixing the GCP connector proposes a row with that identifier, and
 * the sandbox run applies theirs instead of the baseline's.
 *
 * Ordering here is only for determinism; the real order comes from the
 * dependency graph in `components.ts`.
 */
export async function loadCatalog(setId?: string): Promise<Component[]> {
  const { rows } = await pool.query<{
    identifier: string;
    kind: ComponentKind;
    scope: string;
    name: string;
    spec: unknown;
    requires: unknown;
    depends_on: unknown;
    version_label: string;
    builtin: boolean;
  }>(
    `select distinct on (identifier)
            identifier, kind, scope, name, spec, requires, depends_on,
            version_label, builtin
       from harness_components
      where set_id is null or set_id = $1::uuid
      -- A candidate row wins over the baseline row with the same identifier.
      order by identifier, (set_id is null)`,
    [setId ?? null],
  );

  return rows.map((r) => ({
    identifier: r.identifier,
    kind: r.kind,
    scope: r.scope,
    name: r.name,
    spec: r.spec,
    requires: stringArray(r.requires),
    dependsOn: stringArray(r.depends_on),
    versionLabel: r.version_label,
    builtin: r.builtin,
  }));
}

/* ------------------------------------------------------------------ *
 * Administrator-managed org secrets
 * ------------------------------------------------------------------ */

/** Mirrors `ORG_SECRET_KINDS` in the frontend's Drizzle schema. */
export type OrgSecretKind = "text" | "file";

/**
 * One secret an administrator typed into the settings page, still sealed.
 *
 * Not a catalog `Component`, even though both end up as an org secret. A
 * component carries `${...}` bindings resolved against the run and a place in a
 * dependency graph, because its value is something this run *produced* — an AWS
 * key the apply just minted. These are constants somebody entered once: a
 * licence key, a shared service account, a webhook URL. Nothing about them
 * depends on the run, so they need none of that machinery, and putting them
 * through it would mean a graph node whose only edge is to nothing.
 */
export type OrgSecret = {
  identifier: string;
  kind: OrgSecretKind;
  /** What the file was called when it was uploaded. Null for a text secret. */
  fileName: string | null;
  /** The sealed value — see `secret-box.ts`. */
  secret: Buffer;
};

/**
 * Every org secret the site has, in a stable order.
 *
 * Site-wide, so nothing here is scoped by run: these are applied to every
 * workshop's organization, which is the point of them living in settings rather
 * than on a run.
 */
export async function loadOrgSecrets(run: RunRow): Promise<OrgSecret[]> {
  // The site's when the run took them, the organizer's own when it took those —
  // never anybody else's. The organizer's come last, so one named the same as a
  // site secret is the value that ends up in the org, as on the tokens page.
  const { rows } = await pool.query<{
    identifier: string;
    kind: OrgSecretKind;
    file_name: string | null;
    secret: Buffer;
  }>(
    `select identifier, kind, file_name, secret
       from harness_org_secrets
      where (user_id is null and $1::boolean)
         or (user_id = $2 and $3::boolean)
      order by user_id is not null, identifier`,
    [run.site_org_secrets, run.user_id, run.my_org_secrets],
  );

  return rows.map((r) => ({
    identifier: r.identifier,
    kind: r.kind,
    fileName: r.file_name,
    secret: r.secret,
  }));
}

/* ------------------------------------------------------------------ *
 * Administrator-listed template sources
 * ------------------------------------------------------------------ */

/**
 * One Harness organization the site copies content out of — a row in
 * Settings → Templates.
 *
 * The token is somebody else's, not this deployment's: a source may live in an
 * account the runner's own API key has no standing in, which is why it is
 * carried here (sealed) rather than assumed. `projectIdentifier` is null for a
 * source that names a whole organization; when it names a project, that project
 * is where the content is *read* from — see `org-content.ts` for why it is still
 * written at the workshop org's level.
 */
export type TemplateSource = {
  id: string;
  accountId: string;
  orgIdentifier: string;
  orgName: string | null;
  projectIdentifier: string | null;
  projectName: string | null;
  /** The sealed token — see `secret-box.ts`. */
  secret: Buffer;
};

/**
 * The site's own template sources, in a stable order.
 *
 * Only the site's: a row with a `user_id` belongs to one person and is theirs to
 * deploy into their own Harness account from the tokens page. A workshop is the
 * site's, so it gets the site's, exactly as with the org secrets above.
 */
export async function loadTemplateSources(run: RunRow): Promise<TemplateSource[]> {
  const { rows } = await pool.query<{
    id: string;
    account_id: string;
    org_identifier: string;
    org_name: string | null;
    project_identifier: string;
    project_name: string | null;
    secret: Buffer;
  }>(
    `select id, account_id, org_identifier, org_name,
            project_identifier, project_name, secret
       from harness_template_sources
      where (user_id is null and $1::boolean)
         or (user_id = $2 and id = any($3::uuid[]))
      order by user_id is not null, org_identifier, project_identifier`,
    [run.site_templates, run.user_id, run.template_source_ids],
  );

  return rows.map((r) => ({
    id: r.id,
    accountId: r.account_id,
    orgIdentifier: r.org_identifier,
    orgName: r.org_name,
    // The column is `not null default ''` — an org-wide source is the empty
    // string there, and null is the clearer thing to carry around.
    projectIdentifier: r.project_identifier === "" ? null : r.project_identifier,
    projectName: r.project_name,
    secret: r.secret,
  }));
}

/* ------------------------------------------------------------------ *
 * Administrator-listed GitHub repositories
 * ------------------------------------------------------------------ */

/** Mirrors `REPO_SCOPES` in the frontend's Drizzle schema. */
export type RepoScope = "org" | "project";

/**
 * One GitHub repository every workshop imports into Harness Code.
 *
 * `providerRepo` is the `owner/name` the importer takes; `url` is only what the
 * administrator typed, kept for the log so a failure names the address they
 * would go and check. `scope` decides how many copies get made: `"org"` means
 * one in the workshop's organization, `"project"` means one in every attendee's own
 * project.
 */
export type Repo = {
  identifier: string;
  providerRepo: string;
  scope: RepoScope;
  url: string;
};

/**
 * Every repository the site imports, in a stable order.
 *
 * Site-wide, like the org secrets above and for the same reason: an
 * administrator lists a repository once and every workshop gets it.
 */
export async function loadRepos(): Promise<Repo[]> {
  const { rows } = await pool.query<{
    identifier: string;
    provider_repo: string;
    scope: RepoScope;
    url: string;
  }>(
    `select identifier, provider_repo, scope, url
       from harness_repos
      order by identifier`,
  );

  return rows.map((r) => ({
    identifier: r.identifier,
    providerRepo: r.provider_repo,
    scope: r.scope,
    url: r.url,
  }));
}

/**
 * One thing this run has built, as the UI should name it.
 *
 * `key` is the identity within the run and kind — the cloud for a delegate,
 * the empty string for the one-per-run items — so re-recording updates the row
 * rather than adding another. `done`/`total` are for the things created one at
 * a time: they count up in place instead of writing a row per attendee, which
 * is the pile-up this table exists to avoid.
 */
export type Resource = {
  kind: string;
  key?: string;
  label: string;
  detail?: string | null;
  url?: string | null;
  done?: number;
  total?: number;
};

/**
 * Record something the run has actually created, the moment the provider
 * confirms it.
 *
 * Written as it happens rather than collected at the end: this is what the run
 * page shows an organizer watching a ten-minute build, so a resource that is
 * only reported once everything finishes is a resource they had no way to see.
 *
 * Upsert, because a retried or grown run re-walks ground it already covered
 * and must not list the same cluster twice.
 */
export async function recordResource(runId: string, r: Resource) {
  await pool.query(
    `insert into run_resources (run_id, kind, key, label, detail, url, done, total)
     values ($1, $2, $3, $4, $5, $6, $7, $8)
     on conflict (run_id, kind, key) do update
        set label = excluded.label,
            detail = excluded.detail,
            url = excluded.url,
            done = excluded.done,
            total = excluded.total,
            updated_at = now()`,
    [runId, r.kind, r.key ?? "", r.label, r.detail ?? null, r.url ?? null, r.done ?? null, r.total ?? null],
  );
}

/**
 * Take back a resource recorded as still building, when what was building
 * failed. A finished resource (no count, or done) is left alone, so a retry's
 * failure never erases a cluster that already stands.
 */
export async function clearPendingResource(runId: string, kind: string, key: string) {
  await pool.query(
    `delete from run_resources
      where run_id = $1 and kind = $2 and key = $3 and done is not null and total is not null and done < total`,
    [runId, kind, key],
  );
}

/**
 * Forget what a run built. Called at the end of a teardown: the table says
 * what is standing right now, so rows that outlived their resources would have
 * the page claim a cluster that is gone.
 */
export async function deleteResources(runId: string) {
  await pool.query(`delete from run_resources where run_id = $1`, [runId]);
}

/** Record an attendee account so the organizer can hand out its credentials. */
export async function addAccount(runId: string, email: string, tempPassword: string) {
  await pool.query(
    `insert into workshop_accounts (run_id, email, temp_password)
     values ($1, $2, $3)`,
    [runId, email, tempPassword],
  );
}

/**
 * Email of the user who created a run, so they can be granted account admin —
 * the instructor role the reference script gives a workshop's owner.
 *
 * The `users.email` column is nullable, so a creator without a recorded address
 * comes back undefined and the caller skips the grant rather than failing.
 */
export async function runCreatorEmail(runId: string): Promise<string | undefined> {
  const { rows } = await pool.query<{ email: string | null }>(
    `select u.email
       from workshop_runs r
       join users u on u.id = r.user_id
      where r.id = $1`,
    [runId],
  );
  return rows[0]?.email ?? undefined;
}

export async function accountsFor(runId: string): Promise<{ email: string }[]> {
  const { rows } = await pool.query<{ email: string }>(`select email from workshop_accounts where run_id = $1 order by id`, [runId]);
  return rows;
}

/**
 * Accounts with their temp passwords, for clouds that provision a native user
 * of their own (Azure Entra, AWS IAM) using the same credential the Google
 * account already has. GCP does not need this — its authorization binds the
 * Google identity directly rather than minting a parallel account.
 */
export async function accountsWithPasswordsFor(runId: string): Promise<{ email: string; tempPassword: string }[]> {
  const { rows } = await pool.query<{ email: string; temp_password: string }>(
    `select email, temp_password from workshop_accounts where run_id = $1 order by id`,
    [runId],
  );
  return rows.map((r) => ({ email: r.email, tempPassword: r.temp_password }));
}

/**
 * Record the Entra Temporary Access Pass issued to one attendee.
 *
 * Kept because Entra returns a pass exactly once, at creation — there is no
 * reading it back — and it is the credential the attendee signs into the Azure
 * portal with. Matched on address rather than id because the caller is working
 * from the roster Terraform was given, which is a list of addresses.
 */
export async function setAzureAccessPass(runId: string, email: string, pass: string, expiresAt: Date) {
  await pool.query(
    `update workshop_accounts
        set azure_access_pass = $3, azure_access_pass_expires_at = $4
      where run_id = $1 and email = $2`,
    [runId, email, pass, expiresAt.toISOString()],
  );
}

export async function deleteAccounts(runId: string) {
  await pool.query(`delete from workshop_accounts where run_id = $1`, [runId]);
}

/**
 * Atomically claim scheduled runs due to provision: those whose start time is
 * within `PROVISION_LEAD_HOURS` from now, so everything is built and ready by
 * the time the workshop actually starts. The status='scheduled' guard means
 * two concurrent scheduler executions can't claim the same run twice.
 * Only this deployment's runs; see `reapableRuns`.
 */
export async function claimDueScheduledRuns(): Promise<{ id: string }[]> {
  const { rows } = await pool.query<{ id: string }>(
    `update workshop_runs
        set status = 'requested'
      where status = 'scheduled'
        and scheduled_start is not null
        and scheduled_start <= now() + $1::interval
        and ${localRunClause(2)}
      returning id`,
    [`${PROVISION_LEAD_HOURS} hours`, deploymentEnvironment()],
  );
  for (const { id } of rows) {
    await recordRunAudit(id, "runner.schedule.due", "A scheduled workshop came due and was queued to provision.");
  }
  return rows;
}

/** Put a run back to scheduled so the next tick retries triggering it. */
export async function setScheduledBack(runId: string) {
  await pool.query(`update workshop_runs set status = 'scheduled' where id = $1`, [runId]);
}

/* ------------------------------------------------------------------ *
 * Deployed content's credentials, and taking them back out
 * ------------------------------------------------------------------ */

/**
 * One org secret this site's content deploy left in an account we do not own,
 * with the token that can reach it.
 *
 * The ledger is written by the app (`frontend/src/lib/harness-scrub.ts`) when a
 * deploy puts a real value into somebody else's organization; this is the read
 * the sweep does a week later. `token_secret` is the sealed PAT out of
 * `harness_tokens` — sealed, because opening it is `secret-box.ts`'s job and it
 * should be held in plaintext for as few lines as possible. Null when the token
 * has since been forgotten, which the sweep has to report rather than retry.
 */
export type DueScrub = {
  id: string;
  account_id: string;
  org_identifier: string;
  secret_identifier: string;
  /** `text` or `file` — which Harness endpoint the overwrite has to use. */
  kind: string;
  /** Harness's own `updatedAt` when we wrote it, for the modified-since guard. */
  harness_updated_at: Date | null;
  written_at: Date;
  token_secret: Buffer | null;
};

/**
 * Every deployed secret whose week is up.
 *
 * `pending` rows past their deadline are the normal case. `failed` ones are
 * retried, but no more than hourly: a scrub fails for reasons that pass — a
 * cluster that was unreachable for a minute — and for reasons that never will,
 * like a revoked token, and retrying the second kind every tick would put a
 * doomed request per row into every reaper run for the rest of the deployment's
 * life. An hour is often enough that a transient failure clears on its own and
 * rare enough to be free.
 *
 * A row whose token is gone gets exactly one verdict written and then drops out
 * — `checked_at is null` is the "never reported on" test. Nothing can scrub it,
 * so the useful outcome is the note on the row telling a person to do it by
 * hand, and repeating that note hourly would not make it truer.
 *
 * `scrubbed` and `skipped` are terminal and never selected: the first is done,
 * and the second means the value in Harness belongs to the account's owner now.
 */
export async function dueScrubs(): Promise<DueScrub[]> {
  const { rows } = await pool.query<DueScrub>(
    `select s.id,
            s.account_id,
            s.org_identifier,
            s.secret_identifier,
            s.kind,
            s.harness_updated_at,
            s.written_at,
            t.secret as token_secret
       from harness_deployed_secrets s
       left join harness_tokens t on t.id = s.token_id
      where s.scrub_after < now()
        and (
              s.status = 'pending'
              or (s.status = 'failed'
                  and (s.checked_at is null or s.checked_at < now() - interval '1 hour'))
            )
        and (t.secret is not null or s.checked_at is null)
      order by s.scrub_after`,
  );
  return rows;
}

/** Write down what became of one deployed secret. */
export async function recordScrub(id: string, status: "scrubbed" | "skipped" | "failed", note: string | null): Promise<void> {
  await pool.query(
    `update harness_deployed_secrets
        set status = $2, note = $3, checked_at = now()
      where id = $1`,
    [id, status, note],
  );
  try {
    await pool.query(
      `insert into audit_events
              (actor_name, via, action, summary, target, target_label, outcome, detail)
       select $2, 'system', 'runner.scrub', $3, id,
              org_identifier || '/' || secret_identifier, $4::audit_outcome, $5::jsonb
         from harness_deployed_secrets
        where id = $1`,
      [
        id,
        AUDIT_ACTOR,
        status === "scrubbed"
          ? "Overwrote a deployed secret in a customer's Harness account."
          : status === "skipped"
            ? "Left a deployed secret alone: its owner had changed it."
            : "Could not overwrite a deployed secret.",
        status === "failed" ? "failed" : "succeeded",
        JSON.stringify({ status, note }),
      ],
    );
  } catch (err) {
    console.error(`audit: could not record runner.scrub for ${id}:`, err);
  }
}

/**
 * Namespace for the reaper's per-run advisory locks. Arbitrary — it only has
 * to be distinct from any other advisory lock this database might grow, and
 * pairing it with the run's hash keeps the two-key form from colliding with a
 * bare single-key lock somebody adds later.
 */
const REAP_LOCK_NAMESPACE = 0x52454150; // "REAP"

/** The scrub sweep's single lock. One key, because there is one sweep. */
const SCRUB_LOCK_NAMESPACE = 0x53435242; // "SCRB"

/** How often the lock-holding session is pinged so nothing reaps it as idle. */
const LOCK_KEEPALIVE_MS = 60_000;

/**
 * Run `fn` holding an exclusive lock on `runId`, or skip it (returning false)
 * if another execution already holds one.
 *
 * The reaper fires every few minutes but a teardown can run far longer than
 * that — an AWS account close or a GKE delete is many minutes on its own — so
 * ticks overlap routinely, and `reapableRuns` hands every one of them the same
 * `destroying` row. Without this, two containers tear down one run in
 * parallel: the tofu half collides on the state lock, and the half that has no
 * lock at all (Harness projects, Workspace accounts) double-deletes, so each
 * execution fails on the other's work and the run ping-pongs across ticks
 * instead of finishing.
 *
 * The lock is session-scoped rather than a status column or a lease timestamp,
 * because that makes the crash case correct for free: if the container is
 * killed — the 30-minute job timeout, an OOM — the connection dies with it and
 * Postgres drops the lock, so the next tick picks the run up immediately
 * rather than waiting out a lease that nothing is left alive to renew.
 *
 * Skipping is the right outcome, not a failure: the execution that holds the
 * lock is still working the run, and whatever it doesn't finish is retried on
 * the next tick.
 */
export async function withRunLock(runId: string, fn: () => Promise<void>): Promise<boolean> {
  const client = await pool.connect();
  let locked = false;
  let keepalive: NodeJS.Timeout | undefined;

  try {
    const { rows } = await client.query<{ locked: boolean }>(`select pg_try_advisory_lock($1::int, hashtext($2)) as locked`, [
      REAP_LOCK_NAMESPACE,
      runId,
    ]);
    locked = rows[0]?.locked ?? false;
    if (!locked) return false;

    // The session sits idle for the whole teardown; a periodic ping keeps any
    // connection-idle timeout between here and Postgres from cutting it and
    // silently handing the lock to another execution mid-destroy.
    keepalive = setInterval(() => {
      void client.query("select 1").catch(() => {});
    }, LOCK_KEEPALIVE_MS);

    await fn();
    return true;
  } finally {
    if (keepalive) clearInterval(keepalive);
    if (locked) {
      await client.query(`select pg_advisory_unlock($1::int, hashtext($2))`, [REAP_LOCK_NAMESPACE, runId]).catch(() => {});
    }
    client.release();
  }
}

/**
 * Run `fn` as the only scrub sweep in flight, or skip it (returning false).
 *
 * Overlapping ticks matter more here than they look. Two sweeps that read the
 * same due row both scrub it, and the second one's read shows an `updatedAt` the
 * first one's write moved — which is precisely the signal `modifiedSince` treats
 * as "the account's owner has replaced this", so the row ends up `skipped` with
 * a note blaming a customer for an edit we made ourselves. One lock for the
 * whole sweep rather than one per row: the sweep is short, sequential, and there
 * is nothing to gain from two containers sharing it.
 *
 * Session-scoped for the same reason `withRunLock` is — a killed container drops
 * the lock with its connection instead of leaving a lease nothing will renew.
 *
 * The manual "Scrub now" button in the app does not take this lock, and cannot:
 * it runs in another service, against a pooled connection it does not own. The
 * exposure is a click landing in the same few seconds as a sweep processing that
 * exact row, and the cost is one misleading note on a secret whose value is
 * nonetheless `123` — worth knowing about, not worth a second locking scheme.
 */
export async function withScrubLock(fn: () => Promise<void>): Promise<boolean> {
  const client = await pool.connect();
  let locked = false;
  let keepalive: NodeJS.Timeout | undefined;

  try {
    const { rows } = await client.query<{ locked: boolean }>(`select pg_try_advisory_lock($1::int, hashtext('scrub')) as locked`, [
      SCRUB_LOCK_NAMESPACE,
    ]);
    locked = rows[0]?.locked ?? false;
    if (!locked) return false;

    keepalive = setInterval(() => {
      void client.query("select 1").catch(() => {});
    }, LOCK_KEEPALIVE_MS);

    await fn();
    return true;
  } finally {
    if (keepalive) clearInterval(keepalive);
    if (locked) {
      await client.query(`select pg_advisory_unlock($1::int, hashtext('scrub'))`, [SCRUB_LOCK_NAMESPACE]).catch(() => {});
    }
    client.release();
  }
}

/* ------------------------------------------------------------------ *
 * Importing a production backup (QA only)
 * ------------------------------------------------------------------ */

/**
 * This deployment's runs that still own something in a cloud, Workspace or
 * Harness.
 *
 * A restore replaces every row, and a run's row is the only record of what it
 * built. An import underneath one of these would leave its accounts and orgs
 * standing with nothing left that knows to tear them down. `scheduled` has
 * built nothing yet and `destroyed` has nothing left. Every other status may
 * hold something, `failed` included, which can be a partial build.
 */
export async function runsHoldingResources(): Promise<{ id: string; name: string; status: string }[]> {
  const { rows } = await pool.query<{ id: string; name: string; status: string }>(
    `select id, name, status
       from workshop_runs
      where status not in ('scheduled', 'destroyed')
        and ${localRunClause(1)}
      order by created_at`,
    [deploymentEnvironment()],
  );
  return rows;
}

/**
 * Who has access on this deployment, taken before a restore replaces the
 * users table. The app puts it back afterwards
 * (`frontend/src/lib/production-import.ts`), so importing production's data
 * does not also import production's idea of who administers QA.
 *
 * Only people with some access. Anyone else gets a fresh account at their next
 * sign-in, the same as they would have had anyway.
 */
export type UserSnapshot = {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  workshopRole: string;
  trainingRole: string | null;
  evalsRole: string | null;
  irisRole: string | null;
  eventsRole: string | null;
  isPlatformAdmin: boolean;
  calendarScope: string;
  accounts: { type: string; provider: string; providerAccountId: string }[];
};

export async function snapshotUsers(): Promise<UserSnapshot[]> {
  const { rows } = await pool.query<UserSnapshot>(
    `select u.id,
            u.email,
            u.name,
            u.image,
            u.workshop_role::text        as "workshopRole",
            u.training_role::text    as "trainingRole",
            u.evals_role::text       as "evalsRole",
            u.iris_role::text        as "irisRole",
            u.events_role::text     as "eventsRole",
            u.is_platform_admin      as "isPlatformAdmin",
            u.calendar_scope::text   as "calendarScope",
            coalesce(
              json_agg(json_build_object(
                'type', a.type,
                'provider', a.provider,
                'providerAccountId', a."providerAccountId"
              )) filter (where a.provider is not null),
              '[]'
            ) as accounts
       from users u
       left join accounts a on a."userId" = u.id
      where u.email is not null
        and (u.is_platform_admin
             or u.workshop_role <> 'none'
             or u.training_role is not null
             or u.evals_role is not null
             or u.iris_role is not null
             or u.events_role is not null)
      group by u.id
      order by u.email`,
  );
  return rows;
}

let poolEnded = false;

/**
 * Whether a timed job is switched on, from the Timed Jobs tab under Settings
 * (the frontend's `timed_jobs`). On when it has no row, and on when the table
 * cannot be read: this is bookkeeping, and must never be why the reaper does
 * not reap.
 */
export async function timedJobEnabled(key: string): Promise<boolean> {
  try {
    const { rows } = await pool.query<{ enabled: boolean }>("select enabled from timed_jobs where key = $1", [key]);
    return rows[0]?.enabled ?? true;
  } catch (err) {
    console.warn(`timed job ${key}: could not read its switch, running anyway: ${err instanceof Error ? err.message : err}`);
    return true;
  }
}

/** Records how a timed job's run is going for the Timed Jobs tab; never throws. */
export async function recordTimedJob(
  key: string,
  status: "running" | "succeeded" | "failed" | "skipped",
  detail: string | null,
): Promise<void> {
  try {
    await pool.query(
      `insert into timed_jobs (key, last_started_at, last_finished_at, last_status, last_detail)
       values ($1, now(), case when $2::text = 'running' then null else now() end, $2::text, $3)
       on conflict (key) do update set
         last_started_at = case when $2::text in ('running', 'skipped') then now() else timed_jobs.last_started_at end,
         last_finished_at = case when $2::text = 'running' then null else now() end,
         last_status = $2::text,
         last_detail = $3`,
      [key, status, detail],
    );
  } catch (err) {
    console.warn(`timed job ${key}: could not record its run: ${err instanceof Error ? err.message : err}`);
  }
}

/**
 * Close the pool. Safe to call twice: the import closes it before the restore,
 * which drops every connection under it, and `main` closes it again on the way
 * out.
 */
export async function endPool() {
  if (poolEnded) return;
  poolEnded = true;
  await pool.end();
}

/* ------------------------------------------------------------------ *
 * Slack notices about a build
 * ------------------------------------------------------------------ */

/** The creator of a run, for the Slack notices; null when the run or its creator's address is gone. */
export async function runNoticeContext(
  runId: string,
): Promise<{ name: string; creatorEmail: string | null; creatorName: string | null } | null> {
  const { rows } = await pool.query<{ name: string; email: string | null; user_name: string | null }>(
    `select r.name, u.email, u.name as user_name
       from workshop_runs r
       join users u on u.id = r.user_id
      where r.id = $1`,
    [runId],
  );
  const row = rows[0];
  return row ? { name: row.name, creatorEmail: row.email, creatorName: row.user_name } : null;
}

/** Who asked for a capture, to tell them how it went; null when the capture or its person is gone. */
export async function captureNoticeContext(
  captureId: string,
): Promise<{ workshop: string; email: string | null; runId: string | null } | null> {
  const { rows } = await pool.query<{ workshop_name: string; email: string | null; run_id: string | null }>(
    `select c.workshop_name, u.email, c.run_id
       from contribution_captures c
       join users u on u.id = c.user_id
      where c.id = $1`,
    [captureId],
  );
  const row = rows[0];
  return row ? { workshop: row.workshop_name, email: row.email, runId: row.run_id } : null;
}

/** The sealed bot token of the Slack app's install, if the app has been added to the workspace. */
export async function slackInstallationToken(): Promise<Buffer | null> {
  const { rows } = await pool.query<{ token: Buffer }>("select token from slack_installation");
  return rows[0]?.token ?? null;
}

/**
 * Whether Slack is live rather than in dry run: the one switch on Admin Settings
 * → External Connectors, stored as `slack_sync_live` in `evals_settings`.
 * Anything but an explicit `true` is a dry run, which QA relies on because it
 * shares production's workspace.
 */
export async function slackLive(): Promise<boolean> {
  const { rows } = await pool.query<{ value: string }>("select value from evals_settings where key = 'slack_sync_live'");
  return rows[0]?.value === "true";
}

/** Platform administrators and workshop administrators, with an address and not a test account. */
export async function adminContacts(): Promise<{ email: string; name: string | null }[]> {
  const { rows } = await pool.query<{ email: string; name: string | null }>(
    `select email, name
       from users
      where email is not null
        and not is_test_account
        and (is_platform_admin or workshop_role = 'administrator')
      order by lower(email)`,
  );
  return rows;
}

export async function cachedSlackChannel(name: string): Promise<string | undefined> {
  const { rows } = await pool.query<{ slack_channel_id: string }>("select slack_channel_id from slack_channels where name = $1", [name]);
  return rows[0]?.slack_channel_id;
}

export async function saveSlackChannel(name: string, channelId: string, created: boolean): Promise<void> {
  await pool.query(
    `insert into slack_channels (name, slack_channel_id, created) values ($1, $2, $3)
     on conflict (name) do update set slack_channel_id = excluded.slack_channel_id`,
    [name, channelId, created],
  );
}

export async function forgetSlackChannel(name: string): Promise<void> {
  await pool.query("delete from slack_channels where name = $1", [name]);
}

/* ------------------------------------------------------------------ *
 * Routine checks
 * ------------------------------------------------------------------ */

export type CheckStatus = "ok" | "warn" | "fail" | "skipped";

/** What the last routine check of one thing found, as `routine_checks` keeps it. */
export type StoredCheck = {
  key: string;
  status: CheckStatus;
  detail: string;
  changed_at: Date;
  notified_at: Date | null;
};

/** Every check's last result. A few dozen rows at most, one per thing checked. */
export async function loadRoutineChecks(): Promise<StoredCheck[]> {
  const { rows } = await pool.query<StoredCheck>(
    `select key, status, detail, changed_at, notified_at from routine_checks order by key limit 100`,
  );
  return rows;
}

/**
 * Record one check's result. `changed_at` moves only when the status does, so
 * it says how long something has been broken; `notified_at` moves only when
 * Slack was told, which is what spaces out the reminders.
 */
export async function saveRoutineCheck(key: string, label: string, status: CheckStatus, detail: string, notified: boolean): Promise<void> {
  await pool.query(
    `insert into routine_checks (key, label, status, detail, checked_at, changed_at, notified_at)
     values ($1, $2, $3, $4, now(), now(), case when $5 then now() else null end)
     on conflict (key) do update set
       label = excluded.label,
       status = excluded.status,
       detail = excluded.detail,
       checked_at = now(),
       changed_at = case when routine_checks.status is distinct from excluded.status then now() else routine_checks.changed_at end,
       notified_at = case when $5 then now() else routine_checks.notified_at end`,
    [key, label, status, detail, notified],
  );
}

/** Forget checks that no longer exist, so the page does not show a stale row forever. */
export async function pruneRoutineChecks(keep: string[]): Promise<void> {
  await pool.query(`delete from routine_checks where not (key = any($1::text[]))`, [keep]);
}

export type UpcomingRun = { id: string; name: string; clouds: Cloud[]; scheduled_start: Date; status: string };

/**
 * Workshops starting within `hours` that are not ready yet, soonest first — the
 * ones a broken credential is about to cost. Includes ones already building.
 */
export async function upcomingRuns(hours: number): Promise<UpcomingRun[]> {
  const { rows } = await pool.query<UpcomingRun>(
    `select id, name, clouds, scheduled_start, status
       from workshop_runs
      where status in ('scheduled', 'requested', 'provisioning', 'applying', 'failed')
        and scheduled_start is not null
        and scheduled_start between now() - interval '1 hour' and now() + ($1::int * interval '1 hour')
        and ${localRunClause(2)}
      order by scheduled_start
      limit 100`,
    [hours, deploymentEnvironment()],
  );
  return rows;
}

/**
 * Member accounts live workshops are using, for proving the assume path into
 * one still works. A handful is plenty: the check needs one that answers.
 */
export async function liveAwsAccountIds(): Promise<string[]> {
  const { rows } = await pool.query<{ account: string }>(
    `select outputs->>'aws_account_id' as account
       from workshop_runs
      where status = 'ready'
        and outputs ? 'aws_account_id'
        and ${localRunClause(1)}
      order by created_at desc
      limit 5`,
    [deploymentEnvironment()],
  );
  return rows.map((r) => r.account).filter((a): a is string => typeof a === "string" && /^\d{12}$/.test(a));
}

/** Runs whose teardown stopped for a person, which still hold cloud resources and Workspace seats. */
export async function destroyFailedRuns(): Promise<{ id: string; name: string }[]> {
  const { rows } = await pool.query<{ id: string; name: string }>(
    `select id, name from workshop_runs
      where status = 'destroy_failed' and ${localRunClause(1)}
      order by created_at desc
      limit 100`,
    [deploymentEnvironment()],
  );
  return rows;
}

/** When a timed job last started, for one that throttles itself to a slower cadence than its trigger. */
export async function timedJobLastStarted(key: string): Promise<Date | null> {
  try {
    const { rows } = await pool.query<{ last_started_at: Date | null }>("select last_started_at from timed_jobs where key = $1", [key]);
    return rows[0]?.last_started_at ?? null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ *
 * The organizer's own Harness account
 * ------------------------------------------------------------------ */

/**
 * The saved token a run deploys with, sealed, and the account it belongs to —
 * or null when the token is gone. Only ever the organizer's own: the join on
 * `user_id` is what stops a run from naming somebody else's token.
 */
export async function runHarnessToken(run: RunRow): Promise<{ accountId: string; secret: Buffer } | null> {
  if (!run.harness_token_id) return null;
  const { rows } = await pool.query<{ account_id: string; secret: Buffer }>(
    `select account_id, secret from harness_tokens where id = $1 and user_id = $2`,
    [run.harness_token_id, run.user_id],
  );
  const row = rows[0];
  return row ? { accountId: row.account_id, secret: row.secret } : null;
}
