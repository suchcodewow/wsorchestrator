/**
 * The active bootcamp's Cohort tab's candidates, a page at a time, narrowed to a stage, a
 * track and those who have not RSVP'd, with each one's count and the active bootcamp. The deferred are left
 * out unless `deferred=show` asks for them too, which only Training may; GET /api/cohorts/deferred lists them alone. No scores: those are eVals' and
 * Reporting's. Each member carries `meetings`: where
 * they stand with each picked Google meeting that is for them.
 */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { currentCohortSummary, isCandidateStage, isCurrentTrack, listCurrentCohort } from "@/lib/evals/current-cohort";
import { meetingStatusesFor } from "@/lib/evals/google-meetings";
import { CURRENT_COHORT_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { canSeeCurrentCohort, canUseTraining } from "@/lib/roles";
import { activeBootcamp } from "@/lib/scheduler/bootcamps";

export async function GET(req: Request) {
  const { error, user } = await requireCaller(req, canSeeCurrentCohort);
  if (error) return error;

  const params = new URL(req.url).searchParams;
  const stage = params.get("stage");
  if (stage !== null && !isCandidateStage(stage)) return NextResponse.json({ error: "invalid_stage" }, { status: 400 });
  const track = params.get("track");
  if (track !== null && !isCurrentTrack(track)) return NextResponse.json({ error: "invalid_track" }, { status: 400 });

  const rsvp = params.get("rsvp");
  if (rsvp !== null && rsvp !== "none") return NextResponse.json({ error: "invalid_rsvp" }, { status: 400 });
  const deferredParam = params.get("deferred");
  if (deferredParam !== null && deferredParam !== "show") return NextResponse.json({ error: "invalid_deferred" }, { status: 400 });
  // The deferred are Training's alone, as GET /api/cohorts/deferred is.
  const deferred = deferredParam === "show";
  if (deferred && !canUseTraining(user.access)) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const query = parseListQuery(params, CURRENT_COHORT_LIST);
  const [{ rows, page, hasMore }, { counts, unanswered, syncedAt, cutoffs, deferral }, bootcamp] = await Promise.all([
    listCurrentCohort({ stage, track, unanswered: rsvp === "none", deferred }, query),
    currentCohortSummary(),
    activeBootcamp(),
  ]);
  const statuses = await meetingStatusesFor(rows);
  return NextResponse.json({
    stage,
    track,
    rsvp,
    deferred,
    members: rows.map((m) => ({ ...m, meetings: statuses.get(m.email.trim().toLowerCase()) ?? [] })),
    page,
    hasMore,
    counts,
    unanswered,
    syncedAt,
    cutoffs,
    deferral,
    activeBootcamp: bootcamp,
  });
}
