/** One event's roster, a page at a time, with its counts and hotel nights; and adding someone to it by hand. */

import { NextResponse } from "next/server";
import { z } from "zod";
import { EVENT_LIMITS, ROSTER_ATTENDANCE } from "@/db/schema";
import { audited } from "@/lib/audit";
import {
  ROSTER_FILTERS,
  ROSTER_STATUS_FOR,
  addEmployee,
  addGuest,
  hotelNights,
  listRoster,
  rosterCounts,
  type RosterFilter,
} from "@/lib/events/roster";
import { leadersAwaiting } from "@/lib/events/leader-choice";
import { rosterCsv } from "@/lib/events/roster-csv";
import { requireEventLevel, type IdParams } from "@/lib/events/route-gate";
import { leaderOrg } from "@/lib/events/team-details";
import { EVENT_ROSTER_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";

export async function GET(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "view");
  if (gate.error) return gate.error;

  const search = new URL(req.url).searchParams;
  const asked = search.get("filter");
  const filter: RosterFilter = ROSTER_FILTERS.includes(asked as RosterFilter) ? (asked as RosterFilter) : "in";
  const track = search.get("track");
  const trackId = track && /^[0-9a-f-]{36}$/i.test(track) ? track : null;
  const changedToday = search.get("changed") === "today";
  const format = search.get("format");
  if (format !== null && format !== "csv") return NextResponse.json({ error: "invalid_format" }, { status: 400 });
  const under = search.get("org")?.trim();
  const leader = under ? await leaderOrg(gate.user, under) : null;
  if (leader && !leader.ok) return NextResponse.json({ error: leader.error }, { status: leader.error === "forbidden" ? 403 : 404 });
  const org = leader?.email ?? null;
  if (format === "csv") {
    const made = await rosterCsv(gate.eventId, search, filter, trackId, changedToday, org);
    if (!made) return NextResponse.json({ error: "not_found" }, { status: 404 });
    const name = `${made.eventName}-roster-${filter}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    return new Response(made.csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${name}.csv"`,
        "cache-control": "no-store",
      },
    });
  }
  const [page, counts, nights, awaitingLeaders] = await Promise.all([
    listRoster(gate.eventId, parseListQuery(search, EVENT_ROSTER_LIST), filter, trackId, changedToday, org),
    rosterCounts(gate.eventId, trackId, org),
    hotelNights(gate.eventId),
    leadersAwaiting(gate.eventId),
  ]);
  return NextResponse.json({ people: page.rows, page: page.page, hasMore: page.hasMore, counts, nights, awaitingLeaders });
}

const tracks = z.array(z.string().uuid()).max(EVENT_LIMITS.tracks).optional();
/** Required unless given as optional; the rules never change it. */
const attendance = z.enum(ROSTER_ATTENDANCE).optional();
/** Required or optional on each of `tracks`, by track id. */
const trackAttendance = z.record(z.string().uuid(), z.enum(ROSTER_ATTENDANCE)).optional();

const postSchema = z.union([
  z
    .object({
      email: z.string().trim().email().max(320),
      tracks,
      attendance,
      trackAttendance,
      notes: z.string().max(EVENT_LIMITS.notes).optional(),
    })
    .strict(),
  z
    .object({
      guest: z
        .object({
          firstName: z.string().trim().min(1).max(EVENT_LIMITS.personName),
          lastName: z.string().trim().min(1).max(EVENT_LIMITS.personName),
          role: z.string().trim().min(1).max(EVENT_LIMITS.role),
          email: z.string().trim().email().max(320).nullable().optional(),
          notes: z.string().max(EVENT_LIMITS.notes).optional(),
        })
        .strict(),
      tracks,
      attendance,
      trackAttendance,
    })
    .strict(),
]);

export const POST = audited(async function POST(req: Request, { params }: IdParams) {
  const gate = await requireEventLevel(req, (await params).id, "edit");
  if (gate.error) return gate.error;

  const parsed = postSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });

  const result =
    "email" in parsed.data
      ? await addEmployee(
          gate.eventId,
          gate.user.id,
          parsed.data.email,
          parsed.data.tracks,
          parsed.data.attendance,
          parsed.data.trackAttendance,
          parsed.data.notes,
        )
      : await addGuest(
          gate.eventId,
          gate.user.id,
          parsed.data.guest,
          parsed.data.tracks,
          parsed.data.attendance,
          parsed.data.trackAttendance,
        );
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: ROSTER_STATUS_FOR[result.error] });
  return NextResponse.json({ id: result.id }, { status: 201 });
});
