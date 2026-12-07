"use client";

/** What one Meetings sync made and invited, or in a dry run would have, each row saying which track's day and whom. */

import Link from "next/link";
import { motion } from "framer-motion";
import { ArrowLeft, Info } from "lucide-react";
import { HEADER_ROW, Pager, PlainHeader, SortHeader, TableSearch } from "@/components/data-table";
import { Badge } from "@/components/ui/badge";
import type { EventMeetingAction } from "@/db/schema";
import { formatWhen } from "@/lib/format-values";
import type { EventMeetingChangeSort } from "@/lib/list-specs";
import { riseChild, staggerParent } from "@/lib/motion";
import type { ListQuery, Page } from "@/lib/paging";
import { cn } from "@/lib/utils";
import { RunResult } from "../event-meetings-view";

type Run = Parameters<typeof RunResult>[0]["run"];

type Change = {
  id: string;
  trackName: string;
  day: string | null;
  action: EventMeetingAction;
  email: string;
  detail: string | null;
  at: string;
};

const ACTIONS: Record<EventMeetingAction, { live: string; dry: string }> = {
  created: { live: "Made the meeting", dry: "Would make the meeting" },
  updated: { live: "Updated the meeting", dry: "Would update the meeting" },
  cancelled: { live: "Took the meeting off the calendar", dry: "Would take the meeting off the calendar" },
  invited: { live: "Invited", dry: "Would invite" },
  removed: { live: "Took off the invite", dry: "Would take off the invite" },
  failed: { live: "Failed", dry: "Failed" },
};

export function EventMeetingRunView({
  eventId,
  run,
  query,
  page,
}: {
  eventId: string;
  run: Run;
  query: ListQuery<EventMeetingChangeSort>;
  page: Page<Change>;
}) {
  const sortProps = { sort: query.sort, dir: query.dir };
  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-6">
      <motion.div variants={riseChild} className="space-y-2">
        <Link
          href={`/events/${eventId}/meetings`}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-3.5" />
          Meetings
        </Link>
        <h2 className="flex flex-wrap items-center gap-2 text-xl font-medium tracking-tight">
          Sync of {formatWhen(run.startedAt)}
          {run.dryRun && <Badge variant="secondary">Dry run</Badge>}
        </h2>
        <div className="space-y-1 text-sm">
          <p className="text-muted-foreground">
            {run.trigger === "schedule" ? "On the schedule" : `By ${run.triggeredBy ?? "someone since removed"}`}
            {run.dryRun && ": nothing was changed or sent, and each row says what would have been"}
          </p>
          <RunResult run={run} />
        </div>
      </motion.div>

      {run.notes.length > 0 && (
        <motion.ul variants={riseChild} className="divide-y overflow-hidden rounded-2xl border bg-card text-sm shadow-sm">
          {run.notes.map((note) => (
            <li key={note} className="flex items-start gap-2 px-5 py-3 text-muted-foreground">
              <Info className="mt-0.5 size-3.5 shrink-0" />
              {note}
            </li>
          ))}
        </motion.ul>
      )}

      <motion.div variants={riseChild}>
        <TableSearch value={query.q} placeholder="Search by track, person or action" label="Search this run" className="min-w-56" />
      </motion.div>

      <motion.div variants={riseChild} className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-180 text-sm">
            <thead>
              <tr className={HEADER_ROW}>
                <SortHeader column="action" {...sortProps}>
                  Action
                </SortHeader>
                <SortHeader column="trackName" {...sortProps}>
                  Track
                </SortHeader>
                <PlainHeader>Day</PlainHeader>
                <SortHeader column="email" {...sortProps}>
                  Person
                </SortHeader>
                <PlainHeader>Detail</PlainHeader>
              </tr>
            </thead>
            <tbody>
              {page.rows.map((c) => (
                <tr key={c.id} className="border-b align-top last:border-b-0">
                  <td className={cn("whitespace-nowrap px-5 py-2.5", c.action === "failed" && "text-destructive")}>
                    {ACTIONS[c.action][run.dryRun ? "dry" : "live"]}
                  </td>
                  <td className="px-5 py-2.5">{c.trackName}</td>
                  <td className="whitespace-nowrap px-5 py-2.5 tabular-nums">{c.day ?? "—"}</td>
                  <td className="px-5 py-2.5">{c.email || <span className="text-muted-foreground">—</span>}</td>
                  <td className="max-w-120 px-5 py-2.5 text-muted-foreground wrap-break-word">{c.detail ?? ""}</td>
                </tr>
              ))}
              {page.rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-muted-foreground">
                    {query.q ? "Nothing matches." : run.dryRun ? "This run would have changed nothing." : "This run changed nothing."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t empty:hidden">
          <Pager page={page} noun="changes" />
        </div>
      </motion.div>
    </motion.div>
  );
}
