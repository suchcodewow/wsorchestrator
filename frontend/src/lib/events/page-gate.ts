/** The gate every `/events/{id}` page goes through: the signed-in person, and their level on that event. */

import "server-only";

import { notFound, redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import type { EventAccessLevel } from "@/db/schema";
import { eventLevelFor } from "@/lib/events/access";
import { atLeast } from "@/lib/events/levels";
import { canUseEvents, type Access } from "@/lib/roles";
import { isUuid } from "@/lib/utils";

export type EventPageCaller = { id: string; email: string | null; access: Access };

/** Sends anyone signed out to sign in, and answers 404 for an event they cannot open, or open at `minimum`. */
export async function eventPageGate(
  rawId: string,
  minimum: EventAccessLevel = "view",
): Promise<{ user: EventPageCaller; level: EventAccessLevel }> {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  const user = { id: session.user.id, email: session.user.email ?? null, access: session.user.access };
  if (!canUseEvents(user.access) || !isUuid(rawId)) notFound();
  const level = await eventLevelFor(user, rawId);
  if (!level || !atLeast(level, minimum)) notFound();
  return { user, level };
}
