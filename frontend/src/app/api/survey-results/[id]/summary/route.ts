/** Generate AI Summary on a daily survey's results: Claude's summary of each session it asked about, kept on the survey. */

import { NextResponse } from "next/server";
import { audited } from "@/lib/audit";
import { requireSurveyResults } from "@/lib/surveys/result-gate";
import { SUMMARY_STATUS_FOR, summarizeSurvey } from "@/lib/surveys/survey-summary";

export const maxDuration = 300;

type Params = { params: Promise<{ id: string }> };

export const POST = audited(async function POST(req: Request, { params }: Params) {
  const { id } = await params;
  const { error } = await requireSurveyResults(req, "daily", id, "summarize");
  if (error) return error;

  const result = await summarizeSurvey(id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: SUMMARY_STATUS_FOR[result.error] });
  return NextResponse.json({ summaries: result.summaries, summarizedAt: result.summarizedAt });
});
