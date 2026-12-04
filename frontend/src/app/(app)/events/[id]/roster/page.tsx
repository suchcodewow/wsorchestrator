/** The Roster tab: everyone in scope for the event, a page at a time, with its counts and the rooms needed each night. */

import { notFound } from "next/navigation";
import { getEvent } from "@/lib/events/events";
import { atLeast } from "@/lib/events/levels";
import { eventPageGate } from "@/lib/events/page-gate";
import { ROSTER_FILTERS, hotelNights, listRoster, rosterCounts, type RosterFilter } from "@/lib/events/roster";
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
  const track = askedTrack && isUuid(askedTrack) ? askedTrack : null;

  const [event, page, counts, nights] = await Promise.all([
    getEvent(id),
    listRoster(id, query, filter, track),
    rosterCounts(id),
    hotelNights(id),
  ]);
  if (!event) notFound();

  return (
    <RosterView
      event={{
        id,
        startDate: event.startDate,
        spaces: {
          required: event.rosterSpaces.required.map((g) => g.name),
          optional: event.rosterSpaces.optional.map((g) => g.name),
          ignored: event.rosterSpaces.ignored.map((g) => g.name),
        },
        rosterRefreshedAt: event.rosterRefreshedAt?.toISOString() ?? null,
        tracks: event.tracks.map((t) => ({ id: t.id, name: t.name })),
      }}
      query={query}
      filter={filter}
      track={track}
      page={page}
      counts={counts}
      nights={nights}
      canEdit={atLeast(level, "edit")}
    />
  );
}
