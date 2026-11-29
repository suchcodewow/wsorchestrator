/** Recent events whose tracks, and their schedules, a new or changed event can copy. */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { trackSources } from "@/lib/events/events";
import { canSeeAllEvents, canUseEvents } from "@/lib/roles";

export async function GET(req: Request) {
  const { error, user } = await requireCaller(req, canUseEvents);
  if (error) return error;

  const except = new URL(req.url).searchParams.get("except");
  const sources = await trackSources(
    { all: canSeeAllEvents(user.access), email: user.email },
    except && /^[0-9a-f-]{36}$/i.test(except) ? except : null,
  );
  return NextResponse.json({ sources });
}
