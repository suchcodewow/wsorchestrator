/** The published Mindtickle modules an Automation cell can assign. */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { listMindtickleModules } from "@/lib/iris/automation";
import { MindtickleError, mindtickleConfig } from "@/lib/canary-wire/mindtickle";
import { canManageIris } from "@/lib/roles";

export async function GET(req: Request) {
  const { error } = await requireCaller(req, canManageIris);
  if (error) return error;
  if (!mindtickleConfig()) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  try {
    return NextResponse.json({ modules: await listMindtickleModules() });
  } catch (err) {
    return NextResponse.json(
      { error: "mindtickle_error", detail: err instanceof MindtickleError ? err.message : undefined },
      { status: 502 },
    );
  }
}
