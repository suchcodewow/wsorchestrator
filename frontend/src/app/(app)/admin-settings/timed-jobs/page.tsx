/** The timed jobs: their schedules, last runs and switches, and what the routine checks last found. */

import { listRoutineChecks, listTimedJobs } from "@/lib/timed-jobs";
import { TimedJobsView } from "./timed-jobs-view";

export default async function TimedJobsPage() {
  const [jobs, checks] = await Promise.all([listTimedJobs(), listRoutineChecks()]);
  return <TimedJobsView jobs={jobs} checks={checks} />;
}
