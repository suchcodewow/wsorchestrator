"use client";

/**
 * An event's roster: who is in scope, required or optional, how many on each
 * track, and the rooms each night needs; filterable to the required who have
 * declined, with their reasons. Whoever can change the event adds employees
 * and guests by hand, takes people off, picks their tracks and space, and
 * brings the roster up to date with its rules.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { Loader2, RefreshCw, UserPlus } from "lucide-react";
import { HEADER_ROW, LINK_ROW, Pager, PlainHeader, SortHeader, TableSearch, useListParams, useRowLink } from "@/components/data-table";
import { EmployeePicker } from "@/components/employee-picker";
import { QUESTION_SELECT } from "@/components/question-list-editor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ROSTER_ATTENDANCE, ROSTER_SPACES, type RosterAttendance, type RosterSpace } from "@/db/schema";
import type { HotelNight, RosterCounts, RosterFilter, RosterRow } from "@/lib/events/roster";
import type { EventRosterSort } from "@/lib/list-specs";
import { riseChild, staggerParent } from "@/lib/motion";
import type { ListQuery, Page } from "@/lib/paging";
import { cn } from "@/lib/utils";
import { formatWhen } from "@/lib/format-values";
import { nightLabel } from "../../format";
import { SPACE_LABELS } from "../../roster-spaces-rows";
import { ChangesDialog } from "./changes-dialog";
import { GuestDialog } from "./guest-dialog";
import { PersonDialog } from "./person-dialog";

export type RosterEvent = {
  id: string;
  startDate: string;
  /** The names of the rule groups in each space of its roster. */
  spaces: Record<RosterSpace, string[]>;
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

const ERRORS: Record<string, string> = {
  not_employee: "Nobody active on the employee list has that email; add them as a guest instead.",
  exists: "They are on the roster already.",
  full: "The roster is as long as it can be.",
};

export function RosterView({
  event,
  query,
  filter,
  track,
  page,
  counts,
  nights,
  canEdit,
}: {
  event: RosterEvent;
  query: ListQuery<EventRosterSort>;
  filter: RosterFilter;
  track: string | null;
  page: Page<RosterRow>;
  counts: RosterCounts;
  nights: HotelNight[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const rowLink = useRowLink();
  const { set } = useListParams();
  const [busy, setBusy] = useState<"add" | "refresh" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [person, setPerson] = useState<RosterRow | null>(null);
  const [addingGuest, setAddingGuest] = useState(false);
  const [showChanges, setShowChanges] = useState(false);
  /** The space someone added by hand goes in. */
  const [addAs, setAddAs] = useState<RosterAttendance>("required");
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
  const followsRules = ROSTER_SPACES.some((s) => event.spaces[s].length > 0);

  async function addEmployee(email: string) {
    setBusy("add");
    setError(null);
    try {
      const res = await fetch(`/api/events/${event.id}/roster`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, attendance: addAs }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(ERRORS[body?.error ?? ""] ?? `Could not add them (${res.status}).`);
        return false;
      }
      router.refresh();
      return true;
    } catch {
      setError("Could not reach the server.");
      return false;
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
      <motion.div variants={riseChild} className="grid gap-4 lg:grid-cols-2">
        <div className="divide-y overflow-hidden rounded-2xl border bg-card text-sm shadow-sm">
          <Row
            label="In scope"
            value={`${counts.in.toLocaleString()}: ${counts.required.toLocaleString()} required, ${counts.optional.toLocaleString()} optional`}
          />
          <Row
            label="Coming"
            value={`${counts.attending.toLocaleString()} said yes, ${counts.declined.toLocaleString()} no (${counts.requiredDeclined.toLocaleString()} required)`}
          />
          {event.tracks.map((t) => (
            <Row key={t.id} label={t.name} value={(counts.tracks[t.id] ?? 0).toLocaleString()} />
          ))}
          {ROSTER_SPACES.map((s) => (
            <Row key={s} label={SPACE_LABELS[s]} value={event.spaces[s].join(", ") || "None"} />
          ))}
          {event.rosterRefreshedAt && <Row label="Last refreshed" value={formatWhen(event.rosterRefreshedAt)} />}
        </div>
        <div className="divide-y overflow-hidden rounded-2xl border bg-card text-sm shadow-sm">
          <div className="px-5 py-2.5 font-medium">Hotel rooms</div>
          {nights.length === 0 ? (
            <p className="px-5 py-2.5 text-muted-foreground">Harness is not booking a hotel for this event.</p>
          ) : (
            nights.map((n) => (
              <Row
                key={n.night}
                label={`Night of ${nightLabel(event.startDate, n.night)}`}
                value={`${n.rooms.toLocaleString()} ${n.rooms === 1 ? "room" : "rooms"}, ${n.confirmed.toLocaleString()} confirmed`}
              />
            ))
          )}
        </div>
      </motion.div>

      {canEdit && (
        <motion.div variants={riseChild} className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-2">
            <EmployeePicker id="roster-add" label="Add an employee" placeholder="Name or email" busy={busy === "add"} onAdd={addEmployee} />
            <select
              aria-label="Add them as"
              value={addAs}
              onChange={(e) => setAddAs(e.target.value as RosterAttendance)}
              className={cn(QUESTION_SELECT, "w-auto")}
            >
              {ROSTER_ATTENDANCE.map((a) => (
                <option key={a} value={a}>
                  as {SPACE_LABELS[a]}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setAddingGuest(true)}>
              <UserPlus />
              Add a guest
            </Button>
            {followsRules && (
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
      {canEdit && (
        <GuestDialog eventId={event.id} open={addingGuest} onOpenChange={setAddingGuest} tracks={event.tracks} attendance={addAs} />
      )}
      {canEdit && showChanges && <ChangesDialog eventId={event.id} onClose={() => setShowChanges(false)} />}
    </motion.div>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-5 py-2.5">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right font-medium tabular-nums">{value}</span>
    </div>
  );
}
