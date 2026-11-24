import {
  claimDueBuildRetries,
  claimDueScheduledRuns,
  deadBuilds,
  deferBuildRetry,
  failDeadBuild,
  log,
  MAX_AUTO_RETRIES,
  restartDeadBuild,
  setScheduledBack,
} from "./db.js";
import { notifyBuild } from "./slack-notice.js";
import { triggerRunnerJob } from "./trigger.js";

/**
 * Provision every scheduled run whose start time has arrived. Each is claimed
 * atomically, then handed to its own tf-runner execution (isolated per run).
 */
export async function provisionDue(): Promise<void> {
  const due = await claimDueScheduledRuns();
  if (due.length === 0) {
    console.log("scheduler: nothing due");
    return;
  }
  console.log(`scheduler: provisioning ${due.length} due workshop(s)`);

  for (const { id } of due) {
    try {
      await log(
        id,
        "system",
        "Start time is near — the scheduler picked this up early; provisioning is starting so it's ready by the scheduled start.",
      );
      await triggerRunnerJob(id);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await log(id, "stderr", `could not start provisioning, will retry: ${message}`);
      await setScheduledBack(id);
    }
  }
}

/**
 * Restart builds that stopped without finishing, and start the automatic
 * retries that have come due.
 *
 * A build that fails on something a retry can fix schedules its own retry
 * (`scheduleBuildRetry`); one that is killed cannot, so this finds it by its
 * heartbeat instead (`deadBuilds`). Either way the restart is the same
 * `tf-runner` execution a person's Retry button starts, and it resumes from
 * what the earlier attempt built. A build out of automatic retries is failed
 * and the administrators are told, exactly as a build that failed outright is.
 */
export async function resumeBuilds(): Promise<void> {
  for (const dead of await deadBuilds()) {
    if (dead.auto_retries < MAX_AUTO_RETRIES) {
      await log(
        dead.id,
        "stderr",
        `${capitalise(dead.reason)}; restarting it (automatic retry ${dead.auto_retries + 1} of ${MAX_AUTO_RETRIES}).`,
      );
      await restartDeadBuild(dead.id);
    } else {
      const error =
        `${capitalise(dead.reason)}, and it has already been restarted ${MAX_AUTO_RETRIES} time(s). ` +
        `Whatever it built is kept; press Retry to try again.`;
      await log(dead.id, "stderr", error);
      await failDeadBuild(dead.id, dead.live, error);
      if (!dead.live) await notifyBuild(dead.id, "failed");
    }
  }

  const due = await claimDueBuildRetries();
  if (due.length > 0) console.log(`scheduler: retrying ${due.length} build(s)`);
  for (const { id } of due) {
    try {
      await log(id, "system", "Starting the automatic retry.");
      await triggerRunnerJob(id);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await log(id, "stderr", `could not start the automatic retry, will try again in five minutes: ${message}`);
      await deferBuildRetry(id);
    }
  }
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
