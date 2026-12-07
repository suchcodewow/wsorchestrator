/** One event: its name, with the edit button beside it for whoever can change it, and its dates and place, above its tabs. */

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getEvent } from "@/lib/events/events";
import { atLeast } from "@/lib/events/levels";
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
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <h1 className="text-3xl font-medium tracking-tight">{event.name}</h1>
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
        <p className="text-sm text-muted-foreground">
          {[
            formatDays(event.startDate, event.endDate),
            event.location.replace(/_/g, " "),
            event.status === "complete" && EVENT_STATUS_LABELS.complete,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>

      <EventTabs id={id} />

      {children}
    </div>
  );
}
