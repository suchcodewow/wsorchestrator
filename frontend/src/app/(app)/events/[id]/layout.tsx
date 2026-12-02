/** One event: its name, dates and place above its tabs. */

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getEvent } from "@/lib/events/events";
import { ACCESS_LEVEL_LABELS, atLeast } from "@/lib/events/levels";
import { eventPageGate } from "@/lib/events/page-gate";
import { ruleGroupPicks } from "@/lib/events/rule-groups";
import { canManageEvents } from "@/lib/roles";
import { facilityPicks } from "@/lib/scheduler/facilities";
import { EVENT_STATUS_LABELS, formatDays } from "../format";
import { EditEventButton, EventTabs } from "./event-header";

export const metadata: Metadata = { title: "Event" };

export default async function EventLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { user, level } = await eventPageGate(id);
  const canEdit = atLeast(level, "edit");
  const [event, facilities, ruleGroups] = await Promise.all([
    getEvent(id),
    canEdit ? facilityPicks() : [],
    canEdit ? ruleGroupPicks() : [],
  ]);
  if (!event) notFound();

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-3xl font-medium tracking-tight">{event.name}</h1>
          <p className="text-sm text-muted-foreground">
            {[
              formatDays(event.startDate, event.endDate),
              event.location,
              event.status === "complete" && EVENT_STATUS_LABELS.complete,
              `${ACCESS_LEVEL_LABELS[level]} access`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        {canEdit && (
          <EditEventButton
            id={id}
            grantsAdmin={canManageEvents(user.access)}
            managesStaff={atLeast(level, "admin")}
            facilities={facilities}
            ruleGroups={ruleGroups}
          />
        )}
      </div>

      <EventTabs id={id} />

      {children}
    </div>
  );
}
