"use client";

/** The bootcamps, latest first, and for an administrator the means to schedule, change and remove them. */

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { motion } from "framer-motion";
import { CalendarPlus, ChevronRight, Loader2, Pencil, Trash2 } from "lucide-react";
import { HEADER_ROW, LINK_ROW, Pager, PlainHeader, SortHeader, useRowLink } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { BootcampSort } from "@/lib/list-specs";
import { riseChild, staggerParent } from "@/lib/motion";
import type { ListQuery, Page } from "@/lib/paging";
import type { BootcampRow } from "@/lib/scheduler/bootcamps";
import type { CopySource } from "@/lib/scheduler/schedule";
import { dayDate } from "@/lib/scheduler/timeline";
import { formatDate } from "../cohort-settings/format";
import { BootcampDialog, STATUS_BADGES, STATUS_LABELS } from "./bootcamp-dialog";
import { confirmDialog } from "@/components/ui/confirm";

/** A class's days in the list: how many, and from which day when it starts later than the bootcamp; a dash for one it does not hold. */
function classDays(startDate: string, days: number | null, startDay: number): string {
  if (days === null) return "—";
  return startDay > 1 ? `${days}, from ${formatDate(dayDate(startDate, startDay))}` : String(days);
}

export function SchedulerView({
  query,
  showComplete,
  page,
  canManage,
  facilities,
  sources,
}: {
  query: ListQuery<BootcampSort>;
  /** Whether bootcamps that have run are listed. */
  showComplete: boolean;
  page: Page<BootcampRow>;
  canManage: boolean;
  facilities: { id: string; name: string }[];
  /** Schedules a new bootcamp can start from. */
  sources: CopySource[];
}) {
  const router = useRouter();
  const rowLink = useRowLink();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<BootcampRow | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sortProps = { sort: query.sort, dir: query.dir };
  const columns = canManage ? 7 : 6;

  function open(row: BootcampRow | null) {
    setEditing(row);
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

  async function remove(row: BootcampRow) {
    if (
      !(await confirmDialog({
        title: `Remove the bootcamp starting ${formatDate(row.startDate)}?`,
        confirmLabel: "Remove",
        destructive: true,
      }))
    )
      return;
    setBusy(row.id);
    setError(null);
    try {
      const res = await fetch(`/api/scheduler/bootcamps/${row.id}`, { method: "DELETE" });
      const body = await res.json().catch(() => null);
      if (body?.error === "has_scores") {
        setError(`The bootcamp starting ${formatDate(row.startDate)} has assessments scored or recorded at it, so it is kept.`);
      } else if (!res.ok && res.status !== 404) {
        setError(`Could not remove it (${res.status}).`);
      }
      router.refresh();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-4">
      <motion.div variants={riseChild} className="flex items-center justify-between gap-4">
        <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={showComplete}
            onChange={(e) => toggleComplete(e.target.checked)}
            className="size-4 cursor-pointer accent-primary"
          />
          Show complete
        </label>
        {canManage && (
          <Button variant="brand" onClick={() => open(null)}>
            <CalendarPlus />
            Schedule Next Bootcamp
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
          <table className="w-full min-w-160 text-sm">
            <thead>
              <tr className={HEADER_ROW}>
                <SortHeader column="startDate" {...sortProps}>
                  Start date
                </SortHeader>
                <PlainHeader>Bootcamp days</PlainHeader>
                <PlainHeader>Intermediate days</PlainHeader>
                <PlainHeader>Facility</PlainHeader>
                <SortHeader column="status" {...sortProps}>
                  Status
                </SortHeader>
                <SortHeader column="createdBy" {...sortProps}>
                  Scheduled by
                </SortHeader>
                {canManage && <PlainHeader className="w-24" />}
              </tr>
            </thead>
            <tbody>
              {page.rows.map((row) => (
                <tr
                  key={row.id}
                  className={LINK_ROW}
                  onClick={rowLink(row.status === "active" ? "/scheduler/active" : `/scheduler/${row.id}`)}
                >
                  <td className="px-5 py-2.5 font-medium tabular-nums">
                    <Link
                      href={row.status === "active" ? "/scheduler/active" : `/scheduler/${row.id}`}
                      className="inline-flex items-center gap-1 hover:underline"
                    >
                      {formatDate(row.startDate)}
                      <ChevronRight className="size-3.5 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                    </Link>
                  </td>
                  <td className="px-5 py-2.5 tabular-nums">{classDays(row.startDate, row.btcDays, row.btcStartDay)}</td>
                  <td className="px-5 py-2.5 tabular-nums">{classDays(row.startDate, row.intDays, row.intStartDay)}</td>
                  <td className="px-5 py-2.5 text-muted-foreground">{row.facilityName ?? "—"}</td>
                  <td className="px-5 py-2.5">
                    <Badge variant={STATUS_BADGES[row.status]}>{STATUS_LABELS[row.status]}</Badge>
                  </td>
                  <td className="px-5 py-2.5 text-muted-foreground">{row.createdBy ?? "—"}</td>
                  {canManage && (
                    <td className="px-5 py-2">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Edit the bootcamp starting ${formatDate(row.startDate)}`}
                          disabled={busy === row.id}
                          onClick={() => open(row)}
                        >
                          <Pencil className="size-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove the bootcamp starting ${formatDate(row.startDate)}`}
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
              ))}
              {page.rows.length === 0 && (
                <tr>
                  <td colSpan={columns} className="px-5 py-8 text-center text-muted-foreground">
                    No bootcamps scheduled yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t empty:hidden">
          <Pager page={page} noun="bootcamps" />
        </div>
      </motion.div>

      {canManage && (
        <BootcampDialog open={dialogOpen} onOpenChange={setDialogOpen} editing={editing} facilities={facilities} sources={sources} />
      )}
    </motion.div>
  );
}
