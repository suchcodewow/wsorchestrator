"use client";

/**
 * Creates or changes an event: where and when, the rules its roster follows,
 * its tracks, and its Additional Staff. Saving sends the whole of it; someone
 * at Edit sees the staff but cannot change them, and their save leaves them be.
 */

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Copy, Loader2, Plus, Trash2, X } from "lucide-react";
import { EmployeePicker } from "@/components/employee-picker";
import { QUESTION_SELECT } from "@/components/question-list-editor";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { EVENT_ACCESS_LEVELS, EVENT_LIMITS, type EventAccessLevel } from "@/db/schema";
import type { EventDetail, TrackSource } from "@/lib/events/events";
import { ACCESS_LEVEL_LABELS } from "@/lib/events/levels";
import { riseChild, staggerParent } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { formatDays } from "./format";

type TrackDraft = {
  key: string;
  id?: string;
  name: string;
  startDay: number;
  days: number;
  hotel: boolean;
  hotelFrom: number;
  hotelTo: number;
  ruleGroupId: string | null;
  copyFrom?: string;
  /** What copyFrom names, to show. */
  copyLabel?: string;
  sessions: number;
};

type AccessDraft = { email: string; name: string | null; level: EventAccessLevel };

const ERRORS: Record<string, string> = {
  invalid: "Check the name, the start date and every track: each needs a name, and hotel nights that run forwards.",
  unknown_track: "A track it copies from is no longer there; pick another.",
  unknown_reference: "The facility or a rule group was removed; pick another.",
  duplicate_access: "Someone is on the Additional Staff twice.",
  admin_only: "Only an Events Administrator adds or removes someone at Admin.",
  not_found: "Someone removed this event.",
};

const key = () => crypto.randomUUID();

const newTrack = (n: number): TrackDraft => ({
  key: key(),
  name: n === 0 ? "Main" : `Track ${n + 1}`,
  startDay: 1,
  days: 1,
  hotel: false,
  hotelFrom: 0,
  hotelTo: 0,
  ruleGroupId: null,
  sessions: 0,
});

export function EventDialog({
  open,
  onOpenChange,
  eventId,
  grantsAdmin,
  managesStaff = true,
  facilities,
  ruleGroups,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The event to change, or null for a new one. */
  eventId: string | null;
  /** Whether the person saving may add or remove someone at Admin. */
  grantsAdmin: boolean;
  /** Whether they may change who is on its Additional Staff at all: an admin on the event. */
  managesStaff?: boolean;
  facilities: { id: string; name: string }[];
  ruleGroups: { id: string; name: string }[];
  onSaved: (id: string) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <EventForm
          key={eventId ?? "new"}
          eventId={eventId}
          grantsAdmin={grantsAdmin}
          managesStaff={managesStaff}
          facilities={facilities}
          ruleGroups={ruleGroups}
          onClose={() => onOpenChange(false)}
          onSaved={(id) => {
            onOpenChange(false);
            onSaved(id);
          }}
        />
      )}
    </Dialog>
  );
}

function EventForm({
  eventId,
  grantsAdmin,
  managesStaff,
  facilities,
  ruleGroups,
  onClose,
  onSaved,
}: {
  eventId: string | null;
  grantsAdmin: boolean;
  managesStaff: boolean;
  facilities: { id: string; name: string }[];
  ruleGroups: { id: string; name: string }[];
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const [loaded, setLoaded] = useState(eventId === null);
  const [name, setName] = useState("");
  const [location, setLocation] = useState("");
  const [startDate, setStartDate] = useState("");
  const [facilityId, setFacilityId] = useState<string | null>(null);
  const [ruleGroupId, setRuleGroupId] = useState<string | null>(null);
  const [rosterLocked, setRosterLocked] = useState(false);
  const [tracks, setTracks] = useState<TrackDraft[]>(() => [newTrack(0)]);
  const [access, setAccess] = useState<AccessDraft[]>([]);
  const [sources, setSources] = useState<TrackSource[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    (async () => {
      try {
        const [eventRes, sourcesRes] = await Promise.all([
          eventId ? fetch(`/api/events/${eventId}`, { signal: ctrl.signal }) : null,
          fetch(`/api/events/track-sources${eventId ? `?except=${eventId}` : ""}`, { signal: ctrl.signal }),
        ]);
        if (sourcesRes.ok) setSources(((await sourcesRes.json()) as { sources: TrackSource[] }).sources);
        if (eventRes) {
          if (!eventRes.ok) {
            setError(ERRORS.not_found!);
            return;
          }
          const e = (await eventRes.json()) as EventDetail;
          setName(e.name);
          setLocation(e.location);
          setStartDate(e.startDate);
          setFacilityId(e.facilityId);
          setRuleGroupId(e.ruleGroupId);
          setRosterLocked(e.rosterLocked);
          setTracks(
            e.tracks.map((t) => ({
              key: t.id,
              id: t.id,
              name: t.name,
              startDay: t.startDay,
              days: t.days,
              hotel: t.hotelFrom !== null,
              hotelFrom: t.hotelFrom ?? 0,
              hotelTo: t.hotelTo ?? 0,
              ruleGroupId: t.ruleGroupId,
              sessions: t.sessions,
            })),
          );
          setAccess(e.access.map((a) => ({ email: a.email, name: a.name, level: a.level })));
          setLoaded(true);
        }
      } catch {
        if (!ctrl.signal.aborted) setError("Could not reach the server.");
      }
    })();
    return () => ctrl.abort();
  }, [eventId]);

  function change(k: string, patch: Partial<TrackDraft>) {
    setTracks((list) => list.map((t) => (t.key === k ? { ...t, ...patch } : t)));
  }

  function copyTracksOf(source: TrackSource) {
    setTracks((list) => {
      // A lone untouched first track gives way to the copies.
      const keep = list.length === 1 && !list[0]!.id && list[0]!.name === "Main" && list[0]!.sessions === 0 ? [] : list;
      const copies = source.tracks.map((t) => ({
        key: key(),
        name: t.name,
        startDay: t.startDay,
        days: t.days,
        hotel: t.hotelFrom !== null,
        hotelFrom: t.hotelFrom ?? 0,
        hotelTo: t.hotelTo ?? 0,
        ruleGroupId: t.ruleGroupId,
        copyFrom: t.id,
        copyLabel: `${source.eventName}: ${t.name}`,
        sessions: t.sessions,
      }));
      return [...keep, ...copies].slice(0, EVENT_LIMITS.tracks);
    });
  }

  async function save() {
    setPending(true);
    setError(null);
    const body = {
      name,
      location,
      startDate,
      facilityId,
      ruleGroupId,
      rosterLocked,
      tracks: tracks.map((t) => ({
        ...(t.id ? { id: t.id } : {}),
        name: t.name,
        startDay: t.startDay,
        days: t.days,
        hotelFrom: t.hotel ? t.hotelFrom : null,
        hotelTo: t.hotel ? t.hotelTo : null,
        ruleGroupId: t.ruleGroupId,
        ...(!t.id && t.copyFrom ? { copyFrom: t.copyFrom } : {}),
      })),
      ...(managesStaff && { access: access.map(({ email, level }) => ({ email, level })) }),
    };
    try {
      const res = await fetch(eventId ? `/api/events/${eventId}` : "/api/events", {
        method: eventId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await res.json().catch(() => null);
      if (!res.ok) {
        setError(ERRORS[result?.error ?? ""] ?? `Could not save (${res.status}).`);
        return;
      }
      onSaved(eventId ?? result.id);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setPending(false);
    }
  }

  const levels = EVENT_ACCESS_LEVELS.filter((l) => grantsAdmin || l !== "admin");

  return (
    <DialogContent className="sm:max-w-3xl">
      <DialogHeader>
        <DialogTitle>{eventId ? name || "Event" : "New event"}</DialogTitle>
        {startDate && tracks.length > 0 && (
          <DialogDescription>
            {formatDays(startDate, lastDayDate(startDate, tracks))}, {tracks.length} {tracks.length === 1 ? "track" : "tracks"}
          </DialogDescription>
        )}
      </DialogHeader>

      {!loaded ? (
        <DialogBody className="flex justify-center py-10">
          {error ? <p className="text-sm text-destructive">{error}</p> : <Loader2 className="size-5 animate-spin text-muted-foreground" />}
        </DialogBody>
      ) : (
        <motion.form
          variants={staggerParent(0.04, 0.08)}
          initial="hidden"
          animate="show"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          className="contents"
        >
          <DialogBody className="grid gap-6">
            <motion.div variants={riseChild} className="grid gap-4 sm:grid-cols-2">
              <Field id="ev-name" label="Name">
                <Input
                  id="ev-name"
                  value={name}
                  maxLength={EVENT_LIMITS.name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  autoFocus
                />
              </Field>
              <Field id="ev-location" label="Location">
                <Input
                  id="ev-location"
                  value={location}
                  maxLength={EVENT_LIMITS.location}
                  placeholder="City, venue"
                  onChange={(e) => setLocation(e.target.value)}
                />
              </Field>
              <Field id="ev-start" label="Day 1">
                <Input id="ev-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
              </Field>
              <Field id="ev-facility" label="Facility">
                <select
                  id="ev-facility"
                  value={facilityId ?? ""}
                  onChange={(e) => setFacilityId(e.target.value || null)}
                  className={QUESTION_SELECT}
                >
                  <option value="">None</option>
                  {facilities.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field id="ev-rules" label="Roster rules">
                <select
                  id="ev-rules"
                  value={ruleGroupId ?? ""}
                  onChange={(e) => setRuleGroupId(e.target.value || null)}
                  className={QUESTION_SELECT}
                >
                  <option value="">None: people are added by hand</option>
                  {ruleGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </Field>
              <label className="flex items-center gap-2 self-end pb-2 text-sm">
                <input
                  type="checkbox"
                  checked={rosterLocked}
                  onChange={(e) => setRosterLocked(e.target.checked)}
                  className="size-4 accent-brand"
                />
                Lock the roster through HiBob syncs
              </label>
            </motion.div>

            <motion.section variants={riseChild} className="grid gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-medium">Tracks</h3>
                {sources.length > 0 && (
                  <select
                    aria-label="Copy tracks from another event"
                    value=""
                    onChange={(e) => {
                      const source = sources.find((s) => s.eventId === e.target.value);
                      if (source) copyTracksOf(source);
                    }}
                    className={cn(QUESTION_SELECT, "w-auto")}
                  >
                    <option value="">Copy tracks from…</option>
                    {sources.map((s) => (
                      <option key={s.eventId} value={s.eventId}>
                        {s.eventName} ({s.tracks.length})
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <div className="divide-y rounded-lg border">
                {tracks.map((t, i) => (
                  <div key={t.key} className="grid gap-2 px-3 py-2.5">
                    <div className="flex flex-wrap items-end gap-2">
                      <Field id={`tr-name-${t.key}`} label="Name" className="min-w-40 flex-1">
                        <Input
                          id={`tr-name-${t.key}`}
                          value={t.name}
                          maxLength={EVENT_LIMITS.name}
                          onChange={(e) => change(t.key, { name: e.target.value })}
                        />
                      </Field>
                      <Field id={`tr-start-${t.key}`} label="From day">
                        <Input
                          id={`tr-start-${t.key}`}
                          type="number"
                          min={1}
                          max={EVENT_LIMITS.trackStart}
                          value={t.startDay}
                          onChange={(e) => change(t.key, { startDay: Number(e.target.value) || 1 })}
                          className="w-20 tabular-nums"
                        />
                      </Field>
                      <Field id={`tr-days-${t.key}`} label="Days">
                        <Input
                          id={`tr-days-${t.key}`}
                          type="number"
                          min={1}
                          max={EVENT_LIMITS.trackDays}
                          value={t.days}
                          onChange={(e) => change(t.key, { days: Number(e.target.value) || 1 })}
                          className="w-20 tabular-nums"
                        />
                      </Field>
                      <Field id={`tr-rules-${t.key}`} label="Who">
                        <select
                          id={`tr-rules-${t.key}`}
                          value={t.ruleGroupId ?? ""}
                          onChange={(e) => change(t.key, { ruleGroupId: e.target.value || null })}
                          className={cn(QUESTION_SELECT, "w-44")}
                        >
                          <option value="">Whole roster</option>
                          {ruleGroups.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.name}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove track ${t.name || i + 1}`}
                        disabled={tracks.length === 1}
                        className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => setTracks((list) => list.filter((x) => x.key !== t.key))}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={t.hotel}
                          onChange={(e) =>
                            change(t.key, {
                              hotel: e.target.checked,
                              hotelFrom: Math.max(0, t.startDay - 1),
                              hotelTo: t.startDay + t.days - 2,
                            })
                          }
                          className="size-3.5 accent-brand"
                        />
                        Hotel
                      </label>
                      {t.hotel && (
                        <span className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
                          nights of day
                          <Input
                            type="number"
                            aria-label={`${t.name} first hotel night`}
                            min={0}
                            max={90}
                            value={t.hotelFrom}
                            onChange={(e) => change(t.key, { hotelFrom: Number(e.target.value) || 0 })}
                            className="h-8 w-16 tabular-nums"
                          />
                          to
                          <Input
                            type="number"
                            aria-label={`${t.name} last hotel night`}
                            min={0}
                            max={90}
                            value={t.hotelTo}
                            onChange={(e) => change(t.key, { hotelTo: Number(e.target.value) || 0 })}
                            className="h-8 w-16 tabular-nums"
                          />
                          <span className="text-xs">(0 is the night before day 1)</span>
                        </span>
                      )}
                      {t.copyLabel && !t.id && (
                        <span className="inline-flex items-center gap-1 text-muted-foreground">
                          <Copy className="size-3.5" />
                          Schedule from {t.copyLabel}
                          <button
                            type="button"
                            aria-label="Don't copy its schedule"
                            className="rounded p-0.5 hover:bg-muted hover:text-foreground"
                            onClick={() => change(t.key, { copyFrom: undefined, copyLabel: undefined })}
                          >
                            <X className="size-3" />
                          </button>
                        </span>
                      )}
                      {t.id && t.sessions > 0 && (
                        <span className="text-muted-foreground">
                          {t.sessions} {t.sessions === 1 ? "session" : "sessions"}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <Button
                type="button"
                variant="outline"
                className="w-fit"
                disabled={tracks.length >= EVENT_LIMITS.tracks}
                onClick={() => setTracks((list) => [...list, newTrack(list.length)])}
              >
                <Plus />
                Add track
              </Button>
            </motion.section>

            <motion.section variants={riseChild} className="grid gap-2">
              <h3 className="text-sm font-medium">
                Additional Staff <span className="font-normal text-muted-foreground">(optional)</span>
              </h3>
              {managesStaff && (
                <EmployeePicker
                  id="ev-access"
                  label="Add someone"
                  placeholder="Name, or any email address"
                  busy={false}
                  allowAnyEmail
                  onAdd={async (email, fullName) => {
                    const address = email.trim().toLowerCase();
                    if (access.some((a) => a.email === address)) return true;
                    setAccess((list) => [...list, { email: address, name: fullName ?? null, level: "view" }]);
                    return true;
                  }}
                />
              )}
              {access.length > 0 && (
                <ul className="max-h-56 divide-y overflow-y-auto rounded-lg border">
                  {access.map((a) => {
                    const fixed = !managesStaff || (a.level === "admin" && !grantsAdmin);
                    return (
                      <li key={a.email} className="flex items-center gap-3 px-3 py-1.5 text-sm">
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">{a.name || a.email}</div>
                          {a.name && <div className="truncate text-xs text-muted-foreground">{a.email}</div>}
                        </div>
                        <select
                          aria-label={`${a.name || a.email}'s access`}
                          value={a.level}
                          disabled={fixed}
                          onChange={(e) =>
                            setAccess((list) =>
                              list.map((x) => (x.email === a.email ? { ...x, level: e.target.value as EventAccessLevel } : x)),
                            )
                          }
                          className={cn(QUESTION_SELECT, "h-8 w-24")}
                        >
                          {(fixed ? EVENT_ACCESS_LEVELS : levels).map((l) => (
                            <option key={l} value={l}>
                              {ACCESS_LEVEL_LABELS[l]}
                            </option>
                          ))}
                        </select>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove ${a.name || a.email}`}
                          disabled={fixed}
                          className="size-7 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => setAccess((list) => list.filter((x) => x.email !== a.email))}
                        >
                          <X className="size-3.5" />
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </motion.section>
          </DialogBody>

          {error && (
            <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} role="alert" className="px-6 text-sm text-destructive">
              {error}
            </motion.p>
          )}

          <DialogFooter>
            <Button type="button" variant="ghost" disabled={pending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="brand" disabled={pending || !name.trim() || !startDate || tracks.some((t) => !t.name.trim())}>
              {pending && <Loader2 className="animate-spin" />}
              {eventId ? "Save" : "Create event"}
            </Button>
          </DialogFooter>
        </motion.form>
      )}
    </DialogContent>
  );
}

function Field({ id, label, className, children }: { id: string; label: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn("grid gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
    </div>
  );
}

/** The date of the event's last day, from its tracks. */
function lastDayDate(start: string, tracks: TrackDraft[]): string {
  const last = Math.max(1, ...tracks.map((t) => t.startDay + t.days - 1));
  const d = new Date(`${start}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + last - 1);
  return d.toISOString().slice(0, 10);
}
