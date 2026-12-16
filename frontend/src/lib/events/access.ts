/**
 * Who may do what on one event. An Events Administrator may do anything on
 * every event, and an Events Manager reads every one and is Admin of those they create; anyone else reaches an
 * event only by being named on its Additional Staff, at the level it gives
 * them. Someone named there may also be an Events Manager, and then has the
 * higher of the two.
 */

import "server-only";

import { and, eq, isNotNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { additionalStaff, eventRoster, type EventAccessLevel } from "@/db/schema";
import { canManageEvents, canSeeAllEvents, type Access } from "@/lib/roles";
import { higherLevel } from "@/lib/events/levels";

/**
 * The most `email` may do on any event they are named on, for their `Access`;
 * null when they are named on none. Read on every request that builds an
 * `Access`, like judging, so taking someone off an event takes effect on
 * their next click.
 */
export async function eventStaffNow(email: string | null | undefined): Promise<EventAccessLevel | null> {
  if (!email) return null;
  const [row] = await db
    .select({ level: additionalStaff.level })
    .from(additionalStaff)
    .where(and(isNotNull(additionalStaff.eventId), eq(additionalStaff.email, email.toLowerCase())))
    .orderBy(sql`array_position(array['view', 'edit', 'admin'], ${additionalStaff.level}) desc`)
    .limit(1);
  return row?.level ?? null;
}

/** What the caller may do on one event, or null when they may not open it. */
export async function eventLevelFor(caller: { access: Access; email: string | null }, eventId: string): Promise<EventAccessLevel | null> {
  if (canManageEvents(caller.access)) return "admin";
  const named = caller.email
    ? await db
        .select({ level: additionalStaff.level })
        .from(additionalStaff)
        .where(and(eq(additionalStaff.eventId, eventId), eq(additionalStaff.email, caller.email.toLowerCase())))
        .then((r) => r[0]?.level ?? null)
    : null;
  return higherLevel(named, canSeeAllEvents(caller.access) ? "view" : null);
}

/** The events `email` is named on, as SQL, for narrowing a list to them. */
export function namedOn(email: string, eventIdColumn: unknown) {
  return sql`exists (select 1 from ${additionalStaff} a where a.event_id = ${eventIdColumn} and a.email = ${email.toLowerCase()})`;
}

/**
 * Whether `email` may sign in for an event although its domain is not one the
 * app lets in: someone named on an event's Additional Staff, or on its roster
 * and not taken off it. They reach that event and their own RSVP, and nothing
 * else.
 */
export async function isEventGuest(email: string | null | undefined): Promise<boolean> {
  if (!email) return false;
  const lower = email.toLowerCase();
  const { rows } = await db.execute<{ yes: boolean }>(sql`
    select exists (select 1 from ${additionalStaff} where ${additionalStaff.email} = ${lower} and ${additionalStaff.eventId} is not null)
        or exists (select 1 from ${eventRoster} where ${eventRoster.email} = ${lower} and not ${eventRoster.excluded}) as yes`);
  return rows[0]?.yes ?? false;
}
