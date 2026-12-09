"use client";

/**
 * The Enterprise Developer's two-week sprint, pinned along the top for the
 * whole experience: a cell for each business day, filled up to today, with a
 * marker on today saying what the day went on. The fill is green while the
 * sprint is on track, amber once it is getting close, and red once the work
 * runs past the sprint's last day, when the late days are added on the end.
 * A solid red line marks where the sprint should have ended. In the next
 * sprint, the days already lost to the last one are hatched in red before any
 * work starts, and the sprint is late from its first day of work.
 *
 * A cartoon sky sits above the bar, the sun beaming over today's marker. When
 * the work moves on to a later day, the bar slows to a crawl across the day
 * boundary, the sun drops behind the timeline and a moon in sunglasses springs
 * up in its place and rides along with the bar. Once the bar is over, the moon
 * drops away, the sun comes back and the day goes on at normal speed.
 */

import { useLayoutEffect, useRef, useState } from "react";

import { SPRINT_DAYS, shortDateOf, sprintHealth, sprintStart, weekdayOf } from "@/lib/mimir/enterprise-dev/scenario";
import { cn } from "@/lib/utils";

const FILL = {
  "on-track": "bg-emerald-500",
  "at-risk": "bg-amber-500",
  late: "bg-red-500",
} as const;

const INK = {
  "on-track": "text-emerald-700 dark:text-emerald-400",
  "at-risk": "text-amber-700 dark:text-amber-400",
  late: "text-red-700 dark:text-red-400",
} as const;

/** How long the bar takes to creep across a day boundary, in ms. */
const CROSS_MS = 4000;
/** How long the bar takes to move at normal speed, in ms. */
const MOVE_MS = 700;
/** How long the sun or moon takes to drop out of sight or spring back, in ms. */
const SKY_MS = 650;
/** An ease that overshoots a little and settles, for something springing up. */
const SPRING = "cubic-bezier(0.34, 1.56, 0.64, 1)";

/** `step` counts the steps taken since the day began, and moves the line on within it. */
type Shown = { day: number; sprint: number; label: string; step: number };

/**
 * How far through its day the line has got after `step` steps: just inside the
 * day's left edge to begin with, then each step takes a share of what is left,
 * so it keeps moving but never reaches the next day by itself.
 */
function dayFraction(step: number): number {
  return 0.05 + 0.9 * (1 - 0.75 ** step);
}

/**
 * The timeline, with the night that falls when the work moves on to a later
 * day: while `night` is set, the bar crawls across the boundary instead of
 * moving at normal speed. If more days have passed meanwhile, as in the days
 * spent waiting for approvals, it crosses them one at a time, a night for each,
 * so no day is skipped. Anything else (a restart, a new sprint, a new label for
 * the same day) shows at once, as does everything for a visitor who prefers
 * reduced motion.
 */
export function SprintTimeline(props: Shown) {
  const { day, sprint, label, step } = props;
  const previous = useRef<Shown>(props);
  const latest = useRef<Shown>(props);
  const heldRef = useRef<Shown | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [held, setHeld] = useState<Shown | null>(null);
  const [night, setNight] = useState(false);

  const hold = (h: Shown | null) => {
    heldRef.current = h;
    setHeld(h);
  };
  const stopTimers = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };
  /** One night: the bar crawls on from `from` to the next day, then the moon drops away and the sun returns, at normal speed. */
  const cross = (from: Shown) => {
    const target = latest.current;
    if (target.sprint !== from.sprint || target.day <= from.day) {
      hold(null);
      setNight(false);
      return;
    }
    const last = from.day + 1 >= target.day;
    hold({ ...target, day: from.day + 1, step: last ? target.step : 0 });
    setNight(true);
    timers.current.push(
      setTimeout(() => {
        setNight(false);
        if (last) hold(null);
        // Give the sun time to be back before the next night falls.
        else timers.current.push(setTimeout(() => cross(heldRef.current!), SKY_MS + 150));
      }, CROSS_MS),
    );
  };

  useLayoutEffect(() => {
    const before = previous.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || day < before.day || sprint !== before.sprint) {
      stopTimers();
      hold(null);
      setNight(false);
      return;
    }
    if (day === before.day) return;
    // A night already under way picks the new day up when it ends.
    if (heldRef.current) return;
    cross(before);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- hold, cross and the refs are stable for this component
  }, [day, sprint]);

  // After the effect above, so that it sees what the last render showed.
  useLayoutEffect(() => {
    previous.current = { day, sprint, label, step };
    latest.current = { day, sprint, label, step };
  });

  useLayoutEffect(() => stopTimers, []);

  return <Timeline {...(held ?? props)} night={night} />;
}

/** The sun: big, round and beaming, with rays that turn slowly. */
function SunFace({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <g className="animate-[spin_24s_linear_infinite] motion-reduce:animate-none" style={{ transformOrigin: "32px 32px" }}>
        {Array.from({ length: 12 }, (_, k) => (
          <line
            key={k}
            x1="32"
            y1="5"
            x2="32"
            y2="11"
            stroke="#f59e0b"
            strokeWidth="4"
            strokeLinecap="round"
            transform={`rotate(${k * 30} 32 32)`}
          />
        ))}
      </g>
      <circle cx="32" cy="32" r="18" fill="#fde047" stroke="#f59e0b" strokeWidth="2.5" />
      <ellipse cx="21.5" cy="36.5" rx="3.4" ry="2.3" fill="#fb923c" opacity="0.55" />
      <ellipse cx="42.5" cy="36.5" rx="3.4" ry="2.3" fill="#fb923c" opacity="0.55" />
      <ellipse cx="26" cy="29" rx="2.4" ry="3.2" fill="#1f2937" />
      <ellipse cx="38" cy="29" rx="2.4" ry="3.2" fill="#1f2937" />
      <circle cx="26.8" cy="27.6" r="0.9" fill="#fff" />
      <circle cx="38.8" cy="27.6" r="0.9" fill="#fff" />
      <path d="M24.5 36 Q32 47 39.5 36 Z" fill="#9a3412" stroke="#1f2937" strokeWidth="2" strokeLinejoin="round" />
      <path d="M28 41.2 Q32 38.5 36 41.2 Q32 44.6 28 41.2 Z" fill="#fb7185" />
    </svg>
  );
}

/** The moon: pale, cratered, and looking very chill in dark glasses. */
function MoonFace({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <circle cx="32" cy="32" r="21" fill="#e2e8f0" stroke="#94a3b8" strokeWidth="2.5" />
      <circle cx="46" cy="21" r="3.6" fill="#cbd5e1" />
      <circle cx="17" cy="42" r="4.4" fill="#cbd5e1" />
      <circle cx="44" cy="46" r="2.6" fill="#cbd5e1" />
      <circle cx="21" cy="19" r="2" fill="#cbd5e1" />
      <path d="M14 29 L9.5 26.5 M50 29 L54.5 26.5" stroke="#0f172a" strokeWidth="2.4" strokeLinecap="round" />
      <rect x="14" y="26" width="16.5" height="11" rx="5" fill="#0f172a" />
      <rect x="33.5" y="26" width="16.5" height="11" rx="5" fill="#0f172a" />
      <path d="M30 29.5 Q32 28 34 29.5" stroke="#0f172a" strokeWidth="2.4" fill="none" strokeLinecap="round" />
      <path d="M18 29.5 L22.5 29.5 M37.5 29.5 L42 29.5" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" opacity="0.55" />
      <path d="M25.5 43 Q33 48.5 41 41.5" stroke="#475569" strokeWidth="2.4" fill="none" strokeLinecap="round" />
    </svg>
  );
}

/**
 * How a day's fill moves. At a crawl across a day boundary, the day being left
 * fills first and the day being entered starts just as the line reaches it, so
 * the fill keeps up with the marker.
 */
function fillMove(night: boolean, past: boolean, isToday: boolean): React.CSSProperties {
  if (!night) return { transitionDuration: `${MOVE_MS}ms`, transitionTimingFunction: "ease-out" };
  if (past) return { transitionDuration: `${CROSS_MS * 0.9}ms`, transitionTimingFunction: "linear" };
  if (isToday)
    return { transitionDuration: `${CROSS_MS * 0.1}ms`, transitionDelay: `${CROSS_MS * 0.9}ms`, transitionTimingFunction: "linear" };
  return {};
}

function Timeline({ day, sprint, label, step, night }: Shown & { night: boolean }) {
  const first = sprintStart(sprint);
  const last = first + SPRINT_DAYS - 1;
  const shown = Math.max(last, day) - first + 1;
  const days = Array.from({ length: shown }, (_, k) => first + k);
  const at = day - first;
  const today = dayFraction(step);
  /** The marker's place across the bar, as a share of it: how far through today's cell the work has got. */
  const markerAt = ((at + today) / shown) * 100;
  /** In the next sprint, the days spent finishing the last one, before this one's work began. */
  const lostDays = sprint > 1 ? at : 0;
  const health = lostDays > 0 ? "late" : sprintHealth(day, sprint);
  const late = day - last;
  /** How the bar moves: at normal speed, or at a crawl while a night passes. */
  const move = { transitionDuration: `${night ? CROSS_MS : MOVE_MS}ms`, transitionTimingFunction: night ? "linear" : "ease-out" };
  /** Where the sun and the moon are: above the marker, but kept inside the bar's edges. */
  const skyAt = `clamp(1.75rem, ${markerAt}%, calc(100% - 1.75rem))`;
  const body = "absolute inset-0 transition-transform motion-reduce:transition-none";
  const hidden = "translateY(115%)";
  const visible = "translateY(0)";

  return (
    <section aria-label="Sprint timeline" className="border-y bg-card px-4 py-3 sm:px-6">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
        <span className="font-medium">
          Sprint {sprint}{" "}
          <span className="font-normal text-muted-foreground">
            · {shortDateOf(first)} to {shortDateOf(last)}
          </span>
        </span>
        <span className={cn("text-xs font-medium", INK[health])}>
          {late > 0
            ? `${late} business day${late === 1 ? "" : "s"} past the sprint`
            : lostDays > 0
              ? `${lostDays} days behind before writing a line`
              : health === "at-risk"
                ? `${last - day + 1} days left in the sprint`
                : "On track"}
        </span>
      </div>

      {/* The sky above the bar: the sun and the moon each drop out of sight behind the timeline, and the one that is up rides over the marker. */}
      <div className="relative h-16 overflow-hidden" aria-hidden>
        <div
          className="absolute bottom-0 size-14 -translate-x-1/2 transition-[left] motion-reduce:transition-none"
          style={{ left: skyAt, ...move }}
        >
          <div
            className={body}
            style={{
              transform: night ? hidden : visible,
              transitionDuration: `${SKY_MS}ms`,
              transitionTimingFunction: night ? "ease-in" : SPRING,
            }}
          >
            <SunFace className="size-full drop-shadow-sm" />
          </div>
          <div
            className={body}
            style={{
              transform: night ? visible : hidden,
              transitionDuration: `${SKY_MS}ms`,
              transitionTimingFunction: night ? SPRING : "ease-in",
            }}
          >
            <MoonFace className="size-full drop-shadow-[0_0_8px_rgba(226,232,240,0.55)]" />
          </div>
        </div>
      </div>

      <div className="relative pt-7">
        {/* Today's marker and what the day went on. */}
        <div
          className="absolute top-0 bottom-0 z-10 transition-[left] motion-reduce:transition-none"
          style={{ left: `${markerAt}%`, ...move }}
        >
          <span
            className={cn(
              "absolute top-0 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-white shadow-sm",
              FILL[health],
              markerAt < 8 ? "left-0 -translate-x-2" : markerAt > 92 ? "right-0 translate-x-2" : "-translate-x-1/2",
            )}
          >
            {label}
          </span>
          <span className="absolute top-5 h-5 w-0.5 -translate-x-1/2 rounded-full bg-foreground" aria-hidden />
        </div>

        <div className="grid" style={{ gridTemplateColumns: `repeat(${shown}, minmax(0, 1fr))` }}>
          {days.map((d, k) => {
            const past = d - first < at;
            const isToday = d === day;
            const over = d > last;
            const lost = k < lostDays;
            return (
              <div
                key={d}
                className={cn(
                  "min-w-0 px-0.5",
                  d === last + 1
                    ? "border-l-2 border-red-500 pl-1"
                    : k > 0 && weekdayOf(d) === "Mon" && "border-l-2 border-dashed border-border pl-1",
                )}
                title={d === last + 1 ? "Past the end of the sprint" : undefined}
              >
                <div
                  className={cn(
                    "h-3 overflow-hidden rounded-sm",
                    lost
                      ? "bg-[repeating-linear-gradient(135deg,var(--color-red-500)_0_4px,transparent_4px_8px)] ring-1 ring-red-500/60"
                      : over
                        ? "bg-red-500/20"
                        : "bg-muted",
                  )}
                >
                  {/* The work done so far: whole days are full, and today's fills as far as the line has got. */}
                  {!lost && (
                    <div
                      className={cn("h-full transition-[width,background-color] motion-reduce:transition-none", FILL[health])}
                      style={{
                        width: past ? "100%" : isToday ? `${today * 100}%` : "0%",
                        ...fillMove(night, past, isToday),
                      }}
                    />
                  )}
                </div>
                <div
                  className={cn("mt-1 truncate text-center text-[10px] leading-tight", isToday ? "font-semibold" : "text-muted-foreground")}
                >
                  <span className="block">{weekdayOf(d)}</span>
                  <span className="block max-sm:hidden">{shortDateOf(d)}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
