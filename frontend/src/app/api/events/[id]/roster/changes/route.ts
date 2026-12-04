/**
 * Who a refresh would add to the roster and who it would drop, without changing it: by the event's own spaces, or
 * by `required`, `optional` and `ignored` given in their place, each a comma-separated list of rule group ids. A
 * `ruleGroupId` alone, as callers sent before the spaces, is one group in Required.
 */

import { NextResponse } from "next/server";
import { ROSTER_SPACES } from "@/db/schema";
import { previewRosterChanges } from "@/lib/events/roster";
import { NO_SPACES, rosterSpacesSchema, type RosterSpaceIds } from "@/lib/events/roster-spaces";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";

const ids = (value: string | null) => (value ? value.split(",").filter(Boolean) : []);

/** The spaces asked for, null for the event's own, or "invalid" for ones that are not spaces. */
function askedSpaces(search: URLSearchParams): RosterSpaceIds | null | "invalid" {
  if (ROSTER_SPACES.some((s) => search.has(s))) {
    const parsed = rosterSpacesSchema.safeParse(Object.fromEntries(ROSTER_SPACES.map((s) => [s, ids(search.get(s))])));
    return parsed.success ? parsed.data : "invalid";
  }
  const legacy = search.get("ruleGroupId");
  if (legacy === null) return null;
  const parsed = rosterSpacesSchema.safeParse({ ...NO_SPACES, required: ids(legacy) });
  return parsed.success ? parsed.data : { ...NO_SPACES };
}

export async function GET(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "view");
  if (gate.error) return gate.error;

  const spaces = askedSpaces(new URL(req.url).searchParams);
  if (spaces === "invalid") return NextResponse.json({ error: "invalid" }, { status: 400 });
  const changes = await previewRosterChanges(gate.eventId, spaces ?? undefined);
  if (!changes) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json(changes);
}
