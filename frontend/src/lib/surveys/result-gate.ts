/**
 * Who may read a survey's results: a bootcamp's, anyone who can use Training,
 * as on Survey Results; an event's, anyone who can view that event, as on its
 * Surveys tab. Generating an AI summary takes a Training administrator, or
 * Edit on the event.
 */

import "server-only";

import type { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { requireEventLevel } from "@/lib/events/route-gate";
import { canManageTrainingSettings, canUseTraining } from "@/lib/roles";
import { surveyEventOf } from "@/lib/surveys/event-surveys";

/** The caller's refusal, or null when they may go on; a survey that does not exist is left for the route to answer. */
export async function requireSurveyResults(
  req: Request,
  kind: "daily" | "superlatives",
  surveyId: string,
  action: "read" | "summarize" = "read",
): Promise<{ error: NextResponse | null }> {
  const eventId = await surveyEventOf(kind, surveyId);
  if (eventId) {
    const { error } = await requireEventLevel(req, eventId, action === "read" ? "view" : "edit");
    return { error };
  }
  const { error } = await requireCaller(req, action === "read" ? canUseTraining : canManageTrainingSettings);
  return { error };
}
