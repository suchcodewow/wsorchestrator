"use client";

/** An event's tabs, and for whoever can change it the pencil beside its name that opens its dialog. */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";
import { SubTabNav } from "@/components/sub-tab-nav";
import { TabNav } from "@/components/tab-nav";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { EventDialog } from "../event-dialog";
import { eventTabs, formTabs, responseTabs } from "./tabs";

export function EventTabs({ id }: { id: string }) {
  return <TabNav tabs={eventTabs(id)} label="Event" />;
}

export function FormTabs({ id }: { id: string }) {
  return <SubTabNav tabs={formTabs(id)} label="Forms" />;
}

export function ResponseTabs({ id }: { id: string }) {
  return <SubTabNav tabs={responseTabs(id)} label="Responses" />;
}

export function EditEventButton({
  id,
  grantsAdmin,
  managesStaff,
  facilities,
  ruleGroups,
}: {
  id: string;
  grantsAdmin: boolean;
  /** Whether they may change who is on its Additional Staff: an admin on the event. */
  managesStaff: boolean;
  facilities: { id: string; name: string }[];
  ruleGroups: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Edit event" className="text-muted-foreground" onClick={() => setOpen(true)}>
              <Pencil />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Edit event</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <EventDialog
        open={open}
        onOpenChange={setOpen}
        eventId={id}
        grantsAdmin={grantsAdmin}
        managesStaff={managesStaff}
        facilities={facilities}
        ruleGroups={ruleGroups}
        onSaved={() => router.refresh()}
        onCopySchedule={() => {
          setOpen(false);
          // The schedule's own copy dialog opens on ?copy=1.
          router.push(`/events/${id}/schedule?copy=1`);
        }}
      />
    </>
  );
}
