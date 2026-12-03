"use client";

/**
 * Starting a schedule as a copy of an earlier one of its kind: a bootcamp's
 * from a bootcamp's, an event's from an event's. It replaces what the
 * schedule holds, so that is asked first when it holds anything.
 */

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { CopySource, FillSummary } from "@/lib/scheduler/schedule";
import { formatDate } from "../../cohort-settings/format";

const errorsFor = (noun: string): Record<string, string> => ({
  invalid: `Pick a${noun === "event" ? "n" : ""} ${noun} to copy.`,
  not_found: `That ${noun} was removed — reload the page.`,
  has_sessions: "It has a schedule already. Tick the box to replace it.",
  same_bootcamp: `Pick another ${noun}.`,
  forbidden: "Your role changed — reload the page.",
});

export function CopyDialog({
  open,
  onClose,
  api,
  noun,
  sessionCount,
  sources,
  flush,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  /** The schedule's API, without a trailing slash. */
  api: string;
  /** "bootcamp" or "event": what it is filled from. */
  noun: "bootcamp" | "event";
  sessionCount: number;
  sources: CopySource[];
  flush: () => Promise<boolean>;
  onDone: () => Promise<void>;
}) {
  const ERRORS = errorsFor(noun);
  const [copyId, setCopyId] = useState(sources[0]?.id ?? "");
  const [replace, setReplace] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<FillSummary | null>(null);

  const [was, setWas] = useState(open);
  if (open !== was) {
    setWas(open);
    if (open) {
      setCopyId(sources[0]?.id ?? "");
      setReplace(false);
      setError(null);
      setSummary(null);
    }
  }

  async function run() {
    if (sessionCount > 0 && !replace) return setError(`Tick the box to replace its ${sessionCount} sessions.`);
    if (!copyId) return setError(ERRORS.invalid!);
    setPending(true);
    setError(null);
    try {
      await flush();
      const res = await fetch(`${api}/schedule/copy`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from: copyId, replace }),
      });
      const out = await res.json().catch(() => null);
      if (!res.ok) return setError(ERRORS[out?.error ?? ""] ?? `Could not fill it (${res.status}).`);
      setSummary(out as FillSummary);
      await onDone();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{summary ? addedTitle(summary) : "Copy a schedule"}</DialogTitle>
        </DialogHeader>

        {summary ? (
          <>
            {summary.notes.length > 0 ? (
              <ul className="grid list-disc gap-1.5 pl-5 text-sm">
                {summary.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">Everything came across.</p>
            )}
            <DialogFooter>
              <Button variant="brand" onClick={onClose}>
                Done
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run();
            }}
            className="grid gap-5"
          >
            <div className="grid gap-1.5">
              <label htmlFor="copy-from" className="text-sm font-medium">
                {noun === "bootcamp" ? "Bootcamp" : "Event"}
              </label>
              <select
                id="copy-from"
                value={copyId}
                onChange={(e) => setCopyId(e.target.value)}
                className="h-9 rounded-md border border-input bg-transparent px-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30"
              >
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name ?? `Starting ${formatDate(s.startDate)}`} ({s.sessions} sessions)
                  </option>
                ))}
              </select>
            </div>

            {sessionCount > 0 && (
              <label className="flex items-start gap-2.5 rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2.5 text-sm dark:border-amber-800/60 dark:bg-amber-950/30">
                <input
                  type="checkbox"
                  checked={replace}
                  onChange={(e) => setReplace(e.target.checked)}
                  className="mt-0.5 size-4 accent-brand"
                />
                <span>
                  Replace its {sessionCount} session{sessionCount === 1 ? "" : "s"}, and their comments; its checklists are kept
                </span>
              </label>
            )}

            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}

            <DialogFooter>
              <Button type="button" variant="ghost" disabled={pending} onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" variant="brand" disabled={pending}>
                {pending && <Loader2 className="animate-spin" />}
                Copy it
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** "Added 24 sessions and 9 checklist items, all to do". */
function addedTitle(summary: FillSummary): string {
  const sessions = `${summary.sessions} session${summary.sessions === 1 ? "" : "s"}`;
  if (summary.checklistItems === 0) return `Added ${sessions}`;
  return `Added ${sessions} and ${summary.checklistItems} checklist item${summary.checklistItems === 1 ? "" : "s"}, all to do`;
}
