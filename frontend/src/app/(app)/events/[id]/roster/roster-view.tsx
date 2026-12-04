"use client";

/**
 * An event's roster: who is in scope, required or optional, and their tracks;
 * filterable to the required who have declined, with their reasons. Its counts
 * and the hotel's rooms are on the Summary tab. Whoever can change the event adds employees
 * and guests by hand, takes people off, picks their tracks and space, and
 * brings the roster up to date with its rules.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { Loader2, RefreshCw, UserPlus } from "lucide-react";
import { HEADER_ROW, LINK_ROW, Pager, PlainHeader, SortHeader, TableSearch, useListParams, useRowLink } from "@/components/data-table";
import { QUESTION_SELECT } from "@/components/question-list-editor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { RosterCounts, RosterFilter, RosterRow } from "@/lib/events/roster";
import type { EventRosterSort } from "@/lib/list-specs";
import { riseChild, staggerParent } from "@/lib/motion";
import type { ListQuery, Page } from "@/lib/paging";
import { cn } from "@/lib/utils";
import { SPACE_LABELS } from "../../roster-spaces-rows";
import { ChangesDialog } from "./changes-dialog";
import { AddSomeoneDialog } from "./add-someone-dialog";
import { PersonDialog } from "./person-dialog";

export type RosterEvent = {
  id: string;
  startDate: string;
  /** Whether any track has a rule group, and so a refresh can change the roster. */
  followsRules: boolean;
  rosterRefreshedAt: string | null;
  tracks: { id: string; name: string }[];
};

const FILTER_LABELS: Record<RosterFilter, string> = {
  in: "In",
  required: "Required",
  optional: "Optional",
  declined: "Required, declined",
  excluded: "Taken off",
  left: "Left",
  all: "Everyone",
};

const EMPTY: Partial<Record<RosterFilter, string>> = {
  in: "Nobody on the roster yet.",
  declined: "No required person has declined.",
};

export function RosterView({
  event,
  query,
  filter,
  track,
  page,
  counts,
  canEdit,
}: {
  event: RosterEvent;
  query: ListQuery<EventRosterSort>;
  filter: RosterFilter;
  track: string | null;
  page: Page<RosterRow>;
  counts: RosterCounts;
  canEdit: boolean;
}) {
  const router = useRouter();
  const rowLink = useRowLink();
  const { set } = useListParams();
  const [busy, setBusy] = useState<"refresh" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [person, setPerson] = useState<RosterRow | null>(null);
  const [adding, setAdding] = useState(false);
  const [showChanges, setShowChanges] = useState(false);
  const sortProps = { sort: query.sort, dir: query.dir };
  const trackNames = new Map(event.tracks.map((t) => [t.id, t.name]));
  const filterCount: Record<RosterFilter, number> = {
    in: counts.in,
    required: counts.required,
    optional: counts.optional,
    declined: counts.requiredDeclined,
    excluded: counts.excluded,
    left: counts.left,
    all: counts.in + counts.excluded + counts.left,
  };

  async function refresh() {
    setBusy("refresh");
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/events/${event.id}/roster/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(`Could not refresh it (${res.status}).`);
        return;
      }
      setNotice(`${body.joined} joined, ${body.dropped} dropped.`);
      router.refresh();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-6">
      {canEdit && (
        <motion.div variants={riseChild} className="flex flex-wrap items-end justify-between gap-3">
          <Button variant="outline" onClick={() => setAdding(true)}>
            <UserPlus />
            Add someone
          </Button>
          <div className="flex flex-wrap gap-2">
            {event.followsRules && (
              <>
                <Button variant="outline" onClick={() => setShowChanges(true)}>
                  Preview changes
                </Button>
                <Button variant="outline" disabled={busy !== null} onClick={() => refresh()}>
                  {busy === "refresh" ? <Loader2 className="animate-spin" /> : <RefreshCw />}
                  Refresh now
                </Button>
              </>
            )}
          </div>
        </motion.div>
      )}

      {error && (
        <motion.p variants={riseChild} role="alert" className="text-sm text-destructive">
          {error}
        </motion.p>
      )}
      {notice && (
        <motion.p variants={riseChild} className="text-sm text-muted-foreground">
          {notice}
        </motion.p>
      )}

      <motion.div variants={riseChild} className="flex flex-wrap items-center gap-3">
        <TableSearch value={query.q} placeholder="Search the roster" label="Search the roster" />
        <div role="tablist" aria-label="Show" className="inline-flex flex-wrap rounded-lg border bg-card p-0.5 shadow-xs">
          {(Object.keys(FILTER_LABELS) as RosterFilter[]).map((f) => (
            <button
              key={f}
              role="tab"
              aria-selected={filter === f}
              onClick={() => set({ filter: f === "in" ? null : f })}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm transition-colors",
                filter === f ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {FILTER_LABELS[f]} <span className="tabular-nums text-muted-foreground">{filterCount[f].toLocaleString()}</span>
            </button>
          ))}
        </div>
        {event.tracks.length > 1 && (
          <select
            aria-label="Track"
            value={track ?? ""}
            onChange={(e) => set({ track: e.target.value || null })}
            className={cn(QUESTION_SELECT, "w-auto")}
          >
            <option value="">Every track</option>
            {event.tracks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        )}
      </motion.div>

      <motion.div variants={riseChild} className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-200 text-sm">
            <thead>
              <tr className={HEADER_ROW}>
                <SortHeader column="name" {...sortProps}>
                  Name
                </SortHeader>
                <SortHeader column="role" {...sortProps}>
                  Role
                </SortHeader>
                <PlainHeader>Department</PlainHeader>
                <PlainHeader>Tracks</PlainHeader>
                <SortHeader column="attendance" {...sortProps}>
                  Space
                </SortHeader>
                <SortHeader column="source" {...sortProps}>
                  Source
                </SortHeader>
                <SortHeader column="rsvp" {...sortProps}>
                  RSVP
                </SortHeader>
              </tr>
            </thead>
            <tbody>
              {page.rows.map((p) => (
                <tr
                  key={p.id}
                  className={cn(LINK_ROW, (p.excluded || p.left) && "text-muted-foreground")}
                  onClick={rowLink(() => setPerson(p))}
                >
                  <td className="px-5 py-2.5">
                    <button type="button" className="text-left font-medium group-hover:underline" onClick={() => setPerson(p)}>
                      {p.name || p.email}
                    </button>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      {p.email}
                      {p.external && <Badge variant="outline">Guest</Badge>}
                      {p.excluded && <Badge variant="outline">Taken off</Badge>}
                      {p.left && <Badge variant="outline">Left</Badge>}
                    </div>
                  </td>
                  <td className="px-5 py-2.5">{p.role || "—"}</td>
                  <td className="px-5 py-2.5 text-muted-foreground">{[p.department, p.site].filter(Boolean).join(" · ") || "—"}</td>
                  <td className="px-5 py-2.5">
                    {p.tracks.map((t) => trackNames.get(t) ?? "A removed track").join(", ") || "—"}
                    {p.tracksPinned && <span className="text-xs text-muted-foreground"> (picked)</span>}
                  </td>
                  <td className="px-5 py-2.5">
                    {SPACE_LABELS[p.attendance]}
                    {p.attendancePinned && p.source === "rule" && <span className="text-xs text-muted-foreground"> (picked)</span>}
                  </td>
                  <td className="px-5 py-2.5 text-muted-foreground">{p.source === "rule" ? "Rules" : "Added"}</td>
                  <td className="max-w-72 px-5 py-2.5">
                    {p.rsvp === null ? <span className="text-muted-foreground">—</span> : p.rsvp ? "Coming" : "Not coming"}
                    {p.rsvp === false && p.declineReason && (
                      <div className="line-clamp-2 text-xs text-muted-foreground" title={p.declineReason}>
                        {p.declineReason}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {page.rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-5 py-8 text-center text-muted-foreground">
                    {query.q
                      ? "Nobody on the roster matches that search."
                      : (EMPTY[filter] ?? `Nobody ${FILTER_LABELS[filter].toLowerCase()}.`)}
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

      <PersonDialog eventId={event.id} person={person} tracks={event.tracks} canEdit={canEdit} onClose={() => setPerson(null)} />
      {canEdit && <AddSomeoneDialog eventId={event.id} open={adding} onOpenChange={setAdding} tracks={event.tracks} />}
      {canEdit && showChanges && <ChangesDialog eventId={event.id} onClose={() => setShowChanges(false)} />}
    </motion.div>
  );
}
