/** The timed jobs, with when each runs, whether it is on and how its last run went, and what the routine checks last found. */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { canManageTimedJobs } from "@/lib/roles";
import { listRoutineChecks, listTimedJobs } from "@/lib/timed-jobs";

export async function GET(req: Request) {
  const { error } = await requireCaller(req, canManageTimedJobs);
  if (error) return error;
  const [jobs, checks] = await Promise.all([listTimedJobs(), listRoutineChecks()]);
  return NextResponse.json({ jobs, checks });
}
