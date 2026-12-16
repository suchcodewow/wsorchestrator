import { runWorkshop } from "./run.js";
import { reap } from "./reap.js";
import { provisionDue, resumeBuilds } from "./schedule.js";
import { routineChecks } from "./checks.js";
import { interruptTerraform } from "./terraform.js";
import { scrubDeployedSecrets } from "./scrub.js";
import { importProduction } from "./import-production.js";
import { contributeDue, prepareRecipes, runCapture } from "./contribute/capture.js";
import { endPool, recordTimedJob, timedJobEnabled, timedJobLastStarted } from "./db.js";

/**
 * Runs one of the two scheduled commands if its switch on the Timed Jobs tab
 * is on, and records how it went there. A failure is recorded and rethrown, so
 * the Cloud Run execution still fails.
 */
async function timed(key: string, work: () => Promise<void | string>) {
  if (!(await timedJobEnabled(key))) {
    console.log(`${key}: switched off on the Timed Jobs tab, skipping`);
    await recordTimedJob(key, "skipped", "Switched off");
    return;
  }
  await recordTimedJob(key, "running", null);
  let detail: void | string;
  try {
    detail = await work();
  } catch (err) {
    await recordTimedJob(key, "failed", err instanceof Error ? err.message : String(err));
    throw err;
  }
  await recordTimedJob(key, "succeeded", detail || null);
}

/**
 * How often the routine checks run. They ride the scheduler's five-minute
 * tick rather than having a Cloud Run job and a deploy step of their own, and
 * run when this long has passed since they last started; a little under the
 * hour, so tick jitter never stretches one gap to an hour and five minutes.
 */
const ROUTINE_CHECK_INTERVAL_MS = 55 * 60_000;

async function routineChecksDue(): Promise<boolean> {
  const last = await timedJobLastStarted(ROUTINE_CHECKS_KEY);
  return !last || Date.now() - last.getTime() >= ROUTINE_CHECK_INTERVAL_MS;
}

/** `lib/timed-jobs-registry.ts` in the frontend names the same key. */
const ROUTINE_CHECKS_KEY = "routine-checks";

/**
 * A build killed by Cloud Run gets SIGTERM before it is stopped for good. Pass
 * it on to tofu as an interrupt, which makes it finish the call in flight,
 * write state and release its lock, so the restarted build resumes cleanly
 * instead of finding a lock and a half-written state.
 */
process.on("SIGTERM", () => {
  const n = interruptTerraform();
  console.error(`SIGTERM: the execution is being stopped; asked ${n} running tofu process(es) to stop cleanly`);
});

/**
 * A promise nobody awaited that rejects ends the process by default, which for
 * a build means mid-apply with the state lock held. Logged instead; the
 * awaited work that matters still fails the build through its own path.
 */
process.on("unhandledRejection", (reason) => {
  console.error("unhandled rejection (kept running):", reason);
});

async function main() {
  const command = process.argv[2] ?? process.env.RUNNER_COMMAND;

  switch (command) {
    case "run": {
      const runId = process.env.RUN_ID;
      if (!runId) throw new Error("RUN_ID env var is required for `run`");
      await runWorkshop(runId);
      break;
    }
    // Two duties on one trigger. Both are "take back what has outlived its
    // welcome", both want to run every few minutes, and the reaper's schedule
    // already exists — a second Cloud Scheduler job and Cloud Run job to
    // overwrite a handful of secrets would be infrastructure to maintain for no
    // difference in behaviour. Runs after the teardowns, and separately, so a
    // Harness account that will not answer cannot cost a workshop its teardown.
    case "reap":
      await timed("reaper", async () => {
        await reap();
        await scrubDeployedSecrets();
      });
      break;
    // The scheduler's tick does three things, each in its own try so one that
    // fails never costs the others their turn: start what is due, restart what
    // stopped, and every hour check that everything a build depends on works.
    case "provision-due": {
      const failures: unknown[] = [];
      await timed("scheduler", async () => {
        try {
          await provisionDue();
        } catch (err) {
          failures.push(err);
        }
        try {
          await resumeBuilds();
        } catch (err) {
          failures.push(err);
        }
        try {
          await contributeDue();
        } catch (err) {
          failures.push(err);
        }
        if (failures.length > 0) throw failures[0];
      }).catch((err: unknown) => failures.push(err));
      if (await routineChecksDue()) {
        await timed(ROUTINE_CHECKS_KEY, routineChecks).catch((err: unknown) => failures.push(err));
      }
      if (failures.length > 0) throw failures[0];
      break;
    }
    // QA only, and it refuses anywhere else. Started from QA's Backups page as
    // a tf-runner execution with this as its args.
    case "import-production":
      await importProduction();
      break;
    // Contribute: read a live workshop and fold what changed into its capture,
    // then prepare whatever was already kept. Started by the app when someone
    // presses Capture; the scheduler's tick picks up one that never started.
    case "capture": {
      const captureId = process.env.CAPTURE_ID;
      if (!captureId) throw new Error("CAPTURE_ID env var is required for `capture`");
      await runCapture(captureId);
      break;
    }
    // Contribute: write the recipes for changes someone just added to My Content.
    case "prepare": {
      const captureId = process.env.CAPTURE_ID;
      if (!captureId) throw new Error("CAPTURE_ID env var is required for `prepare`");
      await prepareRecipes(captureId);
      break;
    }
    default:
      throw new Error(
        `unknown command "${command}" (expected "run", "reap", "provision-due", "import-production", "capture", or "prepare")`,
      );
  }
}

main()
  .then(() => endPool())
  .catch(async (err) => {
    console.error(err);
    await endPool().catch(() => {});
    process.exit(1);
  });
