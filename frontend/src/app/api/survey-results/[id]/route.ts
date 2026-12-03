/** One daily survey's results, a bootcamp's or an event's: how each session was rated, and its responses a page at a time. */

import { NextResponse } from "next/server";
import { SURVEY_RESPONSE_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { requireSurveyResults } from "@/lib/surveys/result-gate";
import { getSurveyResult, listSurveyResponses } from "@/lib/surveys/surveys";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  const { id } = await params;
  const { error } = await requireSurveyResults(req, "daily", id);
  if (error) return error;

  const survey = await getSurveyResult(id);
  if (!survey) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const query = parseListQuery(new URL(req.url).searchParams, SURVEY_RESPONSE_LIST);
  const { rows, page, hasMore } = await listSurveyResponses(id, query);
  return NextResponse.json({ survey, responses: rows, page, hasMore });
}
