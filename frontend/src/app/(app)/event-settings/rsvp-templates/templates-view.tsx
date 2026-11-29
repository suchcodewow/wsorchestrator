"use client";

/** The RSVP templates, each opening its editor. */

import Link from "next/link";
import { motion } from "framer-motion";
import { Plus } from "lucide-react";
import { HEADER_ROW, LINK_ROW, Pager, SortHeader, TableSearch, useRowLink } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import type { TemplateRow } from "@/lib/events/templates";
import type { EventTemplateSort } from "@/lib/list-specs";
import { riseChild, staggerParent } from "@/lib/motion";
import type { ListQuery, Page } from "@/lib/paging";
import { formatWhen } from "../../cohort-settings/format";

export function TemplatesView({ query, page }: { query: ListQuery<EventTemplateSort>; page: Page<TemplateRow> }) {
  const rowLink = useRowLink();
  const sortProps = { sort: query.sort, dir: query.dir };

  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-4">
      <motion.div variants={riseChild} className="flex flex-wrap items-center justify-between gap-3">
        <TableSearch value={query.q} placeholder="Search templates" label="Search RSVP templates" />
        <Button variant="brand" asChild>
          <Link href="/event-settings/rsvp-templates/new">
            <Plus />
            New template
          </Link>
        </Button>
      </motion.div>

      <motion.div variants={riseChild} className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-120 text-sm">
            <thead>
              <tr className={HEADER_ROW}>
                <SortHeader column="name" {...sortProps}>
                  Name
                </SortHeader>
                <SortHeader column="questions" {...sortProps}>
                  Questions
                </SortHeader>
                <SortHeader column="updatedAt" {...sortProps}>
                  Updated
                </SortHeader>
              </tr>
            </thead>
            <tbody>
              {page.rows.map((t) => {
                const href = `/event-settings/rsvp-templates/${t.id}`;
                return (
                  <tr key={t.id} className={LINK_ROW} onClick={rowLink(href)}>
                    <td className="px-5 py-2.5 font-medium">
                      <Link href={href} className="group-hover:underline">
                        {t.name}
                      </Link>
                    </td>
                    <td className="px-5 py-2.5 tabular-nums">
                      {t.questions.length}
                      {t.questions.some((q) => q.sensitive) && (
                        <span className="text-muted-foreground">, {t.questions.filter((q) => q.sensitive).length} sensitive</span>
                      )}
                    </td>
                    <td className="px-5 py-2.5 text-muted-foreground">{formatWhen(new Date(t.updatedAt).toISOString())}</td>
                  </tr>
                );
              })}
              {page.rows.length === 0 && (
                <tr>
                  <td colSpan={3} className="px-5 py-8 text-center text-muted-foreground">
                    {query.q ? "No template matches that search." : "No RSVP templates yet."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t empty:hidden">
          <Pager page={page} noun="templates" />
        </div>
      </motion.div>
    </motion.div>
  );
}
