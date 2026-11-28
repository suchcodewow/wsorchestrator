"use client";

/**
 * An event's schedule, on the scheduler's board. Two views: every track on
 * one day of the event, and one track across its days. Whoever can change
 * the event drags a session to any time of any column, drags its bottom edge
 * to change its length, and clicks empty time to add one; moves are saved a
 * moment after the last, a track-day at a time.
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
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
import { CalendarDays, Check, ChevronLeft, ChevronRight, Loader2, Rows3 } from "lucide-react";
import { PillSwitch } from "@/components/pill-switch";
import { Button } from "@/components/ui/button";
import { SCHEDULE_LIMITS, type ScheduleTrack } from "@/db/schema";
import type { EventSchedule } from "@/lib/events/schedule";
import { riseChild, staggerParent } from "@/lib/motion";
import { snapStart } from "@/lib/scheduler/timeline";
import { cn } from "@/lib/utils";
import {
  BESIDE_PREFIX,
  Board,
  COLUMN_ATTR,
  SCALE,
  SessionFace,
  besideAt,
  useClock,
  type BoardColumn,
  type Density,
} from "../../../scheduler/[id]/board";
import { dayDate, dayLabel } from "../../format";
import { EventSessionDialog, type EventSessionTarget } from "./session-dialog";
import { dayOf, daysOf, everyDay, keyOf, locate, moveTo, parseKey, resize, type EventCard, type EventDays } from "./event-days";

type View = "day" | "track";

const VIEWS: { id: View; label: string; icon: typeof Rows3 }[] = [
  { id: "day", label: "All Tracks", icon: Rows3 },
  { id: "track", label: "One Track", icon: CalendarDays },
];

const SAVE_DELAY = 700;

const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

type SaveState = { state: "idle" | "waiting" | "saving" } | { state: "error"; message: string };

const NO_ISSUES = new Map<string, string[]>();

export function EventScheduleView({ eventId, initial, canEdit }: { eventId: string; initial: EventSchedule; canEdit: boolean }) {
  const [schedule, setSchedule] = useState(initial);
  const [days, setDays] = useState<EventDays>(() => daysOf(initial));
  const [view, setView] = useState<View>("day");
  const [condensed, setCondensed] = useState(false);
  const [picked, setDay] = useState<number | null>(null);
  const [trackId, setTrackId] = useState<string | null>(initial.tracks[0]?.id ?? null);
  const [target, setTarget] = useState<EventSessionTarget | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>({ state: "idle" });
  const [activeId, setActiveId] = useState<string | null>(null);
  const [resizingId, setResizingId] = useState<string | null>(null);

  const { tracks } = schedule;
  const lastDay = Math.max(1, ...tracks.map((t) => t.startDay + t.days - 1));
  const clock = useClock();
  let todayDay: number | null = null;
  for (let d = 1; clock && d <= lastDay; d++) if (dayDate(schedule.startDate, d) === clock.date) todayDay = d;
  const day = Math.min(picked ?? todayDay ?? 1, lastDay);

  const daysRef = useRef(days);
  useEffect(() => {
    daysRef.current = days;
  }, [days]);
  const dirty = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inflight = useRef<Promise<void> | null>(null);

  const reload = useCallback(async () => {
    const res = await fetch(`/api/events/${eventId}/schedule`, { cache: "no-store" }).catch(() => null);
    if (!res?.ok) return setNotice("Could not reload the schedule — refresh the page.");
    const next = (await res.json()) as EventSchedule;
    setSchedule(next);
    setDays(daysOf(next));
  }, [eventId]);

  const flush = useCallback(async (): Promise<boolean> => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    while (inflight.current) await inflight.current;
    if (dirty.current.size === 0) return true;

    const keys = [...dirty.current];
    dirty.current.clear();
    const body = {
      days: keys.map((key) => {
        const { trackId: t, day: d } = parseKey(key);
        return {
          trackId: t,
          day: d,
          sessions: dayOf(daysRef.current, key).map((s) => ({ id: s.id, start: s.start, minutes: s.minutes, lane: s.lane })),
        };
      }),
    };
    setSave({ state: "saving" });
    let ok = false;
    const run = (async () => {
      try {
        const res = await fetch(`/api/events/${eventId}/schedule/layout`, {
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
            message: out?.error === "forbidden" ? "Your access changed — reload the page." : `Could not save (${res.status}).`,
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
  }, [eventId, reload]);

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

  const roomNames = new Map(schedule.rooms.map((r) => [r.id, r.name]));
  const shownTrack = tracks.find((t) => t.id === trackId) ?? tracks[0];
  const columns: BoardColumn[] =
    view === "track"
      ? shownTrack
        ? Array.from({ length: shownTrack.days }, (_, i) => {
            const eventDay = shownTrack.startDay + i;
            return {
              key: keyOf(shownTrack.id, i + 1),
              track: shownTrack.id as ScheduleTrack,
              day: i + 1,
              date: dayDate(schedule.startDate, eventDay),
              title: `Day ${eventDay}`,
              subtitle: WEEKDAY.format(new Date(`${dayDate(schedule.startDate, eventDay)}T00:00:00Z`)),
              sessions: days[shownTrack.id]?.[i] ?? [],
            };
          })
        : []
      : tracks
          .filter((t) => t.startDay <= day && day < t.startDay + t.days)
          .map((t) => ({
            key: keyOf(t.id, day - t.startDay + 1),
            track: t.id as ScheduleTrack,
            day: day - t.startDay + 1,
            date: dayDate(schedule.startDate, day),
            title: `Day ${day}`,
            subtitle: t.name,
            sessions: days[t.id]?.[day - t.startDay] ?? [],
          }));
  const density: Density = condensed ? "condensed" : "detailed";
  const scale = SCALE[density];

  // ── Dragging, as on the scheduler's board ───────────────────────────────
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
  const origin = useRef<{ key: string; days: EventDays } | null>(null);
  const dropping = useRef<string | null>(null);
  const droppedAt = useRef(0);

  const dropPoint = (
    { active, over, collisions }: DragMoveEvent | DragEndEvent,
    from: EventDays,
  ): { key: string; start: number; lane: number; held?: boolean } | null => {
    const rect = active.rect.current.translated;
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
    const point = dropPoint(event, from.days);
    if (!point) return setDays(from.days);
    const next = moveTo(from.days, String(event.active.id), point.key, point.start, point.lane);
    setDays(next);
    const end = locate(next, String(event.active.id));
    if (!end) return;
    const laidOut = (d: EventDays, key: string) =>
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

  const active = activeId
    ? everyDay(days)
        .flat()
        .find((s) => s.id === activeId)
    : undefined;
  const overlayHost = useSyncExternalStore(noSubscription, bodyOf, noBody);

  const resizeFrom = useRef<{ minutes: number; days: EventDays } | null>(null);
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

  const open = (session: EventCard) => {
    // The click that ends a drag or a resize is not a request to open the card.
    if (Date.now() - droppedAt.current < 250) return;
    setTarget({ mode: "edit", session });
  };

  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-4">
      <motion.div variants={riseChild} className="flex flex-wrap items-center justify-between gap-3 select-none">
        <div className="flex flex-wrap items-center gap-3">
          <div role="tablist" aria-label="View" className="inline-flex rounded-lg border bg-card p-0.5 shadow-xs">
            {VIEWS.map((v) => (
              <button
                key={v.id}
                role="tab"
                aria-selected={view === v.id}
                onClick={() => setView(v.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors",
                  view === v.id ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <v.icon className="size-3.5" />
                {v.label}
              </button>
            ))}
          </div>
          {view === "day" ? (
            <div className="inline-flex items-center gap-1">
              <Button variant="ghost" size="icon" aria-label="Previous day" disabled={day <= 1} onClick={() => setDay(day - 1)}>
                <ChevronLeft className="size-4" />
              </Button>
              <span className="min-w-40 text-center text-sm font-medium tabular-nums">{dayLabel(schedule.startDate, day)}</span>
              <Button variant="ghost" size="icon" aria-label="Next day" disabled={day >= lastDay} onClick={() => setDay(day + 1)}>
                <ChevronRight className="size-4" />
              </Button>
            </div>
          ) : (
            <select
              aria-label="Track"
              value={shownTrack?.id ?? ""}
              onChange={(e) => setTrackId(e.target.value)}
              className="h-9 rounded-md border border-input bg-field px-2 text-sm shadow-xs"
            >
              {tracks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
          <PillSwitch on={condensed} onChange={setCondensed} label="Condensed" />
        </div>
        {canEdit && <SaveBadge save={save} onRetry={() => void flush()} />}
      </motion.div>

      {notice && (
        <motion.div
          variants={riseChild}
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-sm"
        >
          <span>{notice}</span>
          <button className="text-muted-foreground hover:text-foreground" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </motion.div>
      )}

      <motion.div variants={riseChild}>
        {columns.length === 0 ? (
          <p className="rounded-xl border px-5 py-8 text-center text-sm text-muted-foreground">No track runs on day {day}.</p>
        ) : (
          <DndContext
            id={`event-schedule-${eventId}`}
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
              density={density}
              issues={NO_ISSUES}
              roomNames={roomNames}
              canManage={canEdit}
              resizingId={resizingId}
              onOpen={(s) => open(s as EventCard)}
              onAdd={(c, start, beside) => setTarget({ mode: "new", trackId: c.track, day: c.day, start, ...beside })}
              onResize={onResize}
              onResizeEnd={onResizeEnd}
            />
            {overlayHost &&
              createPortal(
                <DragOverlay dropAnimation={null}>
                  {active && (
                    <div className="px-1.5" style={{ height: active.minutes * scale }}>
                      <SessionFace
                        session={active}
                        start={active.start}
                        scale={scale}
                        density={density}
                        issues={NO_ISSUES}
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

      <EventSessionDialog
        target={target}
        onClose={() => setTarget(null)}
        eventId={eventId}
        tracks={tracks}
        rooms={schedule.rooms}
        canEdit={canEdit}
        flush={flush}
        onChanged={reload}
      />
    </motion.div>
  );
}

const AS_STARTED = "asStarted";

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

const MEASURING = { droppable: { strategy: MeasuringStrategy.Always } };

function SaveBadge({ save, onRetry }: { save: SaveState; onRetry: () => void }) {
  if (save.state === "error") {
    return (
      <span className="inline-flex items-center gap-1.5 text-sm text-destructive">
        {save.message}
        <button className="font-medium underline underline-offset-2" onClick={onRetry}>
          Try again
        </button>
      </span>
    );
  }
  if (save.state === "idle") {
    return (
      <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
        <Check className="size-3.5" />
        Saved
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
      <Loader2 className="size-3.5 animate-spin" />
      Saving
    </span>
  );
}
