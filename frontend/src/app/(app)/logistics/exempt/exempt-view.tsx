"use client";

/**
 * The exempt, in the Cohort tab's table: name, title, the stage they would be
 * in, and a Track column. Where the Cohort tab's menu sets any track, this
 * one only takes the exemption off, handing the person back to the rules.
 */

import { motion } from "framer-motion";
import { ChevronDown, Loader2, Pin } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { HEADER_ROW, Pager, SortHeader, TableSearch } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ExemptPerson } from "@/lib/evals/exempt";
import type { ExemptSort } from "@/lib/list-specs";
import { riseChild, staggerParent } from "@/lib/motion";
import type { ListQuery, Page } from "@/lib/paging";

const COLUMNS: { column: ExemptSort; label: string }[] = [
  { column: "fullName", label: "Name" },
  { column: "title", label: "Title" },
  { column: "stage", label: "Stage" },
];

const STAGES = { bootcamp: "Bootcamp", intermediate: "Intermediate" } as const;

const TRACKS: Record<string, string> = {
  sales: "Sales",
  engineer: "Engineer",
  ignored: "Ignored",
  deferred: "Deferred",
  other: "Other",
  undecided: "Undecided",
};

const ERRORS: Record<string, string> = {
  not_exempt: "That person is no longer exempt — reload the page.",
  forbidden: "Your own role changed — reload the page.",
};

type Removed = { person: ExemptPerson; message: string };

export function ExemptView({
  query,
  page,
  canRemove,
}: {
  query: ListQuery<ExemptSort>;
  page: Page<ExemptPerson>;
  /** Whether the viewer may take an exemption off: a Training administrator. */
  canRemove: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState<Removed | null>(null);

  async function send(person: ExemptPerson, undoing: boolean) {
    setBusy(person.email);
    setError(null);
    try {
      const res = undoing
        ? await fetch("/api/cohorts/current/track", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: person.email, track: "exempt" }),
          })
        : await fetch("/api/cohorts/exempt", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: person.email }),
          });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(ERRORS[body?.error ?? ""] ?? `Could not save (${res.status}).`);
        return;
      }
      setRemoved(undoing ? null : { person, message: `${person.fullName} is back on the rules: ${TRACKS[body.track] ?? body.track}.` });
      router.refresh();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-3">
      <motion.div variants={riseChild} className="flex flex-wrap items-center gap-3">
        <TableSearch value={query.q} placeholder="Search by name, email or title" label="Search the exempt" className="min-w-56 flex-1" />
      </motion.div>

      {(removed || error) && (
        <motion.div variants={riseChild} className="flex flex-wrap items-center gap-3 text-sm">
          {error ? (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          ) : (
            removed && (
              <>
                <p role="status" className="text-muted-foreground">
                  {removed.message}
                </p>
                <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => send(removed.person, true)}>
                  {busy === removed.person.email && <Loader2 className="animate-spin" />}
                  Undo
                </Button>
              </>
            )
          )}
        </motion.div>
      )}

      <motion.div variants={riseChild} className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-120 text-sm">
            <thead>
              <tr className={HEADER_ROW}>
                {COLUMNS.map((c) => (
                  <SortHeader key={c.column} column={c.column} sort={query.sort} dir={query.dir}>
                    {c.label}
                  </SortHeader>
                ))}
                <th className="px-5 py-2 text-left font-medium">Track</th>
              </tr>
            </thead>
            <tbody>
              {page.rows.map((p) => (
                <tr key={p.email} className="border-b transition-colors hover:bg-muted/30 last:border-b-0">
                  <td className="px-5 py-2 font-medium">
                    {p.fullName}
                    {!p.active && <span className="ml-2 text-xs font-normal text-muted-foreground">Inactive</span>}
                  </td>
                  <td className="px-5 py-2 text-muted-foreground">{p.title || "—"}</td>
                  <td className="px-5 py-2 text-muted-foreground">{STAGES[p.stage]}</td>
                  <td className="px-5 py-1">
                    {canRemove ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          disabled={busy !== null}
                          aria-label={`Track for ${p.fullName}`}
                          className="flex w-32 cursor-pointer items-center justify-between gap-1.5 rounded-md border border-transparent px-2 py-0.5 outline-none transition-colors hover:border-input hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-wait"
                        >
                          <ExemptLabel />
                          {busy === p.email ? (
                            <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
                          ) : (
                            <ChevronDown className="size-3.5 text-muted-foreground" />
                          )}
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start" className="min-w-52">
                          <DropdownMenuLabel className="text-xs text-muted-foreground">Set by an administrator</DropdownMenuLabel>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onSelect={() => send(p, false)}>
                            <span className="grid gap-0.5">
                              <span>Remove exemption</span>
                              <span className="max-w-64 text-xs text-muted-foreground">Puts this person back under the rules</span>
                            </span>
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : (
                      <ExemptLabel />
                    )}
                  </td>
                </tr>
              ))}
              {page.rows.length === 0 && (
                <tr>
                  <td colSpan={COLUMNS.length + 1} className="px-5 py-8 text-center text-muted-foreground">
                    {query.q ? "No one matches." : page.page > 1 ? "No one on this page." : "No one is exempt."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t empty:hidden">
          <Pager page={page} noun="people" />
        </div>
      </motion.div>
    </motion.div>
  );
}

function ExemptLabel() {
  return (
    <span className="inline-flex items-center gap-1.5">
      Exempt
      <Pin className="size-3 text-muted-foreground" aria-label="Set by an administrator" />
    </span>
  );
}
