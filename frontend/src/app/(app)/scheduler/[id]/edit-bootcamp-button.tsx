"use client";

/** The pencil beside a bootcamp's title that opens its dialog, as an event's has. */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { CopySource } from "@/lib/scheduler/schedule";
import { BootcampDialog } from "../bootcamp-dialog";

export function EditBootcampButton({
  bootcamp,
  facilities,
  sources,
  canManageStaff,
  schedulePath,
}: {
  bootcamp: React.ComponentProps<typeof BootcampDialog>["editing"];
  facilities: { id: string; name: string }[];
  sources: CopySource[];
  canManageStaff: boolean;
  /** Where its schedule is; the copy dialog there opens on ?copy=1. */
  schedulePath: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Edit bootcamp" className="text-muted-foreground" onClick={() => setOpen(true)}>
              <Pencil />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Edit bootcamp</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <BootcampDialog
        open={open}
        onOpenChange={setOpen}
        editing={bootcamp}
        facilities={facilities}
        sources={sources}
        canManageStaff={canManageStaff}
        onSaved={() => router.refresh()}
        onCopySchedule={() => {
          setOpen(false);
          router.push(`${schedulePath}?copy=1`);
        }}
      />
    </>
  );
}
