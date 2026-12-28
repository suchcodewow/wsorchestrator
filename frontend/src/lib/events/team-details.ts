/**
 * Team Details: an event as a people leader's org sees it, read-only. For
 * anyone invited to the event with someone reporting to them, their org chart
 * from them down, with where the roster puts each person (Required, Optional
 * or No) on each track the leader is invited to themselves. It is the Leader
 * Choice page's chart (`leader-choice.ts`) with nothing to choose, and opens
 * nothing else of the event.
 */

import "server-only";
import { and, asc, desc, eq, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { employees, eventRoster, eventRosterTracks, eventTracks, events, type LeaderChoice } from "@/db/schema";
import type { LeaderOrgRow, LeaderSummary } from "@/lib/events/leader-choice";
import { pageWindow, toPage, type Page } from "@/lib/paging";
import { canSearchEmployees, type Access } from "@/lib/roles";

const lower = (email: string) => email.trim().toLowerCase();

/** Whether `who` is in a `company_chain`. */
export const inChain = (chain: SQL, who: string): SQL => sql`position(';' || ${who} || ';' in ';' || coalesce(${chain}, '') || ';') > 0`;

/** Whether `who` is above an employee row in its `company_chain`. Use it where `employees` is in the query. */
export const above = (who: string): SQL => inChain(sql`${employees.companyChain}`, who);

/**
 * The leader whose org someone asked for, everyone below them at any depth: their email and name, or why not.
 * Whoever may search employees may ask for anyone's; anyone else only their own, or that of someone in it.
 */
export async function leaderOrg(
  asker: { email: string | null; access: Access },
  leader: string,
): Promise<{ ok: true; email: string; name: string } | { ok: false; error: "forbidden" | "unknown_leader" }> {
  const me = asker.email ? lower(asker.email) : null;
  const email = lower(leader);
  const [row] = await db
    .select({ name: employees.fullName, mine: me ? sql<boolean>`${above(me)}` : sql<boolean>`false` })
    .from(employees)
    .where(eq(employees.email, email))
    .orderBy(desc(employees.active), desc(employees.importedAt))
    .limit(1);
  if (email !== me && !row?.mine && !canSearchEmployees(asker.access)) return { ok: false, error: "forbidden" };
  return row ? { ok: true, email, name: row.name || email } : { ok: false, error: "unknown_leader" };
}

/** Someone on an event's roster still: not taken off it, nor gone from the company. */
const onRoster = (eventId: string, email: SQL): SQL =>
  sql`r.event_id = ${eventId}::uuid and r.email = lower(${email}) and not r.excluded and not r.left`;

/** What the page opens with: the leader's own tracks, and how many in their org are invited to any. */
export type TeamSummary = Omit<LeaderSummary, "pending"> & { invited: number };

/** A people leader's Team Details for an event, or null when they are not invited to it or nobody reports to them. */
export async function teamSummary(eventId: string, email: string): Promise<TeamSummary | null> {
  const me = lower(email);
  const [event] = await db
    .select({ name: events.name, status: events.status, startDate: events.startDate })
    .from(events)
    .where(eq(events.id, eventId));
  if (!event) return null;
  const [self] = await db
    .select({
      email: employees.email,
      fullName: employees.fullName,
      title: employees.title,
      reports: sql<number>`(select count(*)::int from ${employees} d where lower(d.reports_to_email) = ${me} and d.active)`,
    })
    .from(employees)
    .where(and(eq(employees.email, me), eq(employees.active, true)))
    .limit(1);
  if (!self || self.reports === 0) return null;
  const tracks = await db
    .select({ id: eventTracks.id, name: eventTracks.name })
    .from(eventTracks)
    .innerJoin(eventRosterTracks, eq(eventRosterTracks.trackId, eventTracks.id))
    .innerJoin(eventRoster, eq(eventRoster.id, eventRosterTracks.rosterId))
    .where(
      and(
        eq(eventTracks.eventId, eventId),
        eq(eventRoster.eventId, eventId),
        eq(eventRoster.email, me),
        eq(eventRoster.excluded, false),
        eq(eventRoster.left, false),
      ),
    )
    .orderBy(asc(eventTracks.position), asc(eventTracks.name))
    .limit(100);
  if (tracks.length === 0) return null;
  const ids = sql.join(
    tracks.map((t) => sql`${t.id}::uuid`),
    sql`, `,
  );
  const { rows } = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from ${employees}
     where ${employees.active} and ${above(me)}
       and exists (select 1 from ${eventRoster} r join ${eventRosterTracks} rt on rt.roster_id = r.id
                    where ${onRoster(eventId, sql`${employees.email}`)} and rt.track_id in (${ids}))`);
  return {
    eventId,
    eventName: event.name,
    status: event.status,
    startDate: event.startDate,
    leader: { email: self.email, fullName: self.fullName || self.email, title: self.title },
    tracks,
    invited: rows[0]?.n ?? 0,
  };
}

/**
 * One level of the leader's org chart: the direct reports of `under`, the leader or anyone in their org, in name
 * order, a page at a time, each with where the roster puts them on the leader's tracks. Null when `under` is not.
 */
export async function teamOrg(summary: TeamSummary, under: string, page: number): Promise<Page<LeaderOrgRow> | null> {
  const me = summary.leader.email;
  const root = lower(under);
  if (root !== me) {
    const [inOrg] = await db
      .select({ email: employees.email })
      .from(employees)
      .where(and(eq(employees.email, root), eq(employees.active, true), above(me)))
      .limit(1);
    if (!inOrg) return null;
  }
  const { limit, offset } = pageWindow(page);
  const slots = summary.tracks.map(
    (t, i) => sql`(select rt.attendance from ${eventRoster} r join ${eventRosterTracks} rt on rt.roster_id = r.id
                    where ${onRoster(summary.eventId, sql`${employees.email}`)} and rt.track_id = ${t.id}::uuid)
                  as ${sql.raw(`slot_${i}`)}`,
  );
  const { rows } = await db.execute<Record<string, unknown>>(sql`
    select ${employees.email} as email, ${employees.fullName} as full_name, ${employees.title} as title,
           (select count(*)::int from ${employees} d where d.reports_to_email = ${employees.email} and d.active) as reports,
           ${sql.join(slots, sql`, `)}
      from ${employees}
     where ${employees.active} and ${employees.reportsToEmail} = ${root}
     order by lower(${employees.fullName}), ${employees.email}
     limit ${limit} offset ${offset}`);
  const out: LeaderOrgRow[] = rows.map((r) => ({
    email: r.email as string,
    fullName: (r.full_name as string) || (r.email as string),
    title: r.title as string,
    reports: r.reports as number,
    pending: false,
    pendingBelow: 0,
    setByStaff: false,
    slots: summary.tracks.map((t, i) => ({
      trackId: t.id,
      choice: ((r[`slot_${i}`] as LeaderChoice | null) ?? "no") as LeaderChoice,
      rule: null,
      decides: false,
      invited: true,
      leads: false,
      decidesBelow: false,
      decidedBy: null,
    })),
  }));
  return toPage(out, page);
}
