"use client";

/** The Meetings tab's History: every sync and preview, each linking to what it made and invited. */

import Link from "next/link";
import { motion } from "framer-motion";
import { User } from "lucide-react";
import { HEADER_ROW, LINK_ROW, Pager, PlainHeader, SortHeader, useRowLink } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import { formatWhen } from "@/lib/format-values";
import type { BootcampMeetingRunSort } from "@/lib/list-specs";
import { riseChild, staggerParent } from "@/lib/motion";
import type { ListQuery, Page } from "@/lib/paging";
import { RunResult, type Run } from "./meetings-view";

export function BootcampMeetingsHistoryView({ query, page }: { query: ListQuery<BootcampMeetingRunSort>; page: Page<Run> }) {
  const rowLink = useRowLink();
  const sortProps = { sort: query.sort, dir: query.dir };
  const runHref = (id: string) => `/scheduler/active/meetings/${id}`;
  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show">
      <motion.div variants={riseChild} className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-160 text-sm">
            <thead>
              <tr className={HEADER_ROW}>
                <SortHeader column="startedAt" {...sortProps}>
                  Started
                </SortHeader>
                <SortHeader column="triggeredBy" {...sortProps}>
                  Triggered by
                </SortHeader>
                <SortHeader column="status" {...sortProps}>
                  Result
                </SortHeader>
                <PlainHeader className="w-24" />
              </tr>
            </thead>
            <tbody>
              {page.rows.map((run) => (
                <tr key={run.id} className={`${LINK_ROW} align-top`} onClick={rowLink(runHref(run.id))}>
                  <td className="whitespace-nowrap px-5 py-2.5 tabular-nums">
                    <Link href={runHref(run.id)} className="group-hover:underline">
                      {formatWhen(run.startedAt)}
                    </Link>
                  </td>
                  <td className="whitespace-nowrap px-5 py-2.5 text-muted-foreground">
                    <span className="flex items-center gap-1.5">
                      <User className="size-3.5" />
                      {run.trigger === "schedule" ? "Schedule" : (run.triggeredBy ?? "Someone since removed")}
                    </span>
                  </td>
                  <td className="px-5 py-2.5">
                    <RunResult run={run} />
                  </td>
                  <td className="whitespace-nowrap px-5 py-2.5 text-right">{run.dryRun && <Badge variant="secondary">Dry run</Badge>}</td>
                </tr>
              ))}
              {page.rows.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-5 py-8 text-center text-muted-foreground">
                    No syncs yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t empty:hidden">
          <Pager page={page} noun="syncs" />
        </div>
      </motion.div>
    </motion.div>
  );
}
