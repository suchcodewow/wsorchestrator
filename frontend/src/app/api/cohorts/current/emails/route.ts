/** Every email address on the Cohort tab for a stage, track, RSVP filter, the deferred toggle and search: what the tab's copy button copies. */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { isCandidateStage, isCurrentTrack, listCurrentCohortEmails } from "@/lib/evals/current-cohort";
import { canSeeCurrentCohort, canUseTraining } from "@/lib/roles";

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

  const emails = await listCurrentCohortEmails({ stage, track, unanswered: rsvp === "none", deferred }, params.get("q")?.trim() ?? "");
  return NextResponse.json({ stage, track, rsvp, deferred, emails });
}
