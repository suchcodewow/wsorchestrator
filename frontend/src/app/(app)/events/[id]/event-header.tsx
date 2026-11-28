"use client";

/** An event's tabs, and for whoever can change it the button that opens its dialog. */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";
import { TabNav } from "@/components/tab-nav";
import { Button } from "@/components/ui/button";
import { EventDialog } from "../event-dialog";
import { eventTabs } from "./tabs";

export function EventTabs({ id }: { id: string }) {
  return <TabNav tabs={eventTabs(id)} label="Event" />;
}

export function EditEventButton({
  id,
  grantsAdmin,
  facilities,
  ruleGroups,
}: {
  id: string;
  grantsAdmin: boolean;
  facilities: { id: string; name: string }[];
  ruleGroups: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Pencil />
        Edit event
      </Button>
      <EventDialog
        open={open}
        onOpenChange={setOpen}
        eventId={id}
        grantsAdmin={grantsAdmin}
        facilities={facilities}
        ruleGroups={ruleGroups}
        onSaved={() => router.refresh()}
      />
    </>
  );
}
