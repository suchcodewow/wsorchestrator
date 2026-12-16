"use client";

/** Picks one of the person's live workshops to capture, and starts the capture. */

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useRequiredCheck } from "@/components/use-required-check";
import { CLOUD_LABELS } from "@/db/schema";
import type { CapturableWorkshop } from "@/lib/contribute/captures";
import { cn } from "@/lib/utils";

/** POST /api/contribute/captures refusals worth more than a status code. */
const CAPTURE_ERRORS: Record<string, string> = {
  not_found: "That workshop is no longer yours to capture.",
  not_capturable: "That workshop is no longer running.",
};

const PICK = "capture-workshop";

export function CaptureDialog({
  open,
  onOpenChange,
  onCaptured,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCaptured: () => void;
}) {
  const [workshops, setWorkshops] = useState<CapturableWorkshop[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const missing = new Set<string>();
  if (!picked) missing.add(PICK);
  const check = useRequiredCheck(missing);

  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setWorkshops(null);
      setPicked(null);
      setError(null);
      check.reset();
    }
  }

  // Read each time it opens, so a workshop that has just finished building is there to pick.
  useEffect(() => {
    if (!open) return;
    let live = true;
    fetch("/api/contribute/workshops")
      .then((res) => (res.ok ? res.json() : { workshops: [] }))
      .then((body: { workshops: CapturableWorkshop[] }) => {
        if (!live) return;
        setWorkshops(body.workshops);
        if (body.workshops.length === 1) setPicked(body.workshops[0]!.id);
      })
      .catch(() => live && setWorkshops([]));
    return () => {
      live = false;
    };
  }, [open]);

  async function capture() {
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/contribute/captures", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runId: picked }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(CAPTURE_ERRORS[body?.error ?? ""] ?? `Could not start the capture (${res.status})`);
      }
      onOpenChange(false);
      onCaptured();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the capture");
    } finally {
      setPending(false);
    }
  }

  const none = workshops !== null && workshops.length === 0;
  // One workshop sits plainly; two or more share a card.
  const boxed = (workshops?.length ?? 0) > 1;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Which workshop to capture?</DialogTitle>
          <DialogDescription>Captures the workshop&rsquo;s Harness org and its clouds. Attendee projects are left out.</DialogDescription>
        </DialogHeader>

        <form noValidate onSubmit={check.submit(capture)} className="contents">
          <DialogBody>
            {workshops === null ? (
              <p className="flex items-center gap-2 py-2.5 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                Loading…
              </p>
            ) : none ? (
              <p className="py-2.5 text-sm text-muted-foreground">No active workshops of yours to capture.</p>
            ) : (
              <div
                role="radiogroup"
                aria-label="Workshop"
                {...check.flag(PICK)}
                className={cn(
                  boxed && "divide-y overflow-hidden rounded-2xl border",
                  "aria-invalid:border-destructive aria-invalid:text-destructive",
                  check.shake(PICK),
                )}
              >
                {workshops.map((w) => (
                  <label
                    key={w.id}
                    className={cn("flex cursor-pointer items-start gap-3 py-2.5 text-sm", boxed && "px-5 hover:bg-accent/40")}
                  >
                    <input
                      type="radio"
                      name="capture-workshop"
                      checked={picked === w.id}
                      onChange={() => setPicked(w.id)}
                      className="mt-1 size-3.5 shrink-0 accent-brand"
                    />
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="truncate font-medium">{w.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {w.clouds.map((c) => CLOUD_LABELS[c]).join(", ") || "No clouds"}
                        {w.capture &&
                          (w.capture.status === "queued" || w.capture.status === "capturing" ? " · capturing now" : " · captured before")}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            )}
          </DialogBody>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <DialogFooter>
            {none ? (
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Close
              </Button>
            ) : (
              <>
                <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="brand" disabled={pending || workshops === null}>
                  {pending && <Loader2 className="animate-spin" />}
                  OK
                </Button>
              </>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
