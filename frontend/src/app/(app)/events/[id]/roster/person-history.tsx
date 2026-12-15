"use client";

/**
 * One person's history on the roster, newest first, inside their row's accordion: each change with when it was
 * made, by whom, what started it, and where they stood then. It is fetched when the row opens, a page at a time.
 */

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { formatWhen } from "@/lib/format-values";
import { cn } from "@/lib/utils";
import type { RosterChange } from "@/lib/events/roster-history";

/** What started a change, when it was not an edit by hand: shown after whoever made it. */
const CAUSE_LABELS: Partial<Record<RosterChange["cause"], string>> = {
  refresh: "Refresh",
  leader: "Leader choice",
  event: "Event saved",
  rules: "Rule group changed",
  sync: "HiBob sync",
  rsvp: "RSVP",
};

type Loaded = { changes: RosterChange[]; page: number; hasMore: boolean };

export function PersonHistory({ eventId, rosterId }: { eventId: string; rosterId: string }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /** One page of the history, or why it could not be read. */
  const fetchPage = (page: number, signal?: AbortSignal): Promise<Loaded | string> =>
    fetch(`/api/events/${eventId}/roster/${rosterId}/history?page=${page}`, { signal })
      .then(async (res) => (res.ok ? ((await res.json()) as Loaded) : `Could not load the history (${res.status}).`))
      .catch(() => "Could not reach the server.");

  /** Takes in a page as it arrives: the first replaces what is shown, a later one adds to it. */
  const take = (got: Loaded | string) => {
    setBusy(false);
    if (typeof got === "string") return setError(got);
    setError(null);
    setLoaded((was) => ({ ...got, changes: got.page === 1 ? got.changes : [...(was?.changes ?? []), ...got.changes] }));
  };

  function more(page: number) {
    setBusy(true);
    void fetchPage(page).then(take);
  }

  useEffect(() => {
    const ctrl = new AbortController();
    void fetchPage(1, ctrl.signal).then((got) => {
      if (!ctrl.signal.aborted) take(got);
    });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads once per person; the parent remounts it on a change
  }, [eventId, rosterId]);

  return (
    <div className="mt-3 grid gap-1.5 text-sm">
      <span className="font-medium">History</span>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {!loaded && busy && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Loading the history" />}
      {loaded && loaded.changes.length === 0 && <p className="text-muted-foreground">No changes yet.</p>}
      {loaded && loaded.changes.length > 0 && (
        // One change sits plainly; a border only once there are two to separate.
        // The date column is as wide as the longest date, so the text beside it can never run under it.
        <ol className={cn("grid divide-y sm:grid-cols-[max-content_1fr]", loaded.changes.length > 1 && "rounded-lg border bg-card")}>
          {loaded.changes.map((c) => (
            <li
              key={`${c.cause}-${c.id}`}
              className={cn("grid gap-x-4 py-1.5 sm:col-span-2 sm:grid-cols-subgrid", loaded.changes.length > 1 && "px-3")}
            >
              <time dateTime={c.at} className="whitespace-nowrap text-muted-foreground tabular-nums">
                {formatWhen(c.at)}
              </time>
              <div className="min-w-0">
                <div>
                  <span className="font-medium">{c.by}:</span> {c.summary}
                  {CAUSE_LABELS[c.cause] && <span className="text-xs text-muted-foreground"> · {CAUSE_LABELS[c.cause]}</span>}
                </div>
                {c.note && <div className="text-xs text-muted-foreground">{c.note}</div>}
              </div>
            </li>
          ))}
        </ol>
      )}
      {loaded?.hasMore && (
        <button
          type="button"
          disabled={busy}
          onClick={() => more(loaded.page + 1)}
          className="w-fit cursor-pointer text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
        >
          {busy ? "Loading…" : "Show older"}
        </button>
      )}
    </div>
  );
}
