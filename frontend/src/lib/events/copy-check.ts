/** Whether a track to copy a schedule from belongs to an event the caller can open. */

import "server-only";

import { inArray } from "drizzle-orm";
import { db } from "@/db";
import { eventTracks } from "@/db/schema";
import type { Caller } from "@/lib/api-auth";
import { eventLevelFor } from "@/lib/events/access";

/** True when any `copyFrom` names a track that does not exist or whose event the caller cannot open. */
export async function unreadableSource(caller: Caller, tracks: { copyFrom?: string }[]): Promise<boolean> {
  const ids = [...new Set(tracks.flatMap((t) => (t.copyFrom ? [t.copyFrom] : [])))];
  if (ids.length === 0) return false;
  const found = await db
    .select({ id: eventTracks.id, eventId: eventTracks.eventId })
    .from(eventTracks)
    .where(inArray(eventTracks.id, ids))
    .limit(ids.length);
  if (found.length !== ids.length) return true;
  const levels = await Promise.all([...new Set(found.map((t) => t.eventId))].map((e) => eventLevelFor(caller, e)));
  return levels.some((l) => l === null);
}
