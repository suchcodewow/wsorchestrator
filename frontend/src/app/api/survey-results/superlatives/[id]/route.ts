/** One superlatives survey's results, a Bootcamp's or an event's: the votes on each superlative. */

import { NextResponse } from "next/server";
import { requireSurveyResults } from "@/lib/surveys/result-gate";
import { getSuperlativeResult } from "@/lib/surveys/superlatives";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  const { id } = await params;
  const { error } = await requireSurveyResults(req, "superlatives", id);
  if (error) return error;

  const survey = await getSuperlativeResult(id);
  if (!survey) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ survey });
}
