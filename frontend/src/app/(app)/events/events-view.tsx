"use client";

/** The events, active ones unless asked for complete ones too, and for an Events Manager the means to create one, and for an Events Administrator to change and remove them. */

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { motion } from "framer-motion";
import { ChevronRight, Loader2, Pencil, Plus, Trash2 } from "lucide-react";
import { HEADER_ROW, LINK_ROW, Pager, PlainHeader, SortHeader, TableSearch, useRowLink } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { confirmDialog } from "@/components/ui/confirm";
import type { EventRow } from "@/lib/events/events";
import type { EventSort } from "@/lib/list-specs";
import { riseChild, staggerParent } from "@/lib/motion";
import type { ListQuery, Page } from "@/lib/paging";
import { EventDialog } from "./event-dialog";
import { EVENT_STATUS_LABELS, formatDays } from "./format";

export function EventsView({
  query,
  showComplete,
  page,
  canManage,
  canCreate,
  facilities,
  ruleGroups,
}: {
  query: ListQuery<EventSort>;
  showComplete: boolean;
  page: Page<EventRow>;
  canManage: boolean;
  canCreate: boolean;
  facilities: { id: string; name: string }[];
  ruleGroups: { id: string; name: string }[];
}) {
  const router = useRouter();
  const rowLink = useRowLink();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sortProps = { sort: query.sort, dir: query.dir };
  const columns = canManage ? 8 : 7;

  function open(id: string | null) {
    setEditing(id);
    setDialogOpen(true);
  }

  function toggleComplete(on: boolean) {
    const next = new URLSearchParams(searchParams.toString());
    if (on) next.set("complete", "1");
    else next.delete("complete");
    next.delete("page");
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  async function remove(row: EventRow) {
    if (
      !(await confirmDialog({
        title: `Remove ${row.name}?`,
        description: "Its tracks, schedule, roster and RSVPs go with it.",
        confirmLabel: "Remove",
        destructive: true,
      }))
    )
      return;
    setBusy(row.id);
    setError(null);
    try {
      const res = await fetch(`/api/events/${row.id}`, { method: "DELETE" });
      if (!res.ok && res.status !== 404) setError(`Could not remove it (${res.status}).`);
      router.refresh();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-4">
      <motion.div variants={riseChild} className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4">
          <TableSearch value={query.q} placeholder="Search events" label="Search events" />
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={showComplete}
              onChange={(e) => toggleComplete(e.target.checked)}
              className="size-4 cursor-pointer accent-primary"
            />
            Show complete
          </label>
        </div>
        {canCreate && (
          <Button variant="brand" onClick={() => open(null)}>
            <Plus />
            New event
          </Button>
        )}
      </motion.div>

      {error && (
        <motion.p variants={riseChild} role="alert" className="text-sm text-destructive">
          {error}
        </motion.p>
      )}

      <motion.div variants={riseChild} className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-180 text-sm">
            <thead>
              <tr className={HEADER_ROW}>
                <SortHeader column="name" {...sortProps}>
                  Event
                </SortHeader>
                <SortHeader column="startDate" {...sortProps}>
                  Dates
                </SortHeader>
                <PlainHeader>Status</PlainHeader>
                <SortHeader column="location" {...sortProps}>
                  Time zone
                </SortHeader>
                <PlainHeader>Tracks</PlainHeader>
                <SortHeader column="roster" {...sortProps}>
                  Roster
                </SortHeader>
                <PlainHeader>Rules</PlainHeader>
                {canManage && <PlainHeader className="w-24" />}
              </tr>
            </thead>
            <tbody>
              {page.rows.map((row) => {
                const href = `/events/${row.id}`;
                return (
                  <tr key={row.id} className={LINK_ROW} onClick={rowLink(href)}>
                    <td className="px-5 py-2.5 font-medium">
                      <Link href={href} className="inline-flex items-center gap-1 group-hover:underline">
                        {row.name}
                        <ChevronRight className="size-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                      </Link>
                    </td>
                    <td className="px-5 py-2.5 whitespace-nowrap tabular-nums">{formatDays(row.startDate, row.endDate)}</td>
                    <td className="px-5 py-2.5">
                      <Badge variant={row.status === "active" ? "default" : "outline"}>{EVENT_STATUS_LABELS[row.status]}</Badge>
                    </td>
                    <td className="px-5 py-2.5 text-muted-foreground">{row.location ? row.location.replace(/_/g, " ") : "—"}</td>
                    <td className="px-5 py-2.5 tabular-nums">{row.tracks}</td>
                    <td className="px-5 py-2.5 tabular-nums">{row.roster.toLocaleString()}</td>
                    <td className="px-5 py-2.5 text-muted-foreground">{row.ruleGroupName ?? "—"}</td>
                    {canManage && (
                      <td className="px-5 py-2">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Edit ${row.name}`}
                            disabled={busy === row.id}
                            onClick={() => open(row.id)}
                          >
                            <Pencil className="size-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Remove ${row.name}`}
                            disabled={busy === row.id}
                            className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                            onClick={() => remove(row)}
                          >
                            {busy === row.id ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
              {page.rows.length === 0 && (
                <tr>
                  <td colSpan={columns} className="px-5 py-8 text-center text-muted-foreground">
                    {query.q
                      ? "No event matches that search."
                      : !showComplete
                        ? "No active events."
                        : canManage
                          ? "No events yet."
                          : "No events you are named on."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t empty:hidden">
          <Pager page={page} noun="events" />
        </div>
      </motion.div>

      {canCreate && (
        <EventDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          eventId={editing}
          grantsAdmin={canManage}
          facilities={facilities}
          ruleGroups={ruleGroups}
          onSaved={(id) => (editing ? router.refresh() : router.push(`/events/${id}`))}
        />
      )}
    </motion.div>
  );
}
