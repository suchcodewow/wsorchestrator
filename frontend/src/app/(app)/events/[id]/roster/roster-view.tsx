"use client";

/**
 * An event's roster: who is in scope, required or optional, and their tracks;
 * filterable to the required who have declined, with their reasons. Its counts
 * and the hotel's rooms are on the Summary tab. Whoever can change the event adds employees
 * and guests by hand, takes people off, picks their tracks and type, and
 * brings the roster up to date with its rules.
 */

import { Fragment, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { motion } from "framer-motion";
import { ChevronRight, Download, Loader2, Pencil, RefreshCw, UserPlus } from "lucide-react";
import type { RosterSource } from "@/db/schema";
import { HEADER_ROW, Pager, PlainHeader, SortHeader, TableSearch, useListParams } from "@/components/data-table";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { RosterCounts, RosterFilter, RosterRow } from "@/lib/events/roster";
import type { EventRosterSort } from "@/lib/list-specs";
import { riseChild, staggerParent } from "@/lib/motion";
import type { ListQuery, Page } from "@/lib/paging";
import { formatWhen } from "@/lib/format-values";
import { cn } from "@/lib/utils";
import { formatDays } from "../../format";
import { SPACE_LABELS } from "../../roster-spaces-rows";
import { AddSomeoneDialog } from "./add-someone-dialog";
import { PersonDialog } from "./person-dialog";
import { PersonHistory } from "./person-history";

export type RosterEvent = {
  id: string;
  startDate: string;
  /** Whether any track has a rule group, and so a refresh can change the roster. */
  followsRules: boolean;
  rosterRefreshedAt: string | null;
  tracks: { id: string; name: string; startDate: string; endDate: string; hotel: boolean }[];
  /** Whether Harness books a hotel for any track. */
  hotel: boolean;
};

/** What has been changed by hand on someone's entry, which the pencil is green for. Tracks and type count only for those the rules put on, since someone added by hand is given theirs. */
function editedWhat(p: RosterRow): string[] {
  return [
    p.notes.trim() ? "notes" : null,
    p.excluded ? "taken off" : null,
    p.source !== "added" && p.attendancePinned ? "type" : null,
    p.source !== "added" && p.tracksPinned ? "tracks" : null,
    p.hotelSet ? "hotel dates" : null,
  ].filter((w): w is string => w !== null);
}

/** What the rules or a leader gave someone that was then changed by hand: their tracks, their type, their place on the roster. */
const overridden = (p: RosterRow) => editedWhat(p).filter((w) => w !== "notes" && w !== "hotel dates");

/** A track someone is required on; one they are only invited to stays plain. */
const REQUIRED_TEXT = "font-bold";

const SOURCE_LABELS: Record<RosterSource, string> = { rule: "Rules", added: "Added", leader: "Leader choice" };

const FILTER_LABELS: Record<RosterFilter, string> = {
  in: "Eligible",
  required: "Required",
  optional: "Optional",
  declined: "Required, declined",
  excluded: "Removed",
  left: "Left Company",
  all: "All",
};

/** The filters offered above the table; the others still work from a link or the API. */
const SHOWN_FILTERS: RosterFilter[] = ["in", "declined", "excluded", "all"];

const EMPTY: Partial<Record<RosterFilter, string>> = {
  in: "Nobody on the roster yet.",
  declined: "No required person has declined.",
};

export function RosterView({
  event,
  query,
  filter,
  track,
  changedToday,
  page,
  counts,
  awaiting,
  canEdit,
}: {
  event: RosterEvent;
  query: ListQuery<EventRosterSort>;
  filter: RosterFilter;
  track: string | null;
  /** Only those whose entry changed today. */
  changedToday: boolean;
  page: Page<RosterRow>;
  counts: RosterCounts;
  /** Leader Choice leaders with anyone in their org still to decide. */
  awaiting: { email: string; fullName: string; people: number }[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const { set } = useListParams();
  const [busy, setBusy] = useState<"refresh" | "csv" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [person, setPerson] = useState<RosterRow | null>(null);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const sortProps = { sort: query.sort, dir: query.dir };
  const params = useSearchParams();
  /** The roster as it is filtered now, every page of it, as a CSV. */
  const csvHref = `/api/events/${event.id}/roster?${new URLSearchParams([...Array.from(params.entries()).filter(([k]) => k !== "page"), ["format", "csv"]])}`;
  const trackNames = new Map(event.tracks.map((t) => [t.id, t.name]));
  const filterCount: Record<RosterFilter, number> = {
    in: counts.in,
    required: counts.required,
    optional: counts.optional,
    declined: counts.requiredDeclined,
    excluded: counts.excluded,
    left: counts.left,
    all: counts.in + counts.excluded,
  };

  function toggleOpen(id: string) {
    setOpen((was) => (was === id ? null : id));
  }

  /** Fetched and saved in place, so the roster stays where it is instead of navigating to the file. */
  async function downloadCsv() {
    setBusy("csv");
    setError(null);
    try {
      const res = await fetch(csvHref);
      if (!res.ok) {
        setError(`Could not download the CSV (${res.status}).`);
        return;
      }
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "roster.csv";
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setError("Could not download the CSV.");
    } finally {
      setBusy(null);
    }
  }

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

      {awaiting.length > 0 && (
        <motion.div variants={riseChild} className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
          <span className="font-medium">Awaiting leader choices</span>
          {awaiting.map((l, i) => {
            const href = `/leader-choice/${event.id}?${new URLSearchParams({ as: l.email })}`;
            const waiting = l.people > 0;
            return (
              <span key={l.email} title={l.email} className={waiting ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}>
                {i > 0 && "· "}
                {canEdit ? (
                  <Link href={href} className={cn("underline-offset-2 hover:underline", !waiting && "hover:text-foreground")}>
                    {l.fullName} <span className="tabular-nums">({l.people})</span>
                  </Link>
                ) : (
                  <>
                    {l.fullName} <span className="tabular-nums">({l.people})</span>
                  </>
                )}
              </span>
            );
          })}
        </motion.div>
      )}

      <motion.div variants={riseChild} className="flex flex-wrap items-center gap-3">
        <TableSearch value={query.q} placeholder="Search the roster" label="Search the roster" />
        {canEdit && (
          <Button variant="outline" onClick={() => setAdding(true)}>
            <UserPlus />
            Add someone
          </Button>
        )}
        {canEdit && event.followsRules && (
          <Button variant="outline" disabled={busy !== null} onClick={() => refresh()}>
            {busy === "refresh" ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            Refresh now
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          disabled={busy !== null}
          onClick={() => downloadCsv()}
          title="Download everyone the filter, track and search match as a CSV"
        >
          {busy === "csv" ? <Loader2 className="animate-spin" /> : <Download />}
          CSV
        </Button>
      </motion.div>

      <motion.div variants={riseChild} className="flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="Show" className="inline-flex flex-wrap rounded-lg border bg-card p-0.5 shadow-xs">
          {SHOWN_FILTERS.map((f) => (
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
          <Select aria-label="Track" value={track ?? ""} onChange={(e) => set({ track: e.target.value || null })} className="w-auto">
            <option value="">Every track</option>
            {event.tracks.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        )}
        <button
          type="button"
          aria-pressed={changedToday}
          onClick={() => set({ changed: changedToday ? null : "today" })}
          title="Only those whose entry changed today"
          className={cn(
            "inline-flex h-9 items-center rounded-full border px-3.5 text-sm shadow-xs transition-colors",
            changedToday ? "border-brand-border bg-brand-subtle text-foreground" : "bg-card text-muted-foreground hover:text-foreground",
          )}
        >
          Today
        </button>
      </motion.div>

      <motion.div variants={riseChild} className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-160 text-sm">
            <thead>
              <tr className={HEADER_ROW}>
                <SortHeader column="name" {...sortProps}>
                  Name
                </SortHeader>
                <SortHeader column="role" {...sortProps}>
                  Role
                </SortHeader>
                <PlainHeader>Tracks</PlainHeader>
                <SortHeader column="rsvp" {...sortProps}>
                  RSVP
                </SortHeader>
                <SortHeader column="updatedAt" {...sortProps}>
                  Updated
                </SortHeader>
              </tr>
            </thead>
            <tbody>
              {page.rows.map((p) => {
                const expanded = open === p.id;
                const edited = editedWhat(p).length > 0;
                return (
                  <Fragment key={p.id}>
                    <tr
                      onClick={() => toggleOpen(p.id)}
                      className={cn(
                        "group cursor-pointer border-b transition-colors hover:bg-muted/30",
                        expanded ? "border-b-0 bg-muted/30" : "last:border-b-0",
                        (p.excluded || p.left) && "text-muted-foreground",
                      )}
                    >
                      <td className="px-5 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            aria-expanded={expanded}
                            aria-controls={`person-${p.id}`}
                            onClick={(ev) => {
                              ev.stopPropagation();
                              toggleOpen(p.id);
                            }}
                            className="-mx-1 flex cursor-pointer items-center gap-1.5 rounded-md px-1 text-left font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                          >
                            <ChevronRight
                              className={cn(
                                "size-3.5 shrink-0 text-muted-foreground opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100",
                                expanded && "rotate-90",
                              )}
                            />
                            {p.name || p.email}
                          </button>
                          <button
                            type="button"
                            aria-label={edited ? `Edit ${p.name || p.email}, who has changes made by hand` : `Edit ${p.name || p.email}`}
                            title={
                              edited ? `Edit tracks and notes (changed by hand: ${editedWhat(p).join(", ")})` : "Edit tracks and notes"
                            }
                            onClick={(ev) => {
                              ev.stopPropagation();
                              setPerson(p);
                            }}
                            className={cn(
                              "cursor-pointer rounded-md p-0.5 outline-none transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50",
                              !edited && "opacity-0",
                            )}
                          >
                            <Pencil className={cn("size-3.5", edited ? "text-green-500" : "text-foreground dark:text-white")} />
                          </button>
                          {p.external && <Badge variant="outline">Guest</Badge>}
                          {p.left ? <Badge variant="outline">Left Company</Badge> : p.excluded && <Badge variant="outline">Removed</Badge>}
                        </div>
                      </td>
                      <td className="px-5 py-2.5">{p.role || "—"}</td>
                      <td className="px-5 py-2.5">
                        {p.tracks.length === 0 && "—"}
                        {p.tracks.map((t, i) => (
                          <Fragment key={t}>
                            {i > 0 && ", "}
                            <span className={cn(p.trackAttendance[t] === "required" && REQUIRED_TEXT)}>
                              {trackNames.get(t) ?? "A removed track"}
                            </span>
                          </Fragment>
                        ))}
                      </td>
                      <td className="max-w-72 px-5 py-2.5">
                        {p.rsvp === null ? <span className="text-muted-foreground">—</span> : p.rsvp ? "Coming" : "Not coming"}
                        {p.rsvp === false && p.declineReason && (
                          <div className="line-clamp-2 text-xs text-muted-foreground" title={p.declineReason}>
                            {p.declineReason}
                          </div>
                        )}
                      </td>
                      <td className="px-5 py-2.5 whitespace-nowrap text-muted-foreground tabular-nums">
                        {formatWhen(new Date(p.updatedAt).toISOString())}
                      </td>
                    </tr>
                    {expanded && (
                      <tr
                        id={`person-${p.id}`}
                        onClick={(ev) => {
                          // Buttons and links inside keep their own behaviour, and selecting text to copy it does not close.
                          if ((ev.target as HTMLElement).closest("a, button, input, select, textarea, [role=button]")) return;
                          if (window.getSelection()?.toString()) return;
                          toggleOpen(p.id);
                        }}
                        className="cursor-pointer border-b bg-muted/30 last:border-b-0"
                      >
                        <td colSpan={5} className="px-5 pt-1 pb-4 pl-10">
                          <dl className="grid gap-x-8 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
                            <dt className="text-muted-foreground">Email</dt>
                            <dd>{p.email ?? "—"}</dd>
                            <dt className="text-muted-foreground">Department</dt>
                            <dd>{[p.department, p.site].filter(Boolean).join(" · ") || "—"}</dd>
                            <dt className="text-muted-foreground">Tracks</dt>
                            <dd>
                              {p.tracks.length === 0 && "—"}
                              <ul className="space-y-0.5">
                                {p.tracks.map((t) => (
                                  <li key={t}>
                                    {trackNames.get(t) ?? "A removed track"}
                                    {": "}
                                    <span className={cn(p.trackAttendance[t] === "required" && REQUIRED_TEXT)}>
                                      {SPACE_LABELS[p.trackAttendance[t] ?? p.attendance]}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                              {p.attendancePinned && p.source !== "added" && (
                                <span className="text-xs text-muted-foreground">Required or optional picked by hand</span>
                              )}
                            </dd>
                            {event.hotel && (
                              <>
                                <dt className="text-muted-foreground">Hotel</dt>
                                <dd>
                                  <ul className="space-y-0.5">
                                    <li>
                                      Allowed:{" "}
                                      {p.hotelWindow
                                        ? formatDays(p.hotelWindow.from, p.hotelWindow.to).replace(" – ", " to ")
                                        : "no hotel track they attend"}
                                    </li>
                                    <li>
                                      {p.hotelSet ? "Set by hand" : "Selected"}:{" "}
                                      {p.hotelArrival && p.hotelDeparture ? (
                                        formatDays(p.hotelArrival, p.hotelDeparture).replace(" – ", " to ")
                                      ) : (
                                        <span className="text-muted-foreground">{p.rsvp === false ? "not coming" : "not picked yet"}</span>
                                      )}
                                    </li>
                                  </ul>
                                </dd>
                              </>
                            )}
                            <dt className="text-muted-foreground">Source</dt>
                            <dd>
                              {SOURCE_LABELS[p.source]}
                              {overridden(p).length > 0 && (
                                <span className="text-muted-foreground"> · {overridden(p).join(", ")} changed by hand</span>
                              )}
                            </dd>
                            {p.notes.trim() && (
                              <>
                                <dt className="text-muted-foreground">Notes</dt>
                                <dd className="whitespace-pre-wrap">{p.notes}</dd>
                              </>
                            )}
                          </dl>
                          {/* Keyed on when they last changed, so an edit or a refresh brings their newest changes in. */}
                          <PersonHistory key={new Date(p.updatedAt).toISOString()} eventId={event.id} rosterId={p.id} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {page.rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-muted-foreground">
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

      <PersonDialog
        eventId={event.id}
        person={person}
        tracks={event.tracks}
        hotel={event.hotel}
        canEdit={canEdit}
        onClose={() => setPerson(null)}
      />
      {canEdit && <AddSomeoneDialog eventId={event.id} open={adding} onOpenChange={setAdding} tracks={event.tracks} />}
    </motion.div>
  );
}
