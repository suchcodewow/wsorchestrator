/** The comments left on one session of a daily survey, with who left each and the rating they gave. */

import { NextResponse } from "next/server";
import { requireSurveyResults } from "@/lib/surveys/result-gate";
import { listSessionComments } from "@/lib/surveys/surveys";

type Params = { params: Promise<{ id: string; sessionId: string }> };

export async function GET(req: Request, { params }: Params) {
  const { id, sessionId } = await params;
  const { error } = await requireSurveyResults(req, "daily", id);
  if (error) return error;

  const result = await listSessionComments(id, sessionId);
  if (!result) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json(result);
}
