/** The Roster tab: everyone in scope for the event, a page at a time, with the counts its filters show. */

import { notFound } from "next/navigation";
import { getEvent } from "@/lib/events/events";
import { leadersAwaiting } from "@/lib/events/leader-choice";
import { atLeast } from "@/lib/events/levels";
import { eventPageGate } from "@/lib/events/page-gate";
import { ROSTER_FILTERS, listRoster, rosterCounts, type RosterFilter } from "@/lib/events/roster";
import { EVENT_ROSTER_LIST } from "@/lib/list-specs";
import { parseListQuery, read } from "@/lib/paging";
import { isUuid } from "@/lib/utils";
import { RosterView } from "./roster-view";

export default async function EventRosterPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const { level } = await eventPageGate(id);
  const search = await searchParams;
  const query = parseListQuery(search, EVENT_ROSTER_LIST);
  const asked = read(search, "filter");
  const filter: RosterFilter = ROSTER_FILTERS.includes(asked as RosterFilter) ? (asked as RosterFilter) : "in";
  const askedTrack = read(search, "track");
  const changedToday = read(search, "changed") === "today";
  const track = askedTrack && isUuid(askedTrack) ? askedTrack : null;

  const [event, page, counts, awaiting] = await Promise.all([
    getEvent(id),
    listRoster(id, query, filter, track, changedToday),
    rosterCounts(id, track),
    leadersAwaiting(id),
  ]);
  if (!event) notFound();

  return (
    <RosterView
      event={{
        id,
        startDate: event.startDate,
        followsRules: event.tracks.some(
          (t) => t.spaces.required.length + t.spaces.optional.length + t.spaces.ignored.length + t.teams.length + t.leaders.length > 0,
        ),
        rosterRefreshedAt: event.rosterRefreshedAt?.toISOString() ?? null,
        tracks: event.tracks.map((t) => ({ id: t.id, name: t.name, startDate: t.startDate, endDate: t.endDate, hotel: t.hotel })),
        hotel: event.tracks.some((t) => t.hotel),
      }}
      query={query}
      filter={filter}
      track={track}
      changedToday={changedToday}
      page={page}
      counts={counts}
      awaiting={awaiting}
      canEdit={atLeast(level, "edit")}
    />
  );
}
