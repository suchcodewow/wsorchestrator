"use client";

/** Picks one of the person's live workshops to capture, and starts the capture. */

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useRequiredCheck } from "@/components/use-required-check";
import { CLOUD_LABELS } from "@/db/schema";
import type { CapturableWorkshop, CaptureProject } from "@/lib/contribute/captures";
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
  /** The picked workshop's projects: null while loading, "failed" when Harness would not list them. */
  // Kept with the workshop it was read for, so picking another shows it loading.
  const [loaded, setLoaded] = useState<{ workshop: string; projects: CaptureProject[] | "failed" } | null>(null);
  const projects = loaded && loaded.workshop === picked ? loaded.projects : null;
  const [chosen, setChosen] = useState<Set<string>>(new Set());

  const missing = new Set<string>();
  if (!picked) missing.add(PICK);
  const check = useRequiredCheck(missing);

  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setWorkshops(null);
      setPicked(null);
      setLoaded(null);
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

  // Every project ticked to begin with, each time a workshop is picked.
  useEffect(() => {
    if (!picked) return;
    let live = true;
    fetch(`/api/contribute/workshops/${picked}/projects`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((body: { projects: CaptureProject[] }) => {
        if (!live) return;
        setLoaded({ workshop: picked, projects: body.projects });
        setChosen(new Set(body.projects.map((p) => p.identifier)));
      })
      .catch(() => live && setLoaded({ workshop: picked, projects: "failed" }));
    return () => {
      live = false;
    };
  }, [picked]);

  const toggle = (id: string) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function capture() {
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/contribute/captures", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // When the list could not be read, the runner reads every project itself.
        body: JSON.stringify({ runId: picked, ...(Array.isArray(projects) ? { projects: [...chosen] } : {}) }),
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
          <DialogDescription>Captures the workshop&rsquo;s Harness org, the projects ticked below, and its clouds.</DialogDescription>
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

            {picked && <ProjectList projects={projects} chosen={chosen} onToggle={toggle} />}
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
                <Button type="submit" variant="brand" disabled={pending || workshops === null || (picked !== null && projects === null)}>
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

function ProjectList({
  projects,
  chosen,
  onToggle,
}: {
  projects: CaptureProject[] | "failed" | null;
  chosen: Set<string>;
  onToggle: (id: string) => void;
}) {
  if (projects === null)
    return (
      <p className="flex items-center gap-2 pt-4 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        Loading projects…
      </p>
    );
  if (projects === "failed")
    return <p className="pt-4 text-sm text-muted-foreground">Could not list the projects, so every one will be read.</p>;
  if (projects.length === 0) return null;

  // One project sits plainly; two or more share a card.
  const boxed = projects.length > 1;
  return (
    <fieldset className="grid gap-1.5 pt-4">
      <legend className="pb-1.5 text-sm font-medium">
        Projects · {chosen.size} of {projects.length}
      </legend>
      <div className={cn(boxed && "max-h-64 divide-y overflow-y-auto rounded-2xl border")}>
        {projects.map((p) => (
          <label
            key={p.identifier}
            className={cn("flex cursor-pointer items-center gap-3 py-2.5 text-sm", boxed && "px-5 hover:bg-accent/40")}
          >
            <input
              type="checkbox"
              checked={chosen.has(p.identifier)}
              onChange={() => onToggle(p.identifier)}
              className="size-3.5 shrink-0 accent-brand"
            />
            <span className="min-w-0 flex-1 truncate">{p.name}</span>
            {p.name !== p.identifier && <span className="truncate text-xs text-muted-foreground">{p.identifier}</span>}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
