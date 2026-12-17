/**
 * The Welcome page's Upcoming Events, for everyone: every event and bootcamp
 * not yet over, soonest first, with whether the caller is invited. To an
 * event, that is being on its roster for a track; to a bootcamp, being in the
 * current cohort at the stage of its class that comes next, as the class's
 * Google meetings invite. On an event, a leader on one of its tracks gets
 * their Leader Choice, and anyone else invited with someone reporting to
 * them their Team Details (`events/team-details.ts`).
 */

import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { employees, eventRoster, eventRosterTracks, eventTrackLeaders, eventTracks, events } from "@/db/schema";
import { cohortStageOf } from "@/lib/evals/current-cohort";
import { nextBootcamp, nextIntermediate } from "@/lib/evals/tracks";
import { PAGE_SIZE } from "@/lib/paging";
import { upcomingBootcamps } from "@/lib/scheduler/bootcamps";
import { classesLabel } from "@/lib/scheduler/timeline";

export type UpcomingEvent = {
  kind: "event" | "bootcamp";
  id: string;
  /** An event as "Name (Track 1, Track 2)", a bootcamp by its classes. */
  title: string;
  startDate: string;
  endDate: string;
  invited: boolean;
  /** Where the caller answers it: an event's RSVP while it is open; null otherwise. */
  rsvpHref: string | null;
  /** An event's Leader Choice for a leader on it, else its Team Details for an invited people leader; null otherwise. */
  team: { kind: "leader-choice" | "team-details"; href: string } | null;
};

/** Every event and bootcamp not over yet, soonest first, at most a page of them, as `email` sees them. */
export async function upcomingEvents(email: string | null | undefined): Promise<UpcomingEvent[]> {
  const me = (email ?? "").trim().toLowerCase();
  const [eventRows, camps, stage] = await Promise.all([
    db.execute<{
      id: string;
      name: string;
      start_date: string;
      end_date: string;
      rsvp_open: boolean;
      tracks: string[] | null;
      invited: boolean;
      leads: boolean;
      manages: boolean;
    }>(sql`
      select e.id, e.name, e.start_date::text as start_date,
             to_char(e.start_date + coalesce((select max(t.start_day + t.days - 1) from ${eventTracks} t where t.event_id = e.id), 1) - 1,
                     'YYYY-MM-DD') as end_date,
             e.rsvp_open,
             (select array_agg(t.name order by t.position, t.name) from ${eventTracks} t where t.event_id = e.id) as tracks,
             exists (select 1 from ${eventRoster} r join ${eventRosterTracks} rt on rt.roster_id = r.id
                      where r.event_id = e.id and r.email = ${me} and not r.excluded and not r.left) as invited,
             exists (select 1 from ${eventTrackLeaders} l join ${eventTracks} t on t.id = l.track_id
                      where t.event_id = e.id and lower(l.email) = ${me}) as leads,
             exists (select 1 from ${employees} d where lower(d.reports_to_email) = ${me} and d.active) as manages
        from ${events} e
       where e.status = 'active'
         and e.start_date + coalesce((select max(t.start_day + t.days - 1) from ${eventTracks} t where t.event_id = e.id), 1) - 1
             >= current_date
       order by e.start_date, lower(e.name), e.id
       limit ${PAGE_SIZE}`),
    upcomingBootcamps(PAGE_SIZE),
    me ? cohortStageOf(me) : Promise.resolve(null),
  ]);
  // The class the cohort's stage heads to next: the bootcamp holding it is the one they are invited to.
  const next = stage === "bootcamp" ? await nextBootcamp() : stage === "intermediate" ? await nextIntermediate() : null;

  const out: UpcomingEvent[] = [
    ...eventRows.rows.map((e) => ({
      kind: "event" as const,
      id: e.id,
      title: e.tracks && e.tracks.length > 0 ? `${e.name} (${e.tracks.join(", ")})` : e.name,
      startDate: e.start_date,
      endDate: e.end_date,
      invited: e.invited,
      rsvpHref: e.invited && e.rsvp_open ? `/rsvp/${e.id}` : null,
      team: e.leads
        ? { kind: "leader-choice" as const, href: `/leader-choice/${e.id}` }
        : e.invited && e.manages
          ? { kind: "team-details" as const, href: `/team-details/${e.id}` }
          : null,
    })),
    ...camps.map((b) => ({
      kind: "bootcamp" as const,
      id: b.id,
      title: classesLabel(b),
      startDate: b.startDate,
      endDate: b.endDate,
      invited: next?.id === b.id,
      rsvpHref: null,
      team: null,
    })),
  ];
  out.sort((a, b) => a.startDate.localeCompare(b.startDate) || a.title.localeCompare(b.title));
  return out.slice(0, PAGE_SIZE);
}
