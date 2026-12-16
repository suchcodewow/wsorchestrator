/** Events, a page at a time, and creating one with its tracks and Additional Staff. */

import { NextResponse } from "next/server";
import { requireCaller } from "@/lib/api-auth";
import { audited } from "@/lib/audit";
import { EVENT_STATUS_FOR, createEvent, eventInputSchema, listEvents } from "@/lib/events/events";
import { unreadableSource } from "@/lib/events/copy-check";
import { EVENT_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { canCreateEvents, canManageEvents, canSeeAllEvents, canUseEvents } from "@/lib/roles";

export async function GET(req: Request) {
  const { error, user } = await requireCaller(req, canUseEvents);
  if (error) return error;

  const params = new URL(req.url).searchParams;
  const { rows, page, hasMore } = await listEvents(
    parseListQuery(params, EVENT_LIST),
    { all: canSeeAllEvents(user.access), email: user.email },
    params.get("complete") === "1",
  );
  return NextResponse.json({ events: rows, page, hasMore });
}

export const POST = audited(async function POST(req: Request) {
  const { error, user } = await requireCaller(req, canCreateEvents);
  if (error) return error;

  const parsed = eventInputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  if (await unreadableSource(user, parsed.data.tracks)) return NextResponse.json({ error: "unknown_track" }, { status: 400 });

  const created = await createEvent(user.id, parsed.data, canManageEvents(user.access) ? undefined : { email: user.email });
  if (!created.ok) return NextResponse.json({ error: created.error }, { status: EVENT_STATUS_FOR[created.error] });
  return NextResponse.json({ id: created.id }, { status: 201 });
});
