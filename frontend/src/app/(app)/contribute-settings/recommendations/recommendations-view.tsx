"use client";

/** Every change recommended for official content: what, from which workshop, who recommended it and when. Read-only. */

import { motion } from "framer-motion";
import { HEADER_ROW, Pager, PlainHeader, SortHeader, TableSearch } from "@/components/data-table";
import { CAPTURE_SOURCE_LABELS } from "@/db/schema";
import type { RecommendationRow } from "@/lib/contribute/captures";
import { formatWhen } from "@/lib/format-values";
import type { RecommendationSort } from "@/lib/list-specs";
import { riseChild, staggerParent } from "@/lib/motion";
import type { ListQuery, Page } from "@/lib/paging";

const TYPE_LABELS = { added: "Added", changed: "Changed", removed: "Removed" } as const;

export function RecommendationsView({ query, page }: { query: ListQuery<RecommendationSort>; page: Page<RecommendationRow> }) {
  const sortProps = { sort: query.sort, dir: query.dir };
  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-6">
      <motion.div variants={riseChild}>
        <TableSearch value={query.q} placeholder="Search by title" label="Search recommendations" />
      </motion.div>

      <motion.div variants={riseChild} className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-200 text-sm">
            <thead>
              <tr className={HEADER_ROW}>
                <SortHeader column="title" {...sortProps}>
                  Change
                </SortHeader>
                <SortHeader column="source" {...sortProps} className="w-44">
                  Source
                </SortHeader>
                <SortHeader column="workshop" {...sortProps}>
                  Workshop
                </SortHeader>
                <SortHeader column="recommendedBy" {...sortProps} className="w-44">
                  Recommended by
                </SortHeader>
                <SortHeader column="choiceAt" {...sortProps} className="w-52">
                  When
                </SortHeader>
                <PlainHeader className="w-24">Type</PlainHeader>
              </tr>
            </thead>
            <tbody>
              {page.rows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-muted-foreground">
                    {query.q ? "No recommendations match that search." : "Nothing recommended yet."}
                  </td>
                </tr>
              )}
              {page.rows.map((r) => (
                <tr key={r.id} className="border-b last:border-b-0">
                  <td className="px-5 py-3 font-medium">{r.title}</td>
                  <td className="px-5 py-3">{CAPTURE_SOURCE_LABELS[r.source]}</td>
                  <td className="px-5 py-3">{r.workshopName}</td>
                  <td className="px-5 py-3" title={r.recommendedByEmail ?? undefined}>
                    {r.recommendedBy ?? <span className="text-muted-foreground">—</span>}
                  </td>
                  <td className="whitespace-nowrap px-5 py-3 tabular-nums" suppressHydrationWarning>
                    {formatWhen(r.choiceAt)}
                  </td>
                  <td className="px-5 py-3 text-muted-foreground">{TYPE_LABELS[r.changeType]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="border-t empty:hidden">
          <Pager page={page} noun="recommendations" />
        </div>
      </motion.div>
    </motion.div>
  );
}
