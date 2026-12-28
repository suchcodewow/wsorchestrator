/**
 * An event's roster as a CSV: everyone the roster's filter, track and search match, one row each, with what the
 * Roster tab shows for them and the hotel days. Read a page at a time like every list, and joined here.
 */

import "server-only";

import { getEvent } from "@/lib/events/events";
import { listRoster, type RosterFilter, type RosterRow } from "@/lib/events/roster";
import { EVENT_ROSTER_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";

/** Required or optional, as the Roster tab says it. */
const SPACE_LABELS = { required: "Required", optional: "Optional" } as const;

/** The most people one export holds, so a runaway roster cannot hold a request open. */
const MAX_PAGES = 100;

/** A cell as CSV writes it; one a spreadsheet would run as a formula is made text first. */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

const day = (iso: string | null) => iso ?? "";

const COLUMNS = [
  "First name",
  "Last name",
  "Email",
  "Guest",
  "Role",
  "Department",
  "Site",
  "Source",
  "Type",
  "Type picked by hand",
  "Taken off the roster",
  "Left the company",
  "Tracks",
  "RSVP",
  "Why they cannot attend",
  "Hotel: may check in",
  "Hotel: may check out",
  "Hotel: check-in",
  "Hotel: check-out",
  "Hotel: set by hand",
  "Notes",
  "Added",
  "Last changed",
] as const;

/** `null` when the event does not exist. */
export async function rosterCsv(
  eventId: string,
  search: URLSearchParams,
  filter: RosterFilter,
  track: string | null,
  changedToday = false,
  org: string | null = null,
): Promise<{ csv: string; eventName: string } | null> {
  const event = await getEvent(eventId);
  if (!event) return null;
  const trackNames = new Map(event.tracks.map((t) => [t.id, t.name]));
  const query = parseListQuery(search, EVENT_ROSTER_LIST);

  const people: RosterRow[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const got = await listRoster(eventId, { ...query, page }, filter, track, changedToday, org);
    people.push(...got.rows);
    if (!got.hasMore) break;
  }

  const rows = people.map((p) => [
    p.firstName,
    p.lastName,
    p.email ?? "",
    p.external ? "Yes" : "No",
    p.role,
    p.department,
    p.site,
    p.source === "rule" ? "Rules" : p.source === "leader" ? "Leader's choice" : "Added",
    SPACE_LABELS[p.attendance],
    p.attendancePinned ? "Yes" : "No",
    p.excluded ? "Yes" : "No",
    p.left ? "Yes" : "No",
    p.tracks.map((t) => `${trackNames.get(t) ?? "A removed track"} (${SPACE_LABELS[p.trackAttendance[t] ?? p.attendance]})`).join("; "),
    p.rsvp === null ? "No answer" : p.rsvp ? "Coming" : "Not coming",
    p.declineReason,
    day(p.hotelWindow?.from ?? null),
    day(p.hotelWindow?.to ?? null),
    day(p.hotelArrival),
    day(p.hotelDeparture),
    p.hotelSet ? "Yes" : "No",
    p.notes,
    p.addedAt.toISOString(),
    p.updatedAt.toISOString(),
  ]);
  return { csv: [COLUMNS as readonly string[], ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n", eventName: event.name };
}
