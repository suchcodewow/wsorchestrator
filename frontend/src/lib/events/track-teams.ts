/**
 * Required Teams: a track's list of people, each of whom puts themselves and everyone who reports up to them on
 * the track as Required. It is a Required rule like any "Reports up to, is or under" group (`roster-spaces.ts`
 * reads it into the track's Required space), so a leader's choice beats it and an Ignored group beats both.
 */

import "server-only";

import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { EVENT_LIMITS, eventTrackTeams } from "@/db/schema";
import { employeeName } from "@/lib/employee-name";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const lower = (email: string) => email.trim().toLowerCase();

/** Each of `trackIds`' teams with their heads' names, in name order; a track with none has an empty list. */
export async function trackTeamsOf(trackIds: string[]): Promise<Map<string, { email: string; name: string | null }[]>> {
  const out = new Map(trackIds.map((id) => [id, [] as { email: string; name: string | null }[]]));
  if (trackIds.length === 0) return out;
  const rows = await db
    .select({
      trackId: eventTrackTeams.trackId,
      email: eventTrackTeams.email,
      name: sql<string | null>`${employeeName(sql`event_track_teams.email`)}`,
    })
    .from(eventTrackTeams)
    .where(inArray(eventTrackTeams.trackId, trackIds))
    .orderBy(eventTrackTeams.email)
    .limit(EVENT_LIMITS.trackTeams * EVENT_LIMITS.tracks);
  for (const r of rows) out.get(r.trackId)?.push({ email: r.email, name: r.name });
  for (const list of out.values()) list.sort((a, b) => (a.name ?? a.email).localeCompare(b.name ?? b.email));
  return out;
}

/** Makes `emails` exactly a track's teams, keeping who first added each one still there. */
export async function setTrackTeams(tx: Tx, trackId: string, emails: string[], actorId: string): Promise<void> {
  const wanted = [...new Set(emails.map(lower))];
  const before = await tx
    .select({ email: eventTrackTeams.email })
    .from(eventTrackTeams)
    .where(eq(eventTrackTeams.trackId, trackId))
    .limit(EVENT_LIMITS.trackTeams);
  const had = new Set(before.map((r) => r.email));
  const gone = [...had].filter((e) => !wanted.includes(e));
  if (gone.length > 0)
    await tx.delete(eventTrackTeams).where(and(eq(eventTrackTeams.trackId, trackId), inArray(eventTrackTeams.email, gone)));
  const added = wanted.filter((e) => !had.has(e));
  if (added.length > 0) await tx.insert(eventTrackTeams).values(added.map((email) => ({ trackId, email, addedBy: actorId })));
}
