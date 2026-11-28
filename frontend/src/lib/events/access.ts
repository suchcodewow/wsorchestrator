/**
 * Who may do what on one event. An Events Administrator may do anything on
 * every event, and an Events Viewer reads every one; anyone else reaches an
 * event only by being named on its Access controls, at the level it gives
 * them. Someone named there may also be an Events Viewer, and then has the
 * higher of the two.
 */

import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { eventAccess, eventRoster, type EventAccessLevel } from "@/db/schema";
import { canManageEvents, canSeeAllEvents, type Access } from "@/lib/roles";
import { higherLevel } from "@/lib/events/levels";

/**
 * The most `email` may do on any event they are named on, for their `Access`;
 * null when they are named on none. Read on every request that builds an
 * `Access`, like judging, so taking someone off an event takes effect on
 * their next click.
 */
export async function eventAccessNow(email: string | null | undefined): Promise<EventAccessLevel | null> {
  if (!email) return null;
  const [row] = await db
    .select({ level: eventAccess.level })
    .from(eventAccess)
    .where(eq(eventAccess.email, email.toLowerCase()))
    .orderBy(sql`array_position(array['view', 'edit', 'admin'], ${eventAccess.level}) desc`)
    .limit(1);
  return row?.level ?? null;
}

/** What the caller may do on one event, or null when they may not open it. */
export async function eventLevelFor(caller: { access: Access; email: string | null }, eventId: string): Promise<EventAccessLevel | null> {
  if (canManageEvents(caller.access)) return "admin";
  const named = caller.email
    ? await db
        .select({ level: eventAccess.level })
        .from(eventAccess)
        .where(and(eq(eventAccess.eventId, eventId), eq(eventAccess.email, caller.email.toLowerCase())))
        .then((r) => r[0]?.level ?? null)
    : null;
  return higherLevel(named, canSeeAllEvents(caller.access) ? "view" : null);
}

/** The events `email` is named on, as SQL, for narrowing a list to them. */
export function namedOn(email: string, eventIdColumn: unknown) {
  return sql`exists (select 1 from ${eventAccess} a where a.event_id = ${eventIdColumn} and a.email = ${email.toLowerCase()})`;
}

/**
 * Whether `email` may sign in for an event although its domain is not one the
 * app lets in: someone named on an event's Access controls, or on its roster
 * and not taken off it. They reach that event and their own RSVP, and nothing
 * else.
 */
export async function isEventGuest(email: string | null | undefined): Promise<boolean> {
  if (!email) return false;
  const lower = email.toLowerCase();
  const { rows } = await db.execute<{ yes: boolean }>(sql`
    select exists (select 1 from ${eventAccess} where ${eventAccess.email} = ${lower})
        or exists (select 1 from ${eventRoster} where ${eventRoster.email} = ${lower} and not ${eventRoster.excluded}) as yes`);
  return rows[0]?.yes ?? false;
}
