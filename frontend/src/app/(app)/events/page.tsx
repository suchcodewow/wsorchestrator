/** Events: every event someone can open, a page at a time. */

import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { listEvents } from "@/lib/events/events";
import { ruleGroupPicks } from "@/lib/events/rule-groups";
import { EVENT_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { canCreateEvents, canManageEvents, canSeeAllEvents, canUseEvents } from "@/lib/roles";
import { facilityPicks } from "@/lib/scheduler/facilities";
import { EventsView } from "./events-view";

export const metadata: Metadata = { title: "Events" };

export default async function EventsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  const access = session.user.access;
  if (!canUseEvents(access)) notFound();

  const params = await searchParams;
  const query = parseListQuery(params, EVENT_LIST);
  const showComplete = params.complete === "1";
  const canManage = canManageEvents(access);
  const canCreate = canCreateEvents(access);
  const [page, facilities, ruleGroups] = await Promise.all([
    listEvents(query, { all: canSeeAllEvents(access), email: session.user.email ?? null }, showComplete),
    canCreate ? facilityPicks() : [],
    canCreate ? ruleGroupPicks() : [],
  ]);

  return (
    <div className="space-y-8">
      <h1 className="text-3xl font-medium tracking-tight">Events</h1>
      <EventsView
        query={query}
        showComplete={showComplete}
        page={page}
        canManage={canManage}
        canCreate={canCreate}
        facilities={facilities}
        ruleGroups={ruleGroups}
      />
    </div>
  );
}
