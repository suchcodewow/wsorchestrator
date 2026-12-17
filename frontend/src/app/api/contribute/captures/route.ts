/** The caller's captured workshops, and capturing one (again). */

import { NextResponse } from "next/server";
import { z } from "zod";
import { requireCaller } from "@/lib/api-auth";
import { audited, noteAudit } from "@/lib/audit";
import { CONTRIBUTE_STATUS, listCaptures, startCapture } from "@/lib/contribute/captures";
import { CAPTURE_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { canUseWorkshops } from "@/lib/roles";

export async function GET(req: Request) {
  const { error, user } = await requireCaller(req, canUseWorkshops);
  if (error) return error;
  const { rows, page, hasMore } = await listCaptures(user.id, parseListQuery(new URL(req.url).searchParams, CAPTURE_LIST));
  return NextResponse.json({ captures: rows, page, hasMore });
}

const startSchema = z.object({
  runId: z.string().uuid(),
  /** The Harness projects to read; every project in the org when left out. */
  projects: z.array(z.string().min(1).max(128)).max(100).optional(),
});

export const POST = audited(async function POST(req: Request) {
  const { error, user } = await requireCaller(req, canUseWorkshops);
  if (error) return error;

  const parsed = startSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  const projects = parsed.data.projects ? [...new Set(parsed.data.projects)] : null;
  noteAudit({ detail: { runId: parsed.data.runId, projects } });

  const result = await startCapture(user.id, parsed.data.runId, projects);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: CONTRIBUTE_STATUS[result.error] });
  noteAudit({ target: result.capture.id, targetLabel: result.capture.workshopName });
  return NextResponse.json(
    { capture: result.capture, already: result.already, started: result.started },
    { status: result.created ? 201 : 200 },
  );
});
