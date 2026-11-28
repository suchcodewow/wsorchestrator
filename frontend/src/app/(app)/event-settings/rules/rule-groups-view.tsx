"use client";

/** The rule groups, each opening its editor. */

import Link from "next/link";
import { motion } from "framer-motion";
import { Plus } from "lucide-react";
import { HEADER_ROW, LINK_ROW, Pager, PlainHeader, SortHeader, TableSearch, useRowLink } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import { describeRule } from "@/lib/events/fields";
import type { RuleGroupRow } from "@/lib/events/rule-groups";
import type { EventRuleGroupSort } from "@/lib/list-specs";
import { riseChild, staggerParent } from "@/lib/motion";
import type { ListQuery, Page } from "@/lib/paging";
import { formatWhen } from "../../cohort-settings/format";

export function RuleGroupsView({ query, page }: { query: ListQuery<EventRuleGroupSort>; page: Page<RuleGroupRow> }) {
  const rowLink = useRowLink();
  const sortProps = { sort: query.sort, dir: query.dir };

  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-4">
      <motion.div variants={riseChild} className="flex flex-wrap items-center justify-between gap-3">
        <TableSearch value={query.q} placeholder="Search rule groups" label="Search rule groups" />
        <Button variant="brand" asChild>
          <Link href="/event-settings/rules/new">
            <Plus />
            New rule group
          </Link>
        </Button>
      </motion.div>

      <motion.div variants={riseChild} className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-160 text-sm">
            <thead>
              <tr className={HEADER_ROW}>
                <SortHeader column="name" {...sortProps}>
                  Name
                </SortHeader>
                <SortHeader column="rules" {...sortProps}>
                  Rules
                </SortHeader>
                <SortHeader column="events" {...sortProps}>
                  Used by
                </SortHeader>
                <SortHeader column="updatedAt" {...sortProps}>
                  Updated
                </SortHeader>
                <PlainHeader className="w-0" />
              </tr>
            </thead>
            <tbody>
              {page.rows.map((g) => {
                const href = `/event-settings/rules/${g.id}`;
                return (
                  <tr key={g.id} className={LINK_ROW} onClick={rowLink(href)}>
                    <td className="px-5 py-2.5 font-medium">
                      <Link href={href} className="group-hover:underline">
                        {g.name}
                      </Link>
                    </td>
                    <td className="max-w-md px-5 py-2.5 text-muted-foreground">
                      {g.rules.length === 0 ? (
                        "No rules: matches nobody"
                      ) : (
                        <span className="line-clamp-2">
                          {g.rules.map((r) => describeRule(r)).join(g.match === "all" ? "; and " : "; or ")}
                        </span>
                      )}
                    </td>
                    <td className="px-5 py-2.5 tabular-nums">{g.events}</td>
                    <td className="px-5 py-2.5 whitespace-nowrap text-muted-foreground">
                      {formatWhen(new Date(g.updatedAt).toISOString())}
                    </td>
                    <td />
                  </tr>
                );
              })}
              {page.rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-muted-foreground">
                    {query.q ? "No rule group matches that search." : "No rule groups yet."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t empty:hidden">
          <Pager page={page} noun="rule groups" />
        </div>
      </motion.div>
    </motion.div>
  );
}
