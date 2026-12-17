"use client";

/**
 * Creates or changes an event: its name and region, whether it is active, its
 * tracks with their dates, whether Harness books a hotel for each, and the
 * rule groups in each track's Required, Optional and Ignored spaces, and its
 * Additional Staff. The roster is everyone some track puts on. The event has no dates of
 * its own; it runs from its earliest track's first day. Saving sends the whole
 * of it; someone at Edit sees the staff but cannot change them, and their save
 * leaves them be. Laid out as the Schedule a workshop form is: filled fields,
 * and grouped rows in cards.
 */

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Copy, GripVertical, Loader2, Plus, Trash2, X } from "lucide-react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { EmployeePicker } from "@/components/employee-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FloatingField, FloatingSelect } from "@/components/ui/floating-field";
import { EVENT_ACCESS_LEVELS, EVENT_LIMITS, type EventAccessLevel, type EventStatus } from "@/db/schema";
import type { EventDetail, TrackRow, TrackSource } from "@/lib/events/events";
import { ACCESS_LEVEL_LABELS } from "@/lib/events/levels";
import { INTERNATIONAL_EARLY_DAYS, MAX_EARLY_ARRIVAL_ZONES } from "@/lib/events/regions";
import { timeZoneChoices } from "@/lib/timezones";
import { daysFrom, shiftDay, trackDaysOf } from "@/lib/events/track-dates";
import { useRequiredCheck } from "@/components/use-required-check";
import { riseChild, staggerParent } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { EVENT_STATUS_LABELS } from "./format";
import { EMPTY_SPACES, RosterSpacesRows, type LeaderDraft, type RosterSpaceDraft } from "./roster-spaces-rows";
import { Select } from "@/components/ui/select";

type TrackDraft = {
  key: string;
  id?: string;
  name: string;
  /** `YYYY-MM-DD`, or empty until picked. */
  startDate: string;
  endDate: string;
  /** Whether Harness books a hotel for it, on its days. */
  hotel: boolean;
  /** The rule groups in each of its spaces, by id. */
  spaces: RosterSpaceDraft;
  /** Its Required Teams. */
  teams: LeaderDraft[];
  /** Its Leader Choice. */
  leaders: LeaderDraft[];
  copyFrom?: string;
  /** What copyFrom names, to show. */
  copyLabel?: string;
  sessions: number;
};

type StaffDraft = { email: string; name: string | null; level: EventAccessLevel };

/** Every card in the form: one radius, clipped so a section header's fill follows the corners. */
const CARD = "divide-y overflow-hidden rounded-2xl border";

const ERRORS: Record<string, string> = {
  invalid: "Check the name, the time zone and every track: each needs a name and dates.",
  invalid_dates: "Check the tracks' dates.",
  unknown_track: "A track it copies from is no longer there; pick another.",
  unknown_reference: "The facility or a rule group was removed; pick another.",
  duplicate_staff: "Someone is on the Additional Staff twice.",
  admin_only: "Only an Events Administrator adds or removes someone at Admin.",
  not_found: "Someone removed this event.",
  not_leader: "Everyone in a Leader Choice must manage someone.",
};

const key = () => crypto.randomUUID();

/** A new track, on the dates of the first of `list` if it has one. */
const newTrack = (list: TrackDraft[]): TrackDraft => ({
  key: key(),
  name: list.length === 0 ? "Main" : `Track ${list.length + 1}`,
  startDate: list[0]?.startDate ?? "",
  endDate: list[0]?.endDate ?? "",
  hotel: false,
  spaces: EMPTY_SPACES,
  teams: [],
  leaders: [],
  sessions: 0,
});

/** A saved track as the form holds it. */
const draftOf = (t: TrackRow): Omit<TrackDraft, "key"> => ({
  name: t.name,
  startDate: t.startDate,
  endDate: t.endDate,
  hotel: t.hotel,
  spaces: {
    required: t.spaces.required.map((g) => g.id),
    optional: t.spaces.optional.map((g) => g.id),
    ignored: t.spaces.ignored.map((g) => g.id),
  },
  teams: t.teams,
  leaders: t.leaders,
  sessions: t.sessions,
});

/** Today in the browser's time zone, `YYYY-MM-DD`. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Moves a track to start on `startDate`, keeping its length. */
function movedTo(t: TrackDraft, startDate: string): Partial<TrackDraft> {
  if (!startDate || !t.startDate) return { startDate, endDate: t.endDate || startDate };
  return { startDate, endDate: t.endDate ? shiftDay(t.endDate, daysFrom(t.startDate, startDate)) : startDate };
}

/** The tracks' dates as the server will take them, or why not; null while one is still missing a date. */
function countedDates(tracks: TrackDraft[]): ReturnType<typeof trackDaysOf> | null {
  if (tracks.length === 0 || tracks.some((t) => !t.startDate || !t.endDate)) return null;
  return trackDaysOf(tracks.map((t) => ({ startDate: t.startDate, endDate: t.endDate })));
}

export function EventDialog({
  open,
  onOpenChange,
  eventId,
  grantsAdmin,
  managesStaff = true,
  facilities,
  ruleGroups,
  onSaved,
  onCopySchedule,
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
  /** Opens the copy of an earlier event's schedule into this one's; only on an event being changed. */
  onCopySchedule?: () => void;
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
          onCopySchedule={onCopySchedule}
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
  onCopySchedule,
}: {
  eventId: string | null;
  grantsAdmin: boolean;
  managesStaff: boolean;
  facilities: { id: string; name: string }[];
  ruleGroups: { id: string; name: string }[];
  onClose: () => void;
  onSaved: (id: string) => void;
  onCopySchedule?: () => void;
}) {
  const [loaded, setLoaded] = useState(eventId === null);
  const [name, setName] = useState("");
  const [location, setLocation] = useState("");
  const [earlyArrival, setEarlyArrival] = useState(false);
  /** Kept as typed so the box can be cleared; a number once it is saved. */
  const [earlyZones, setEarlyZones] = useState("3");
  const [status, setStatus] = useState<EventStatus>("active");
  const [facilityId, setFacilityId] = useState<string | null>(null);
  /** The first check-in and the last check-out. */
  const [tracks, setTracks] = useState<TrackDraft[]>([]);
  const [staff, setStaff] = useState<StaffDraft[]>([]);
  const [sources, setSources] = useState<TrackSource[]>([]);
  const [tab, setTab] = useState<"info" | "tracks">("info");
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
          setEarlyArrival(e.earlyArrival);
          setEarlyZones(String(e.earlyArrivalZones));
          setStatus(e.status);
          setFacilityId(e.facilityId);
          setTracks(e.tracks.map((t) => ({ key: t.id, id: t.id, ...draftOf(t) })));
          setStaff(e.staff.map((a) => ({ email: a.email, name: a.name, level: a.level })));
          setLoaded(true);
        }
      } catch {
        if (!ctrl.signal.aborted) setError("Could not reach the server.");
      }
    })();
    return () => ctrl.abort();
  }, [eventId]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  /** Dropping a track on another moves it there; the order saved is the order everywhere tracks are listed. */
  function onTrackDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    setTracks((list) =>
      arrayMove(
        list,
        list.findIndex((t) => t.key === active.id),
        list.findIndex((t) => t.key === over.id),
      ),
    );
  }

  function change(k: string, patch: Partial<TrackDraft>) {
    setTracks((list) => list.map((t) => (t.key === k ? { ...t, ...patch } : t)));
  }

  function copyTracksOf(source: TrackSource) {
    setTracks((list) => {
      // A lone untouched first track gives way to the copies.
      const keep = list.length === 1 && !list[0]!.id && list[0]!.name === "Main" && list[0]!.sessions === 0 ? [] : list;
      // The copies keep their dates against one another, starting from this
      // event's first day, or today while it has none yet.
      const starts = keep.map((t) => t.startDate).filter(Boolean);
      const from = starts.length > 0 ? starts.reduce((a, b) => (b < a ? b : a)) : today();
      const by = daysFrom(source.startDate, from);
      const shift = (d: string) => (d ? shiftDay(d, by) : d);
      const copies = source.tracks.map((t) => {
        const draft = draftOf(t);
        return {
          ...draft,
          key: key(),
          startDate: shift(draft.startDate),
          endDate: shift(draft.endDate),
          copyFrom: t.id,
          copyLabel: `${source.eventName}: ${t.name}`,
        };
      });
      return [...keep, ...copies].slice(0, EVENT_LIMITS.tracks);
    });
  }

  async function save() {
    setPending(true);
    setError(null);
    const body = {
      name,
      location,
      earlyArrival,
      earlyArrivalZones: Number(earlyZones),
      status,
      facilityId,
      tracks: tracks.map((t) => ({
        ...(t.id ? { id: t.id } : {}),
        name: t.name,
        startDate: t.startDate,
        endDate: t.endDate,
        hotel: t.hotel,
        spaces: t.spaces,
        teams: t.teams.map((l) => l.email),
        leaders: t.leaders.map((l) => l.email),
        ...(!t.id && t.copyFrom ? { copyFrom: t.copyFrom } : {}),
      })),
      ...(managesStaff && { staff: staff.map(({ email, level }) => ({ email, level })) }),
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
  const counted = countedDates(tracks);
  const datesError = counted && "error" in counted ? counted.error : null;
  const zonesReady =
    !earlyArrival ||
    (earlyZones !== "" && Number.isInteger(Number(earlyZones)) && Number(earlyZones) >= 0 && Number(earlyZones) <= MAX_EARLY_ARRIVAL_ZONES);

  /** What is missing or wrong, by field id, and on which tab. */
  const missing = new Set<string>();
  if (!name.trim()) missing.add("ev-name");
  if (!location) missing.add("ev-location");
  if (!zonesReady) missing.add("ev-zones");
  const infoBad = missing.size > 0;
  if (tracks.length === 0) missing.add("tr-none");
  for (const t of tracks) {
    if (!t.name.trim()) missing.add(`tr-name-${t.key}`);
    if (!t.startDate || datesError) missing.add(`tr-start-${t.key}`);
    if (!t.endDate || datesError) missing.add(`tr-end-${t.key}`);
  }
  const tracksBad = missing.size > 0 && [...missing].some((id) => id.startsWith("tr-"));
  /** Save was clicked with something required missing: those fields and their tabs show red, and shake once. */
  const check = useRequiredCheck(missing);
  const { flag, shake } = check;

  return (
    <DialogContent className="sm:max-w-4xl">
      <DialogHeader>
        <DialogTitle>{eventId ? name || "Event" : "New event"}</DialogTitle>
      </DialogHeader>

      {!loaded ? (
        <DialogBody className="flex justify-center py-10">
          {error ? <p className="text-sm text-destructive">{error}</p> : <Loader2 className="size-5 animate-spin text-muted-foreground" />}
        </DialogBody>
      ) : (
        <motion.form
          noValidate
          variants={staggerParent(0.04, 0.08)}
          initial="hidden"
          animate="show"
          onSubmit={check.submit(save)}
          className="contents"
        >
          <DialogBody className="grid gap-6">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div role="tablist" aria-label="Event sections" className="inline-flex w-fit rounded-lg border bg-card p-0.5 shadow-xs">
                {(
                  [
                    ["info", "Event info"],
                    ["tracks", "Tracks"],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={tab === k}
                    onClick={() => setTab(k)}
                    className={cn(
                      "rounded-md px-3 py-1.5 text-sm transition-colors",
                      tab === k ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                      check.tab(k === "info" ? infoBad : tracksBad),
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={status === "active"}
                aria-label="Event active"
                title={status === "active" ? "Active: syncs and reminders run" : "Inactive: nothing runs for this event"}
                onClick={() => setStatus(status === "active" ? "complete" : "active")}
                className={cn(
                  "inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm font-medium transition-colors",
                  status === "active"
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : "border-border bg-muted text-muted-foreground",
                )}
              >
                <span className={cn("size-2 rounded-full", status === "active" ? "bg-emerald-500" : "bg-muted-foreground/50")} />
                {EVENT_STATUS_LABELS[status]}
              </button>
            </div>

            {tab === "info" && (
              <>
                <motion.div variants={riseChild} className="grid gap-3 sm:grid-cols-[1fr_12rem]">
                  <FloatingField
                    id="ev-name"
                    label="Event name"
                    value={name}
                    maxLength={EVENT_LIMITS.name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    autoFocus
                    {...flag("ev-name")}
                    wrapperClassName={shake("ev-name")}
                  />
                  <FloatingSelect
                    id="ev-location"
                    label="Time zone"
                    value={location}
                    required
                    onChange={(e) => setLocation(e.target.value)}
                    {...flag("ev-location")}
                    wrapperClassName={shake("ev-location")}
                  >
                    <option value="" disabled hidden>
                      Pick a time zone
                    </option>
                    {timeZoneChoices(undefined, location).map((z) => (
                      <option key={z.value} value={z.value}>
                        {z.label}
                      </option>
                    ))}
                  </FloatingSelect>
                </motion.div>

                <motion.div variants={riseChild} className="grid gap-3">
                  <FloatingSelect
                    id="ev-facility"
                    label="Facility"
                    value={facilityId ?? ""}
                    onChange={(e) => setFacilityId(e.target.value || null)}
                  >
                    <option value="">None</option>
                    {facilities.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </FloatingSelect>
                </motion.div>

                <motion.div variants={riseChild} className="flex flex-wrap items-center gap-x-2 gap-y-2 text-sm">
                  <label className="flex cursor-pointer items-center gap-3 font-medium">
                    <input
                      type="checkbox"
                      checked={earlyArrival}
                      onChange={(e) => setEarlyArrival(e.target.checked)}
                      className="size-3.5 accent-brand"
                    />
                    Allow attendees more than
                  </label>
                  <input
                    type="number"
                    aria-label="Time zones away"
                    value={earlyZones}
                    min={0}
                    max={MAX_EARLY_ARRIVAL_ZONES}
                    disabled={!earlyArrival}
                    onChange={(e) => setEarlyZones(e.target.value)}
                    {...flag("ev-zones")}
                    className={cn(
                      "h-8 w-16 rounded-md border bg-card px-2 text-sm tabular-nums disabled:opacity-50 aria-invalid:border-destructive aria-invalid:text-destructive",
                      shake("ev-zones"),
                    )}
                  />
                  <span className={cn("font-medium", !earlyArrival && "text-muted-foreground")}>
                    time zones away to arrive up to {INTERNATIONAL_EARLY_DAYS} days early.
                  </span>
                </motion.div>
              </>
            )}

            {tab === "tracks" && (
              <motion.div variants={riseChild} className="grid gap-2">
                <div className={CARD}>
                  <Section title="Tracks" />
                  <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onTrackDragEnd}>
                    <SortableContext items={tracks.map((t) => t.key)} strategy={verticalListSortingStrategy}>
                      {tracks.map((t, i) => (
                        <SortableTrack key={t.key} id={t.key} label={t.name || String(i + 1)} movable={tracks.length > 1}>
                          <div className="grid items-center gap-2 sm:grid-cols-[1fr_10rem_10rem_auto]">
                            <FloatingField
                              id={`tr-name-${t.key}`}
                              label="Track name"
                              value={t.name}
                              maxLength={EVENT_LIMITS.name}
                              required
                              onChange={(e) => change(t.key, { name: e.target.value })}
                              {...flag(`tr-name-${t.key}`)}
                              wrapperClassName={shake(`tr-name-${t.key}`)}
                            />
                            <FloatingField
                              id={`tr-start-${t.key}`}
                              label="Start date"
                              type="date"
                              value={t.startDate}
                              required
                              onChange={(e) => change(t.key, movedTo(t, e.target.value))}
                              {...flag(`tr-start-${t.key}`)}
                              wrapperClassName={shake(`tr-start-${t.key}`)}
                              className="datetime-field tabular-nums"
                            />
                            <FloatingField
                              id={`tr-end-${t.key}`}
                              label="End date"
                              type="date"
                              value={t.endDate}
                              min={t.startDate || undefined}
                              required
                              onChange={(e) => change(t.key, { endDate: e.target.value })}
                              {...flag(`tr-end-${t.key}`)}
                              wrapperClassName={shake(`tr-end-${t.key}`)}
                              className="datetime-field tabular-nums"
                            />
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label={`Remove track ${t.name || i + 1}`}
                              className="justify-self-end text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                              onClick={() => setTracks((list) => list.filter((x) => x.key !== t.key))}
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          </div>
                          <div className="grid gap-1.5">
                            <RosterSpacesRows
                              idPrefix={`tr-spaces-${t.key}`}
                              ruleGroups={ruleGroups}
                              value={t.spaces}
                              onChange={(spaces) => change(t.key, { spaces })}
                              teams={t.teams}
                              onTeamsChange={(teams) => change(t.key, { teams })}
                              leaders={t.leaders}
                              onLeadersChange={(leaders) => change(t.key, { leaders })}
                            >
                              <label className="flex w-fit cursor-pointer items-center gap-2 text-sm">
                                <input
                                  type="checkbox"
                                  checked={t.hotel}
                                  onChange={(e) => change(t.key, { hotel: e.target.checked })}
                                  className="size-3.5 accent-brand"
                                />
                                Harness booked hotel
                              </label>
                            </RosterSpacesRows>
                          </div>
                          {((t.copyLabel && !t.id) || (t.id && t.sessions > 0)) && (
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                              {t.copyLabel && !t.id && (
                                <span className="inline-flex items-center gap-1">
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
                                <span>
                                  {t.sessions} {t.sessions === 1 ? "session" : "sessions"}
                                </span>
                              )}
                            </div>
                          )}
                        </SortableTrack>
                      ))}
                    </SortableContext>
                  </DndContext>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className={cn("w-fit", shake("tr-none"))}
                    {...flag("tr-none")}
                    disabled={tracks.length >= EVENT_LIMITS.tracks}
                    onClick={() => setTracks((list) => [...list, newTrack(list)])}
                  >
                    <Plus />
                    Add track
                  </Button>
                  {sources.length > 0 && (
                    <Select
                      aria-label="Copy tracks from another event"
                      placeholder="Copy tracks from…"
                      value=""
                      onChange={(e) => {
                        const source = sources.find((s) => s.eventId === e.target.value);
                        if (source) copyTracksOf(source);
                      }}
                      className="h-9 w-auto rounded-md bg-transparent px-3 text-sm"
                    >
                      {sources.map((s) => (
                        <option key={s.eventId} value={s.eventId}>
                          {s.eventName} ({s.tracks.length})
                        </option>
                      ))}
                    </Select>
                  )}
                </div>
                {datesError && (
                  <p role="alert" className="text-sm text-destructive">
                    {datesError}
                  </p>
                )}
              </motion.div>
            )}

            {tab === "info" && (
              <motion.div variants={riseChild} className="grid gap-2">
                {managesStaff && (
                  <div>
                    <EmployeePicker
                      id="ev-staff"
                      label="(Optional) Add someone"
                      required={false}
                      placeholder="Name, or any email address"
                      busy={false}
                      allowAnyEmail
                      onAdd={async (email, fullName) => {
                        const address = email.trim().toLowerCase();
                        if (staff.some((a) => a.email === address)) return true;
                        setStaff((list) => [...list, { email: address, name: fullName ?? null, level: "view" }]);
                        return true;
                      }}
                    />
                  </div>
                )}
                {staff.length === 0 && !managesStaff && <p className="text-xs text-muted-foreground">Nobody yet.</p>}
                {staff.length > 0 && (
                  // One person needs no box of their own; a list of them does.
                  <ul className={cn("max-h-56 overflow-y-auto", staff.length > 1 && "divide-y rounded-2xl border")}>
                    {staff.map((a) => {
                      const fixed = !managesStaff || (a.level === "admin" && !grantsAdmin);
                      return (
                        <li key={a.email} className={cn("flex items-center gap-3 text-sm", staff.length > 1 ? "px-5 py-2" : "py-1")}>
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-medium">{a.name || a.email}</div>
                            {a.name && <div className="truncate text-xs text-muted-foreground">{a.email}</div>}
                          </div>
                          <Select
                            aria-label={`${a.name || a.email}'s level`}
                            value={a.level}
                            disabled={fixed}
                            onChange={(e) =>
                              setStaff((list) =>
                                list.map((x) => (x.email === a.email ? { ...x, level: e.target.value as EventAccessLevel } : x)),
                              )
                            }
                            className="h-8 w-24 rounded-md border bg-field px-2 text-sm disabled:opacity-60"
                          >
                            {(fixed ? EVENT_ACCESS_LEVELS : levels).map((l) => (
                              <option key={l} value={l}>
                                {ACCESS_LEVEL_LABELS[l]}
                              </option>
                            ))}
                          </Select>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`Remove ${a.name || a.email}`}
                            disabled={fixed}
                            className="size-7 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                            onClick={() => setStaff((list) => list.filter((x) => x.email !== a.email))}
                          >
                            <X className="size-3.5" />
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </motion.div>
            )}
          </DialogBody>

          {error && (
            <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} role="alert" className="px-6 text-sm text-destructive">
              {error}
            </motion.p>
          )}

          <DialogFooter>
            {eventId && onCopySchedule && (
              <Button type="button" variant="outline" className="sm:mr-auto" disabled={pending} onClick={onCopySchedule}>
                <Copy />
                Copy a schedule
              </Button>
            )}
            <Button type="button" variant="ghost" disabled={pending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="brand" disabled={pending}>
              {pending && <Loader2 className="animate-spin" />}
              {eventId ? "Save" : "Create event"}
            </Button>
          </DialogFooter>
        </motion.form>
      )}
    </DialogContent>
  );
}

function Section({ title, className }: { title: string; className?: string }) {
  return (
    <p className={cn("bg-muted/40 px-5 py-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground", className)}>{title}</p>
  );
}

/** One track's card with a handle to drag it by; the handle is hidden while it is the only track. */
function SortableTrack({ id, label, movable, children }: { id: string; label: string; movable: boolean; children: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn("flex items-start gap-1 bg-card pr-5 pl-1.5", isDragging && "relative z-10 shadow-md")}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        aria-label={`Move track ${label}`}
        className={cn(
          "mt-5 cursor-grab rounded p-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 active:cursor-grabbing",
          !movable && "invisible",
        )}
        disabled={!movable}
        {...attributes}
        {...listeners}
      >
        <GripVertical className="size-4" />
      </button>
      <div className="grid min-w-0 flex-1 gap-2 py-3">{children}</div>
    </div>
  );
}
