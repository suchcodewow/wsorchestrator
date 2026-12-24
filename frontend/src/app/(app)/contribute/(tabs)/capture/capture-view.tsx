"use client";

/**
 * The Capture Workshop and Capture Content buttons and a search for a workshop, and a table with a
 * line per workshop captured before, the most recently updated first. A line
 * that is ready for review opens an accordion of its changes, each to choose on. While any is
 * waiting or capturing the page refreshes itself, so its spinner turns into
 * "Ready for review" on its own.
 */

import { Fragment, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { motion } from "framer-motion";
import { ChevronRight, Loader2, ScanSearch } from "lucide-react";
import { HEADER_ROW, Pager, PlainHeader, SortHeader, TableSearch } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { CaptureSummary, ChangeRow } from "@/lib/contribute/captures";
import { formatWhen } from "@/lib/format-values";
import type { CaptureSort } from "@/lib/list-specs";
import { riseChild, staggerParent } from "@/lib/motion";
import type { ListQuery, Page } from "@/lib/paging";
import { cn } from "@/lib/utils";
import { CaptureState } from "../../capture-state";
import { CaptureAccountDialog } from "./capture-account-dialog";
import { CaptureDialog } from "./capture-dialog";
import { ChangeCard } from "./change-card";

const REFRESH_MS = 5_000;

export function CaptureView({ page, query }: { page: Page<CaptureSummary>; query: ListQuery<CaptureSort> }) {
  const router = useRouter();
  const [dialog, setDialog] = useState(false);
  const [accountDialog, setAccountDialog] = useState(false);
  const [open, setOpen] = useState<string | null>(useSearchParams().get("open"));
  const working = page.rows.some((c) => c.status === "queued" || c.status === "capturing");
  const sortProps = { sort: query.sort, dir: query.dir };

  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [working, router]);

  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-6">
      <motion.div variants={riseChild} className="flex flex-wrap items-center gap-3">
        <TableSearch value={query.q} placeholder="Search by workshop" label="Search captured workshops" className="min-w-56 flex-1" />
        <Button variant="outline" onClick={() => setDialog(true)}>
          <ScanSearch />
          Capture Workshop
        </Button>
        <Button variant="brand" onClick={() => setAccountDialog(true)}>
          <ScanSearch />
          Capture Content
        </Button>
      </motion.div>

      {(page.rows.length > 0 || query.q || page.page > 1) && (
        <motion.div variants={riseChild} className="overflow-hidden rounded-2xl border bg-card shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-160 text-sm">
              <thead>
                <tr className={HEADER_ROW}>
                  <SortHeader column="workshopName" {...sortProps}>
                    Workshop
                  </SortHeader>
                  <PlainHeader>Status</PlainHeader>
                  <SortHeader column="updatedAt" {...sortProps} className="text-right">
                    Updated
                  </SortHeader>
                </tr>
              </thead>
              <tbody>
                {page.rows.map((c) => {
                  const expandable = c.status === "ready";
                  const expanded = expandable && open === c.id;
                  const toggle = () => setOpen(expanded ? null : c.id);
                  return (
                    <Fragment key={c.id}>
                      <tr
                        onClick={expandable ? toggle : undefined}
                        className={cn(
                          "group border-b transition-colors",
                          expandable && "cursor-pointer hover:bg-muted/30",
                          expanded ? "border-b-0 bg-muted/30" : "last:border-b-0",
                        )}
                      >
                        <td className="px-5 py-2.5 font-medium">
                          {expandable ? (
                            <button
                              type="button"
                              aria-expanded={expanded}
                              aria-controls={`capture-${c.id}`}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                toggle();
                              }}
                              className="-mx-1 flex cursor-pointer items-center gap-1.5 rounded-md px-1 text-left font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                            >
                              <ChevronRight
                                className={cn(
                                  "size-3.5 shrink-0 text-muted-foreground opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100",
                                  expanded && "rotate-90 opacity-100",
                                )}
                              />
                              {c.workshopName}
                            </button>
                          ) : (
                            c.workshopName
                          )}
                        </td>
                        <td className="max-w-md px-5 py-2.5">
                          <CaptureState status={c.status} error={c.error} />
                        </td>
                        <td className="px-5 py-2.5 text-right whitespace-nowrap text-muted-foreground tabular-nums">
                          {formatWhen(c.updatedAt)}
                        </td>
                      </tr>
                      {expanded && (
                        <tr id={`capture-${c.id}`} className="border-b bg-muted/30 last:border-b-0">
                          <td colSpan={3} className="px-5 pt-1 pb-4 pl-10">
                            {/* Keyed on when the capture last changed, so a refresh brings its newest changes in. */}
                            <CaptureChanges key={c.updatedAt} captureId={c.id} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
                {page.rows.length === 0 && (
                  <tr>
                    <td colSpan={3} className="px-5 py-8 text-center text-muted-foreground">
                      No captured workshop matches that search.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="border-t empty:hidden">
            <Pager page={page} noun="captures" />
          </div>
        </motion.div>
      )}

      <CaptureAccountDialog open={accountDialog} onOpenChange={setAccountDialog} onCaptured={() => router.refresh()} />
      <CaptureDialog open={dialog} onOpenChange={setDialog} onCaptured={() => router.refresh()} />
    </motion.div>
  );
}

type Loaded = { changes: ChangeRow[]; page: number; hasMore: boolean };

/** A capture's changes across every source, fetched when its line opens, a page at a time, each a card to choose on. */
function CaptureChanges({ captureId }: { captureId: string }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchPage = (page: number, signal?: AbortSignal): Promise<Loaded | string> =>
    fetch(`/api/contribute/captures/${captureId}/changes?page=${page}`, { signal })
      .then(async (res) => (res.ok ? ((await res.json()) as Loaded) : `Could not load the changes (${res.status}).`))
      .catch(() => "Could not reach the server.");

  /** Takes in a page as it arrives: the first replaces what is shown, a later one adds to it. */
  const take = (got: Loaded | string) => {
    setBusy(false);
    if (typeof got === "string") return setError(got);
    setError(null);
    setLoaded((was) => ({ ...got, changes: got.page === 1 ? got.changes : [...(was?.changes ?? []), ...got.changes] }));
  };

  useEffect(() => {
    const ctrl = new AbortController();
    void fetchPage(1, ctrl.signal).then((got) => {
      if (!ctrl.signal.aborted) take(got);
    });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads once per capture; the parent remounts it on a change
  }, [captureId]);

  /** While a kept change's recipe is being prepared, the pages shown are fetched again so it turns ready on its own. */
  const loadedPages = loaded?.page ?? 0;
  const preparing = loaded?.changes.some((c) => c.recipeStatus === "preparing") ?? false;
  useEffect(() => {
    if (!preparing) return;
    const timer = setInterval(() => {
      void Promise.all(Array.from({ length: loadedPages }, (_, i) => fetchPage(i + 1))).then((pages) => {
        const ok = pages.filter((p): p is Loaded => typeof p !== "string");
        if (ok.length !== pages.length) return;
        setLoaded({ ...ok[ok.length - 1]!, changes: ok.flatMap((p) => p.changes) });
      });
    }, REFRESH_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetchPage only reads captureId
  }, [preparing, loadedPages, captureId]);

  return (
    <div className="grid gap-3 text-sm">
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {!loaded && busy && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Loading the changes" />}
      {loaded && loaded.changes.length === 0 && <p className="text-muted-foreground">No changes were found.</p>}
      <TooltipProvider>
        {loaded?.changes.map((c) => (
          <ChangeCard key={c.id} change={c} onSaved={() => undefined} />
        ))}
      </TooltipProvider>
      {loaded?.hasMore && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void fetchPage(loaded.page + 1).then(take);
          }}
          className="w-fit cursor-pointer text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground disabled:cursor-wait"
        >
          {busy ? "Loading…" : "Show more"}
        </button>
      )}
    </div>
  );
}
