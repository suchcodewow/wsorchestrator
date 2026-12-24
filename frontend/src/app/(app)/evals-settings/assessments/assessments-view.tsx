"use client";

/**
 * The assessments, a page at a time, each opening to its editor; and below
 * them, the breakouts that name none, each opening on its schedule.
 */

import Link from "next/link";
import { motion } from "framer-motion";
import { ClipboardPlus } from "lucide-react";
import { HEADER_ROW, LINK_ROW, Pager, PlainHeader, SortHeader, TableSearch, useListParams, useRowLink } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AUDIENCE_LABELS, STAGE_LABELS } from "@/lib/evals/assessment-values";
import type { AssessmentRow } from "@/lib/evals/assessments";
import type { AssessmentSort } from "@/lib/list-specs";
import { riseChild, staggerParent } from "@/lib/motion";
import type { ListQuery, Page } from "@/lib/paging";
import type { UnassignedBreakout } from "@/lib/scheduler/schedule";
import { TRACK_LABELS, formatClock } from "@/lib/scheduler/timeline";
import { formatWhen } from "@/lib/format-values";
import { cn } from "@/lib/utils";

export type AssessmentListing = Omit<AssessmentRow, "updatedAt"> & { updatedAt: string };

const START_DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

const COLUMNS: { column: AssessmentSort; label: string }[] = [
  { column: "name", label: "Name" },
  { column: "stage", label: "Session" },
  { column: "audience", label: "Group" },
  { column: "active", label: "Status" },
];

export function AssessmentsView({
  query,
  activeOnly,
  page,
  count,
  unassigned,
}: {
  query: ListQuery<AssessmentSort>;
  activeOnly: boolean;
  page: Page<AssessmentListing>;
  count: number;
  unassigned: { rows: UnassignedBreakout[]; total: number };
}) {
  const sortProps = { sort: query.sort, dir: query.dir };
  const rowLink = useRowLink();
  const { set } = useListParams();

  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-6">
      <motion.div variants={riseChild} className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1.5">
          <h2 className="text-xl font-medium tracking-tight">Assessments</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            <span className="font-medium text-foreground">
              {count.toLocaleString()} {count === 1 ? "assessment" : "assessments"}
            </span>
          </p>
        </div>
        <Button variant="brand" asChild>
          <Link href="/evals-settings/assessments/new">
            <ClipboardPlus />
            New assessment
          </Link>
        </Button>
      </motion.div>

      <motion.div variants={riseChild} className="flex flex-wrap items-center gap-4">
        <TableSearch value={query.q} placeholder="Search by name" label="Search assessments" className="min-w-56 flex-1" />
        <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium">
          <button
            type="button"
            role="switch"
            aria-checked={activeOnly}
            onClick={() => set({ active: activeOnly ? "0" : null })}
            className={cn(
              "relative h-5 w-9 shrink-0 rounded-full transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
              activeOnly ? "bg-brand" : "bg-muted-foreground/30",
            )}
          >
            <span
              className={cn(
                "absolute top-0.5 left-0.5 size-4 rounded-full bg-white shadow transition-transform",
                activeOnly && "translate-x-4",
              )}
            />
          </button>
          Active Only
        </label>
      </motion.div>

      <motion.div variants={riseChild} className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-160 text-sm">
            <thead>
              <tr className={HEADER_ROW}>
                {COLUMNS.map(({ column, label }) => (
                  <SortHeader key={column} column={column} {...sortProps}>
                    {label}
                  </SortHeader>
                ))}
                <PlainHeader>Weight</PlainHeader>
                <PlainHeader>Criteria</PlainHeader>
                <PlainHeader>Scored</PlainHeader>
                <SortHeader column="updatedAt" {...sortProps}>
                  Updated
                </SortHeader>
              </tr>
            </thead>
            <tbody>
              {page.rows.length === 0 && (
                <tr>
                  <td colSpan={COLUMNS.length + 4} className="px-5 py-8 text-center text-muted-foreground">
                    {query.q ? "No assessments match that search." : activeOnly ? "No active assessments." : "No assessments yet."}
                  </td>
                </tr>
              )}
              {page.rows.map((a) => (
                <tr key={a.id} className={LINK_ROW} onClick={rowLink(`/evals-settings/assessments/${a.id}`)}>
                  <td className="px-5 py-3 font-medium">
                    <Link href={`/evals-settings/assessments/${a.id}`} className="group-hover:underline">
                      {a.name}
                    </Link>
                  </td>
                  <td className="px-5 py-3 text-muted-foreground">{STAGE_LABELS[a.stage]}</td>
                  <td className="px-5 py-3 text-muted-foreground">{AUDIENCE_LABELS[a.audience]}</td>
                  <td className="px-5 py-3">
                    <Badge variant={a.active ? "default" : "secondary"}>{a.active ? "Active" : "Inactive"}</Badge>
                  </td>
                  <td className="px-5 py-3 text-muted-foreground tabular-nums">{a.weight}</td>
                  <td className="px-5 py-3 text-muted-foreground">{a.criteria}</td>
                  <td className="px-5 py-3 text-muted-foreground">{a.submissions.toLocaleString()}</td>
                  <td className="px-5 py-3 text-muted-foreground">{formatWhen(a.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="border-t empty:hidden">
          <Pager page={page} noun="assessments" />
        </div>
      </motion.div>

      <motion.div variants={riseChild}>
        <UnassignedBreakouts {...unassigned} />
      </motion.div>
    </motion.div>
  );
}

/** The breakouts at upcoming and running bootcamps whose groups no assessment's Assigned to me finds. */
function UnassignedBreakouts({ rows, total }: { rows: UnassignedBreakout[]; total: number }) {
  const rowLink = useRowLink();
  const href = (b: UnassignedBreakout) => `/scheduler/${b.bootcampId}?session=${b.id}`;

  return (
    <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
      <div className="space-y-1 border-b px-5 py-4">
        <h3 className="font-medium">Breakouts without an assessment</h3>
        <p className="text-sm text-muted-foreground">
          <span className="font-medium text-foreground">{total.toLocaleString()}</span> at scheduled and active bootcamps
          {total > rows.length && `, the first ${rows.length} shown`}
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="px-5 py-6 text-center text-sm text-muted-foreground">Every breakout names an assessment.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-160 text-sm">
            <thead>
              <tr className={HEADER_ROW}>
                <PlainHeader>Session</PlainHeader>
                <PlainHeader>Track</PlainHeader>
                <PlainHeader>When</PlainHeader>
                <PlainHeader>Bootcamp</PlainHeader>
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.id} className={LINK_ROW} onClick={rowLink(href(b))}>
                  <td className="px-5 py-3 font-medium">
                    <Link href={href(b)} className="group-hover:underline">
                      {b.name}
                    </Link>
                  </td>
                  <td className="px-5 py-3 text-muted-foreground">{TRACK_LABELS[b.track]}</td>
                  <td className="px-5 py-3 text-muted-foreground">
                    Day {b.day}, {formatClock(b.start)}
                  </td>
                  <td className="px-5 py-3 text-muted-foreground">
                    <span className="inline-flex items-center gap-2">
                      {START_DATE.format(new Date(`${b.bootcampStartDate}T00:00:00Z`))}
                      {b.bootcampStatus === "active" && <Badge>Active</Badge>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
