"use client";

/**
 * Every schedule, a bootcamp's or an event's, as a manager rearranges it: one
 * board for both, fed by either. Two views: a day of every track, and one
 * track across every day; either can be condensed to
 * names only. A session is dragged to any time of any column — another track
 * of the day, or in one track's view another day — and what it lands on is
 * pushed later; moved up or down its own column, it swaps places with what it
 * lands on instead. Moves and length changes are saved a moment after the last
 * one, a track-day at a time; what clashes is worked out here as things move.
 */

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useRouter, useSearchParams } from "next/navigation";
import { motion } from "framer-motion";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import {
  AlertTriangle,
  CalendarDays,
  Check,
  Clock,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Loader2,
  Pencil,
  Printer,
  Rows3,
  UserRound,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { SCHEDULE_LIMITS, type ScheduleTrack } from "@/db/schema";
import type { EventSchedule } from "@/lib/events/schedule";
import type { ClassLists } from "@/lib/scheduler/attendees";
import { riseChild, staggerParent } from "@/lib/motion";
import type { ChecklistDayCount, ChecklistMark } from "@/lib/scheduler/checklist";
import { findIssues, tally } from "@/lib/scheduler/issues";
import type { CopySource, Schedule, SessionRow } from "@/lib/scheduler/schedule";
import type { SessionTypeRow } from "@/lib/scheduler/session-types";
import { attendeeCount, dayDate, findClashes, place, snapStart } from "@/lib/scheduler/timeline";
import { type ScheduleViewMode, writeScheduleCondensedCookie, writeScheduleViewCookie } from "@/lib/scheduler/schedule-prefs";
import { cn } from "@/lib/utils";
import { PillSwitch } from "@/components/pill-switch";
import { BootcampDialog } from "../bootcamp-dialog";
import { BESIDE_PREFIX, Board, COLUMN_ATTR, SCALE, SessionFace, besideAt, useClock, type BoardColumn, type Density } from "./board";
import { useChecklistButtons } from "./checklist";
import { useSurveyButtons, type SurveyButtonsKind } from "./surveys";
import { dayOf, everyDay, keyOf, locate, moveTo, resize, type Days } from "./days";
import { CopyDialog } from "./copy-dialog";
import { HoursDialog } from "./hours-dialog";
import { bootcampHost, dateOf, describeOn, eventHost, scheduleDay, trackLabel, trackOf, type ScheduleHost } from "./host";
import { SessionDialog, type SessionTarget } from "./session-dialog";

type View = ScheduleViewMode;

const VIEWS: { id: View; label: string; icon: typeof Rows3 }[] = [
  { id: "day", label: "By Day", icon: Rows3 },
  { id: "week", label: "By Track", icon: CalendarDays },
];

const SAVE_DELAY = 700;

const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const dateLabel = (iso: string) => WEEKDAY.format(new Date(`${iso}T00:00:00Z`));

type SaveState = { state: "idle" | "waiting" | "saving" } | { state: "error"; message: string };

/**
 * What a schedule adds to the board besides its sessions, each there when the
 * schedule has it: every schedule has its checklists and daily surveys, and
 * can be filled from an earlier one of its kind, from its Edit dialog; a
 * bootcamp has its own Edit button (an event is edited from its header, which
 * opens the copy here with ?copy=1). Superlatives are a tab of their own.
 */
export type ScheduleFeatures = {
  surveys: SurveyButtonsKind;
  /** How much of each half of each track-day's checklist is done, and the items still to do marked at their time. */
  checklist?: { counts: ChecklistDayCount[]; marks: ChecklistMark[] };
  /** Earlier schedules this one can be filled from. */
  copy?: { sources: CopySource[] };
  /** The bootcamp's own Edit dialog, and whether they may change its Additional Staff there too. */
  editBootcamp?: { facilities: { id: string; name: string }[]; canManageStaff: boolean };
};

/** A schedule as the board loads it: a bootcamp's, or an event's. */
export type LoadedSchedule = Schedule | EventSchedule;

/** What the board shares with the extras a kind of schedule adds to it. */
export type ExtrasContext = {
  schedule: LoadedSchedule;
  /** What the board knows of the schedule's kind: its API, tracks and days. */
  host: ScheduleHost;
  days: Days;
  canManage: boolean;
  viewerEmail: string;
  sessionCount: number;
  setNotice: (notice: string | null) => void;
  flush: () => Promise<boolean>;
  reload: () => Promise<void>;
};

/** What a kind of schedule adds to the board: buttons on its columns and toolbar, and dialogs of its own. */
export type Extras = {
  headerAction?: (column: BoardColumn) => ReactNode;
  corner?: ReactNode;
  marks?: (column: BoardColumn, top: (minute: number) => number) => ReactNode;
  footerAction?: (column: BoardColumn) => ReactNode;
  /** Among the view controls, after Me. */
  toolbar?: ReactNode;
  /** Above the board, under any notice. */
  banner?: ReactNode;
  /** Under the board. */
  below?: ReactNode;
  /** Dialogs, at the end. */
  dialogs?: ReactNode;
};

/** No classes: an event's sessions are taught to its roster, and have no breakouts to check against a class. */
const NO_CLASSES: ClassLists = { bootcamp: { sales: [], engineer: [] }, intermediate: { sales: [], engineer: [] } };

/**
 * A schedule's surveys, superlatives, and whichever of checklists, copying and
 * editing it has. Called by the board on every render, so its hooks keep their
 * order: each feature's hook runs whether or not the feature is there.
 */
function useScheduleExtras(ctx: ExtrasContext, features: ScheduleFeatures): Extras {
  const { schedule, canManage, flush, reload, setNotice, sessionCount } = ctx;
  const bootcamp = "bootcamp" in schedule ? schedule.bootcamp : null;
  const searchParams = useSearchParams();
  const router = useRouter();
  const [filling, setFilling] = useState(false);
  // An event's Edit dialog, in its header, sends ?copy=1 here to open the copy, and the address is put back.
  const wantsCopy = searchParams.get("copy") === "1";
  const [sawCopy, setSawCopy] = useState(false);
  if (wantsCopy !== sawCopy) {
    setSawCopy(wantsCopy);
    if (wantsCopy && canManage) setFilling(true);
  }
  useEffect(() => {
    if (!wantsCopy) return;
    const next = new URLSearchParams(searchParams.toString());
    next.delete("copy");
    router.replace(next.size ? `?${next}` : window.location.pathname, { scroll: false });
  }, [wantsCopy, searchParams, router]);
  const [editingBootcamp, setEditingBootcamp] = useState(false);
  const checklistButtons = useChecklistButtons({
    host: ctx.host,
    counts: features.checklist?.counts ?? [],
    marks: features.checklist?.marks ?? [],
    canManage,
    viewerEmail: ctx.viewerEmail,
    instructors: schedule.instructors,
  });
  const surveyButtons = useSurveyButtons({
    of: features.surveys,
    sessions: everyDay(ctx.days).flat(),
    canManage,
    onNotice: setNotice,
  });
  const checklist = Boolean(features.checklist);
  const sources = features.copy?.sources ?? [];
  const copying = canManage && Boolean(features.copy);
  const noun = bootcamp ? "bootcamp" : "event";
  return {
    headerAction: checklist ? checklistButtons.dayButton : undefined,
    corner: checklist ? checklistButtons.prepDayButton : undefined,
    marks: checklist ? checklistButtons.marks : undefined,
    footerAction: surveyButtons.dayButton,
    toolbar: canManage && bootcamp && features.editBootcamp && (
      <Button variant="outline" size="sm" className="rounded-full" onClick={() => void flush().then(() => setEditingBootcamp(true))}>
        <Pencil />
        Edit
      </Button>
    ),
    banner: copying && sources.length > 0 && sessionCount === 0 && (
      <motion.div
        variants={riseChild}
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed px-5 py-4"
      >
        <p className="text-sm text-muted-foreground">
          {`${sources.length} earlier ${noun}${sources.length === 1 ? " has a schedule" : "s have schedules"} to start from.`}
        </p>
        <Button variant="brand" onClick={() => setFilling(true)}>
          <Copy />
          Copy a schedule
        </Button>
      </motion.div>
    ),
    below: surveyButtons.preview,
    dialogs: (
      <>
        {checklist && checklistButtons.board}
        {copying && (
          <CopyDialog
            open={filling}
            onClose={() => setFilling(false)}
            api={ctx.host.api}
            noun={noun}
            sessionCount={sessionCount}
            sources={sources}
            flush={flush}
            onDone={reload}
          />
        )}
        {canManage && bootcamp && features.editBootcamp && (
          <BootcampDialog
            open={editingBootcamp}
            onOpenChange={setEditingBootcamp}
            editing={bootcamp}
            facilities={features.editBootcamp.facilities}
            sources={sources}
            canManageStaff={features.editBootcamp.canManageStaff}
            onSaved={() => void reload()}
            onCopySchedule={
              copying
                ? () => {
                    setEditingBootcamp(false);
                    setFilling(true);
                  }
                : undefined
            }
          />
        )}
      </>
    ),
  };
}

/**
 * The schedule drawn as a board, for a bootcamp or an event: its views,
 * dragging and resizing, saving, what clashes, the session dialog and the
 * hours, with whatever the schedule adds to it (`ScheduleFeatures`).
 */
export function ScheduleView({
  initial,
  types,
  canManage,
  viewerId,
  viewerEmail,
  initialView,
  initialCondensed,
  features,
}: {
  initial: LoadedSchedule;
  types: SessionTypeRow[];
  canManage: boolean;
  viewerId: string;
  viewerEmail: string;
  initialView: View;
  initialCondensed: boolean;
  features: ScheduleFeatures;
}) {
  const router = useRouter();
  const [schedule, setSchedule] = useState<LoadedSchedule>(initial);
  const host = useMemo(() => ("bootcamp" in schedule ? bootcampHost(schedule.bootcamp) : eventHost(schedule.event)), [schedule]);
  const classes = "classes" in schedule ? schedule.classes : NO_CLASSES;
  const assessments = "assessments" in schedule ? schedule.assessments : [];
  const [days, setDays] = useState<Days>(initial.days as Days);
  const [view, setView] = useState<View>(initialView);
  const [condensed, setCondensed] = useState(initialCondensed);
  // ?session={id}, as eVals settings links a breakout, opens on that session.
  const searchParams = useSearchParams();
  const [linked] = useState(() => {
    const at = locate(initial.days as Days, searchParams.get("session") ?? "");
    return at ? dayOf(initial.days as Days, at.key)[at.index] : undefined;
  });
  const [picked, setDay] = useState<number | null>(linked ? scheduleDay(host, linked.track, linked.day) : null);
  const [track, setTrack] = useState<ScheduleTrack>(linked?.track ?? host.tracks[0]?.key ?? "btc");
  const [target, setTarget] = useState<SessionTarget | null>(linked ? { mode: "edit", session: linked } : null);
  const [showHours, setShowHours] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>({ state: "idle" });
  const [activeId, setActiveId] = useState<string | null>(null);
  const [resizingId, setResizingId] = useState<string | null>(null);
  const [showIssues, setShowIssues] = useState(false);
  const [mine, setMine] = useState(false);

  const tracks = host.tracks.map((t) => t.key);
  const dayCount = host.dayCount;

  // While the schedule is running, open on today's day until one is picked.
  const clock = useClock();
  let todayDay: number | null = null;
  for (let d = 1; clock && !linked && d <= dayCount; d++) if (dayDate(host.startDate, d) === clock.date) todayDay = d;
  const day = picked ?? todayDay ?? 1;

  // ── Saving ──────────────────────────────────────────────────────────────
  const daysRef = useRef(days);
  useEffect(() => {
    daysRef.current = days;
  }, [days]);
  const dirty = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inflight = useRef<Promise<void> | null>(null);

  const reload = useCallback(async () => {
    const res = await fetch(`${host.api}/schedule`, { cache: "no-store" }).catch(() => null);
    if (!res?.ok) return setNotice("Could not reload the schedule — refresh the page.");
    const next = (await res.json()) as LoadedSchedule;
    setSchedule(next);
    setDays(next.days as Days);
    router.refresh();
  }, [host.api, router]);

  /** Saves every track-day changed so far, after any save already under way. True when nothing is left unsaved. */
  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    while (inflight.current) await inflight.current;
    if (dirty.current.size === 0) return true;

    const keys = [...dirty.current];
    dirty.current.clear();
    const body = {
      days: keys.map((key) => {
        const [t, d] = key.split(":");
        return {
          track: t,
          day: Number(d),
          sessions: dayOf(daysRef.current, key).map((s) => ({ id: s.id, start: s.start, minutes: s.minutes, lane: s.lane })),
        };
      }),
    };
    setSave({ state: "saving" });
    let ok = false;
    const run = (async () => {
      try {
        const res = await fetch(`${host.api}/schedule/layout`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const out = await res.json().catch(() => null);
        if (res.ok) {
          ok = true;
          setSave(dirty.current.size > 0 ? { state: "waiting" } : { state: "idle" });
        } else if (out?.error === "stale") {
          setSave({ state: "idle" });
          setNotice("Someone else changed this schedule at the same time. It now shows the saved version — make your change again.");
          await reload();
        } else {
          keys.forEach((k) => dirty.current.add(k));
          setSave({
            state: "error",
            message: out?.error === "forbidden" ? "Your role changed — reload the page." : `Could not save (${res.status}).`,
          });
        }
      } catch {
        keys.forEach((k) => dirty.current.add(k));
        setSave({ state: "error", message: "Could not reach the server." });
      }
    })();
    inflight.current = run;
    await run;
    inflight.current = null;
    return ok && dirty.current.size === 0;
  }, [host.api, reload]);

  const touch = useCallback(
    (keys: string[]) => {
      keys.forEach((k) => dirty.current.add(k));
      setSave({ state: "waiting" });
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), SAVE_DELAY);
    },
    [flush],
  );

  useEffect(() => {
    if (save.state === "idle") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [save.state]);

  // ── What clashes ────────────────────────────────────────────────────────
  // Each session at the schedule's day, so tracks starting on different days are compared by when they really run.
  const placed = useMemo(
    () => place(everyDay(days).map((d) => d.map((s) => ({ ...s, day: scheduleDay(host, s.track, s.day) })))),
    [days, host],
  );
  // Other bootcamps' and events' sessions this schedule's people or rooms are in: checked against, never drawn.
  const outside = useMemo(() => place([schedule.outside]), [schedule.outside]);
  const everything = useMemo(() => [...placed, ...outside] as typeof placed, [placed, outside]);
  const clashes = useMemo(() => findClashes(everything), [everything]);
  const roomNames = useMemo(() => new Map(schedule.rooms.map((r) => [r.id, r.name])), [schedule.rooms]);
  const sessionCount = placed.length;
  const { issues, flagged } = useMemo(
    () =>
      findIssues(
        placed,
        clashes,
        roomNames,
        "taught" in schedule ? (s) => schedule.taught[s.track] ?? [] : classes,
        schedule.rooms.length > 0,
        schedule.instructors,
      ),
    [placed, clashes, roomNames, classes, schedule],
  );
  const extras = useScheduleExtras({ schedule, host, days, canManage, viewerEmail, sessionCount, setNotice, flush, reload }, features);

  // With Me on, every session the viewer neither leads nor instructs in is dimmed.
  const notMine = useMemo(() => {
    if (!mine) return undefined;
    const me = viewerEmail.toLowerCase();
    return new Set(placed.filter((s) => !s.staff.some((p) => p.email.toLowerCase() === me)).map((s) => s.id));
  }, [mine, placed, viewerEmail]);

  // ── The columns on show ─────────────────────────────────────────────────
  const shownTrack = tracks.includes(track) ? track : tracks[0]!;
  const shown = trackOf(host, shownTrack);
  // A bootcamp's tracks are taught to its classes; an event's to everyone on the roster attending the track.
  const attendeesOf = (t: ScheduleTrack) => {
    if ("attendees" in schedule) {
      const n = schedule.attendees[t] ?? 0;
      return { count: String(n), noun: n === 1 ? "attendee" : "attendees" };
    }
    return attendeeCount(classes, t);
  };
  const columns: BoardColumn[] =
    view === "week"
      ? Array.from({ length: shown?.days ?? 0 }, (_, i) => ({
          key: keyOf(shownTrack, i + 1),
          track: shownTrack,
          day: i + 1,
          date: dateOf(host, shownTrack, i + 1),
          title: `Day ${i + 1}`,
          subtitle: dateLabel(dateOf(host, shownTrack, i + 1)),
          attendees: attendeesOf(shownTrack),
          sessions: days[shownTrack]?.[i] ?? [],
        }))
      : host.tracks
          .filter((t) => day >= t.firstDay && day < t.firstDay + t.days)
          .map((t) => {
            const trackDay = day - t.firstDay + 1;
            return {
              key: keyOf(t.key, trackDay),
              track: t.key,
              day: trackDay,
              date: dayDate(host.startDate, day),
              title: `Day ${day}`,
              subtitle: t.label,
              attendees: attendeesOf(t.key),
              sessions: days[t.key]?.[trackDay - 1] ?? [],
            };
          });
  const boardDensity: Density = condensed ? "condensed" : "detailed";

  // ── Dragging ────────────────────────────────────────────────────────────
  const scale = SCALE[boardDensity];
  // An arrow key moves a dragged card a quarter hour, or a column across.
  const keyboardCoordinates: KeyboardCoordinateGetter = (event, { currentCoordinates: at }) => {
    const across = document.querySelector(`[${COLUMN_ATTR}]`)?.getBoundingClientRect().width ?? 192;
    const by = SCHEDULE_LIMITS.slot * scale;
    if (event.code === "ArrowDown") return { ...at, y: at.y + by };
    if (event.code === "ArrowUp") return { ...at, y: at.y - by };
    if (event.code === "ArrowRight") return { ...at, x: at.x + across };
    if (event.code === "ArrowLeft") return { ...at, x: at.x - across };
    return undefined;
  };
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: keyboardCoordinates,
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
    }),
  );
  /** Where the dragged session started, and the schedule before it moved: each preview is worked out from this. */
  const origin = useRef<{ key: string; days: Days } | null>(null);
  const dropping = useRef<string | null>(null);
  const droppedAt = useRef(0);

  /**
   * The column under the dragged card and the time its top edge is at, on the
   * quarter hour; or, over the + at a card's right edge, that card's time in
   * the lane beside it.
   */
  const dropPoint = (
    { active, over, collisions }: DragMoveEvent | DragEndEvent,
    from: Days,
  ): { key: string; start: number; lane: number; held?: boolean } | null => {
    const rect = active.rect.current.translated;
    // Read from the collisions rather than `over`: a + found where its card started may not be on the board yet.
    const beside = collisions?.find((c) => String(c.id).startsWith(BESIDE_PREFIX));
    if (beside) {
      const id = String(beside.id).slice(BESIDE_PREFIX.length);
      const at = locate(from, id);
      const next = at && dayOf(from, at.key)[at.index];
      return next && next.id !== active.id && next.lane + 1 < SCHEDULE_LIMITS.lanes
        ? { key: at.key, start: next.start, lane: next.lane + 1, held: Boolean(beside.data?.[AS_STARTED]) }
        : null;
    }
    if (!over || !rect || !String(over.id).startsWith("col:")) return null;
    const key = String(over.id).slice(4);
    const column = document.querySelector(`[${COLUMN_ATTR}="${key}"]`);
    const session = dayOf(from, locate(from, String(active.id))?.key ?? "");
    const minutes = session.find((s) => s.id === active.id)?.minutes ?? SCHEDULE_LIMITS.slot;
    if (!column) return null;
    return { key, start: snapStart(SCHEDULE_LIMITS.dayStart + (rect.top - column.getBoundingClientRect().top) / scale, minutes), lane: 0 };
  };

  const onDragStart = ({ active }: DragStartEvent) => {
    const at = locate(days, String(active.id));
    if (!at) return;
    origin.current = { key: at.key, days };
    dropping.current = null;
    setActiveId(String(active.id));
  };

  const onDragMove = (event: DragMoveEvent) => {
    const from = origin.current;
    const point = from && dropPoint(event, from.days);
    if (!from || !point) return;
    const at = `${point.key}@${point.start}/${point.lane}${point.held ? "*" : ""}`;
    if (at === dropping.current) return;
    dropping.current = at;
    // Over a +, the card goes beside on letting go. Over one where its card started, the
    // day goes back as it was, so that card comes back under the pointer and stays there;
    // over one the preview moved, the preview holds still, so the + stays under the pointer.
    if (point.lane > 0) {
      if (point.held) setDays(from.days);
      return;
    }
    setDays(moveTo(from.days, String(event.active.id), point.key, point.start));
  };

  const onDragEnd = (event: DragEndEvent) => {
    setActiveId(null);
    droppedAt.current = Date.now();
    const from = origin.current;
    origin.current = null;
    if (!from) return;
    const point = from && dropPoint(event, from.days);
    // Let go outside every column: it goes back where it was.
    if (!point) return setDays(from.days);
    const next = moveTo(from.days, String(event.active.id), point.key, point.start, point.lane);
    setDays(next);
    const end = locate(next, String(event.active.id));
    if (!end) return;
    // Anything else in the day may have changed lane with it.
    const laidOut = (d: Days, key: string) =>
      dayOf(d, key)
        .map((s) => `${s.id}@${s.start}/${s.lane}`)
        .join();
    if ([from.key, end.key].some((k) => laidOut(next, k) !== laidOut(from.days, k))) touch([from.key, end.key]);
  };

  const onDragCancel = () => {
    if (origin.current) setDays(origin.current.days);
    origin.current = null;
    setActiveId(null);
  };

  /**
   * The + under the pointer as the day stood when the drag began, so it can be
   * reached however the preview has pushed its card since; else what is under
   * the pointer now.
   */
  const collide: CollisionDetection = (args) => {
    const from = origin.current;
    const p = args.pointerCoordinates;
    if (from && p) {
      for (const column of document.querySelectorAll(`[${COLUMN_ATTR}]`)) {
        const key = column.getAttribute(COLUMN_ATTR)!;
        const id = besideAt(column, dayOf(from.days, key), scale, p.x, p.y, String(args.active.id));
        if (id) return [{ id: `${BESIDE_PREFIX}${id}`, data: { [AS_STARTED]: true } }];
      }
    }
    return underPointer(args);
  };

  const active = activeId ? placed.find((s) => s.id === activeId) : undefined;
  // The dragged card's copy is pinned to the window, so it is drawn on the body: inside the
  // page, the wide view's centring would make it the box the copy is placed in, off to one side.
  const overlayHost = useSyncExternalStore(noSubscription, bodyOf, noBody);

  // ── Resizing ────────────────────────────────────────────────────────────
  /** The schedule as the resize began: each step is worked out from it, so what was pushed comes back as it shrinks. */
  const resizeFrom = useRef<{ minutes: number; days: Days } | null>(null);
  const onResize = (id: string, minutes: number) => {
    if (resizingId !== id || !resizeFrom.current) {
      const at = locate(days, id);
      if (!at) return;
      resizeFrom.current = { minutes: dayOf(days, at.key)[at.index]!.minutes, days };
      setResizingId(id);
    }
    setDays(resize(resizeFrom.current.days, id, minutes));
  };
  const onResizeEnd = (id: string) => {
    setResizingId(null);
    droppedAt.current = Date.now();
    const from = resizeFrom.current;
    resizeFrom.current = null;
    const at = locate(days, id);
    if (!at || !from || from.minutes === dayOf(days, at.key)[at.index]!.minutes) return;
    touch([at.key]);
  };

  const open = (session: SessionRow) => {
    // The click that ends a drag or a resize is not a request to open the card.
    if (Date.now() - droppedAt.current < 250) return;
    setTarget({ mode: "edit", session });
  };

  const afterChange = async () => {
    await reload();
  };

  /** Opens the print page in a tab of its own, once what is waiting to save has saved, so it prints the board as it is. */
  const printView = async (query: string) => {
    // Opened now, while the click still counts, so a popup blocker lets it through.
    const tab = window.open("", "_blank");
    await flush();
    const url = `${host.kind === "bootcamp" ? `/scheduler/${host.id}` : `/events/${host.id}`}/print?${query}`;
    if (tab) tab.location.href = url;
    else window.open(url, "_blank");
  };

  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-4">
      <motion.div variants={riseChild} className="flex flex-wrap items-center justify-between gap-3 select-none">
        <div className="flex flex-wrap items-center gap-3">
          {/* The view and what it shows, a day or a track, as one control. */}
          <div className="inline-flex flex-wrap items-center rounded-lg border bg-card p-0.5 shadow-xs">
            <div role="tablist" aria-label="View" className="inline-flex">
              {VIEWS.map((v) => (
                <button
                  key={v.id}
                  role="tab"
                  aria-selected={view === v.id}
                  onClick={() => {
                    setView(v.id);
                    writeScheduleViewCookie(v.id);
                  }}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors",
                    view === v.id ? "bg-brand/10 font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <v.icon className="size-3.5" />
                  {v.label}
                </button>
              ))}
            </div>

            <span aria-hidden className="mx-1 hidden h-5 w-px bg-border sm:block" />

            {view === "week" ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="h-8 rounded-md font-medium" aria-label="Track">
                    {trackLabel(host, shownTrack)}
                    <ChevronDown className="size-3.5 text-muted-foreground" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuRadioGroup value={shownTrack} onValueChange={(t) => setTrack(t as ScheduleTrack)}>
                    {tracks.map((t) => (
                      <DropdownMenuRadioItem key={t} value={t}>
                        {trackLabel(host, t)}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <div className="inline-flex items-center">
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8 rounded-md"
                  aria-label="Previous day"
                  disabled={day <= 1}
                  onClick={() => setDay(day - 1)}
                >
                  <ChevronLeft className="size-4" />
                </Button>
                <div className="min-w-36 text-center text-sm">
                  <span className="font-medium">Day {day}</span>
                  <span className="text-muted-foreground"> · {dateLabel(dayDate(host.startDate, day))}</span>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8 rounded-md"
                  aria-label="Next day"
                  disabled={day >= dayCount}
                  onClick={() => setDay(day + 1)}
                >
                  <ChevronRight className="size-4" />
                </Button>
              </div>
            )}
          </div>

          <PillSwitch
            label="Mini"
            on={condensed}
            onChange={(next) => {
              setCondensed(next);
              writeScheduleCondensedCookie(next);
            }}
          />

          <PillSwitch label="Me" title="Dim every session you are not leading or instructing in" on={mine} onChange={setMine} />

          {extras.toolbar}
          <Button
            variant="outline"
            size="icon"
            className="size-8 rounded-full"
            aria-label="Hours assigned to each person"
            title="Hours assigned to each person"
            onClick={() => setShowHours(true)}
          >
            <span className="relative inline-flex">
              <UserRound />
              <Clock className="absolute -right-1.5 -bottom-1 size-2.5 rounded-full bg-background" strokeWidth={3} />
            </span>
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-8 rounded-full"
            aria-label={view === "week" ? `Print ${trackLabel(host, shownTrack)}, every day` : `Print Day ${day}, every track`}
            title={view === "week" ? `Print ${trackLabel(host, shownTrack)}, every day` : `Print Day ${day}, every track`}
            onClick={() => void printView(view === "week" ? `track=${shownTrack}` : `day=${day}`)}
          >
            <Printer />
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-sm">
          {issues.length > 0 && (
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    onClick={() => setShowIssues(!showIssues)}
                    aria-pressed={showIssues}
                    aria-label={`${showIssues ? "Hide" : "Show"} ${issues.length} issue${issues.length === 1 ? "" : "s"} on the calendar`}
                    className={`inline-flex items-center gap-1 rounded-full px-2 py-1 font-medium tabular-nums ${showIssues ? "bg-red-500/20 text-red-700 hover:bg-red-500/25 dark:text-red-400" : "bg-muted text-muted-foreground hover:bg-muted/70"}`}
                  >
                    <AlertTriangle className="size-4" />
                    {issues.length}
                  </button>
                </TooltipTrigger>
                <TooltipContent align="end" className="max-w-md">
                  <div className="mb-1.5 border-b pb-1.5 font-medium text-red-700 dark:text-red-400">{tally(issues)}</div>
                  <ul className="space-y-1">
                    {issues.slice(0, ISSUES_IN_TOOLTIP).map((i) => (
                      <li key={i.key}>
                        <span className="font-medium">{i.lead}</span> {i.spots.map((spot) => describeOn(host, spot)).join(" and ")}
                      </li>
                    ))}
                  </ul>
                  {issues.length > ISSUES_IN_TOOLTIP && (
                    <div className="mt-1.5 text-muted-foreground">{issues.length - ISSUES_IN_TOOLTIP} more</div>
                  )}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}
          {canManage && <SaveBadge save={save} onRetry={() => void flush()} />}
        </div>
      </motion.div>

      {notice && (
        <motion.div
          variants={riseChild}
          role="status"
          className="flex items-start justify-between gap-3 rounded-lg border border-amber-300/60 bg-amber-50 px-4 py-2.5 text-sm dark:border-amber-800/60 dark:bg-amber-950/30"
        >
          <span>{notice}</span>
          <button className="text-muted-foreground hover:text-foreground" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </motion.div>
      )}

      {extras.banner}

      <motion.div variants={riseChild}>
        {columns.length === 0 ? (
          <p className="rounded-xl border px-5 py-8 text-center text-sm text-muted-foreground">No track runs on day {day}.</p>
        ) : (
          <DndContext
            id={`schedule-${host.id}`}
            sensors={sensors}
            collisionDetection={collide}
            measuring={MEASURING}
            onDragStart={onDragStart}
            onDragMove={onDragMove}
            onDragEnd={onDragEnd}
            onDragCancel={onDragCancel}
          >
            <Board
              columns={columns}
              density={boardDensity}
              issues={showIssues ? flagged : NO_ISSUES}
              dimmed={notMine}
              roomNames={roomNames}
              canManage={canManage}
              resizingId={resizingId}
              onOpen={open}
              onAdd={(c, start, beside) => setTarget({ mode: "new", track: c.track, day: c.day, start, ...beside })}
              onResize={onResize}
              onResizeEnd={onResizeEnd}
              headerAction={extras.headerAction}
              corner={extras.corner}
              marks={extras.marks}
              footerAction={extras.footerAction}
            />
            {overlayHost &&
              createPortal(
                <DragOverlay dropAnimation={null}>
                  {active && (
                    <div className="px-1.5" style={{ height: active.minutes * SCALE[boardDensity] }}>
                      <SessionFace
                        session={active}
                        start={active.start}
                        scale={SCALE[boardDensity]}
                        density={boardDensity}
                        issues={showIssues ? flagged : NO_ISSUES}
                        roomNames={roomNames}
                        canManage={false}
                        resizingId={null}
                        onOpen={() => {}}
                        onResize={() => {}}
                        onResizeEnd={() => {}}
                        lifted
                      />
                    </div>
                  )}
                </DragOverlay>,
                overlayHost,
              )}
          </DndContext>
        )}
      </motion.div>

      {extras.below}

      <SessionDialog
        target={target}
        onClose={() => setTarget(null)}
        host={host}
        days={days}
        placed={everything}
        rooms={schedule.rooms}
        hasFacility={Boolean("bootcamp" in schedule ? schedule.bootcamp.facilityId : schedule.event.facilityId)}
        instructors={schedule.instructors}
        assessments={assessments}
        types={types}
        canManage={canManage}
        viewerId={viewerId}
        problems={showIssues && target?.mode === "edit" ? (flagged.get(target.session.id) ?? []) : []}
        flush={flush}
        onChanged={afterChange}
      />
      <HoursDialog open={showHours} onOpenChange={setShowHours} sessions={everyDay(days).flat()} />
      {extras.dialogs}
    </motion.div>
  );
}

/** Marks a + found where its card stood when the drag began, rather than where the preview has it. */
const AS_STARTED = "asStarted";

/** The + beside a card under the pointer, else the column under it; for a card moved by keyboard, the column it overlaps most. */
const underPointer: CollisionDetection = (args) => {
  const hits = pointerWithin(args);
  const beside = hits.filter((h) => String(h.id).startsWith(BESIDE_PREFIX));
  if (beside.length > 0) return beside;
  const columns = hits.filter((h) => !String(h.id).startsWith(BESIDE_PREFIX));
  return columns.length > 0
    ? columns
    : rectIntersection({ ...args, droppableContainers: args.droppableContainers.filter((c) => !String(c.id).startsWith(BESIDE_PREFIX)) });
};

const noSubscription = () => () => {};
const bodyOf = () => document.body;
const noBody = () => null;

/** Drop targets measured all through a drag, as the preview pushes cards and the + on each moves with it. */
const MEASURING = { droppable: { strategy: MeasuringStrategy.Always } };

const ISSUES_IN_TOOLTIP = 8;
const NO_ISSUES = new Map<string, string[]>();

function SaveBadge({ save, onRetry }: { save: SaveState; onRetry: () => void }) {
  if (save.state === "error") {
    return (
      <span className="inline-flex items-center gap-1.5 text-destructive">
        {save.message}
        <button className="font-medium underline underline-offset-2" onClick={onRetry}>
          Try again
        </button>
      </span>
    );
  }
  if (save.state === "idle") {
    return (
      <span className="inline-flex items-center gap-1 text-muted-foreground">
        <Check className="size-3.5" />
        Saved
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground">
      <Loader2 className="size-3.5 animate-spin" />
      Saving
    </span>
  );
}
