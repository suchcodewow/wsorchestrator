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
 * A small sky sits in the corner: a sun by day. When the timeline is about to
 * move on to a later day, the sun sinks out of view, a moon rises and stays up
 * a few seconds, then it sets and the sun comes back before the timeline moves.
 */

import { Moon, Sun } from "lucide-react";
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

/** How long the sun or moon takes to cross out of view or back in, in ms. */
const SKY_SWAP_MS = 700;
/** How long the moon stays up once it has risen, in ms. */
const NIGHT_HOLD_MS = 5000;

type Shown = { day: number; sprint: number; label: string };

/**
 * The timeline, held back while a night passes: when `day` moves later, the old
 * day stays on screen while the sun sets and the moon rises and sets again, and
 * only then does the marker move on. Anything else (a restart, a new label for
 * the same day) shows at once, as does everything for a visitor who prefers
 * reduced motion.
 */
export function SprintTimeline(props: Shown) {
  const { day, sprint, label } = props;
  const previous = useRef<Shown>(props);
  const [held, setHeld] = useState<Shown | null>(null);
  const [night, setNight] = useState(false);

  useLayoutEffect(() => {
    const before = previous.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || day < before.day || sprint < before.sprint) {
      setHeld(null);
      setNight(false);
      return;
    }
    if (day === before.day && sprint === before.sprint) return;
    // Keep showing what was on screen, which is the older held value if a night is already under way.
    setHeld((h) => h ?? before);
    setNight(true);
    const moonSets = setTimeout(() => setNight(false), SKY_SWAP_MS + NIGHT_HOLD_MS);
    const sunIsBack = setTimeout(() => setHeld(null), SKY_SWAP_MS + NIGHT_HOLD_MS + SKY_SWAP_MS);
    return () => {
      clearTimeout(moonSets);
      clearTimeout(sunIsBack);
    };
  }, [day, sprint]);

  // After the effect above, so that it sees what the last render showed.
  useLayoutEffect(() => {
    previous.current = { day, sprint, label };
  });

  return <Timeline {...(held ?? props)} night={night} />;
}

/** A round window on the sky: the sun and the moon each slide up from below the edge and back down. */
function Sky({ night }: { night: boolean }) {
  const slide = "absolute inset-0 grid place-items-center transition-transform ease-in-out motion-reduce:transition-none";
  return (
    <span
      className={cn(
        "relative size-8 shrink-0 overflow-hidden rounded-full border transition-colors motion-reduce:transition-none",
        night ? "border-indigo-900 bg-indigo-950" : "border-sky-200 bg-sky-100 dark:border-sky-900 dark:bg-sky-950",
      )}
      style={{ transitionDuration: `${SKY_SWAP_MS}ms` }}
      aria-hidden
    >
      <span className={cn(slide, night && "translate-y-full")} style={{ transitionDuration: `${SKY_SWAP_MS}ms` }}>
        <Sun className="size-5 animate-[spin_30s_linear_infinite] fill-amber-300 text-amber-500 motion-reduce:animate-none" />
      </span>
      <span className={cn(slide, !night && "translate-y-full")} style={{ transitionDuration: `${SKY_SWAP_MS}ms` }}>
        <Moon className="size-4 fill-slate-200 text-slate-300" />
      </span>
    </span>
  );
}

function Timeline({ day, sprint, label, night }: Shown & { night: boolean }) {
  const first = sprintStart(sprint);
  const last = first + SPRINT_DAYS - 1;
  const shown = Math.max(last, day) - first + 1;
  const days = Array.from({ length: shown }, (_, k) => first + k);
  const at = day - first;
  /** The marker's place across the bar, as a share of it: the middle of today's cell. */
  const markerAt = ((at + 0.5) / shown) * 100;
  /** In the next sprint, the days spent finishing the last one, before this one's work began. */
  const lostDays = sprint > 1 ? at : 0;
  const health = lostDays > 0 ? "late" : sprintHealth(day, sprint);
  const late = day - last;

  return (
    <section aria-label="Sprint timeline" className="border-y bg-card px-4 py-3 sm:px-6">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
        <span className="font-medium">
          Sprint {sprint}{" "}
          <span className="font-normal text-muted-foreground">
            · {shortDateOf(first)} to {shortDateOf(last)}
          </span>
        </span>
        <span className="flex items-center gap-3">
          <span className={cn("text-xs font-medium", INK[health])}>
            {late > 0
              ? `${late} business day${late === 1 ? "" : "s"} past the sprint`
              : lostDays > 0
                ? `${lostDays} days behind before writing a line`
                : health === "at-risk"
                  ? `${last - day + 1} days left in the sprint`
                  : "On track"}
          </span>
          <Sky night={night} />
        </span>
      </div>

      <div className="relative pt-7">
        {/* Today's marker and what the day went on. */}
        <div
          className="absolute top-0 bottom-0 z-10 transition-[left] duration-700 ease-out motion-reduce:transition-none"
          style={{ left: `${markerAt}%` }}
        >
          <span
            className={cn(
              "absolute top-0 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-white shadow-sm",
              FILL[health],
              at === 0 ? "left-0 -translate-x-2" : at === shown - 1 ? "right-0 translate-x-2" : "-translate-x-1/2",
            )}
          >
            {label}
          </span>
          <span className="absolute top-5 h-5 w-0.5 -translate-x-1/2 rounded-full bg-foreground" aria-hidden />
        </div>

        <div className="grid" style={{ gridTemplateColumns: `repeat(${shown}, minmax(0, 1fr))` }}>
          {days.map((d, k) => {
            const past = d - first < at;
            const today = d === day;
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
                    "h-3 rounded-sm transition-colors duration-700",
                    lost
                      ? "bg-[repeating-linear-gradient(135deg,var(--color-red-500)_0_4px,transparent_4px_8px)] ring-1 ring-red-500/60"
                      : past || today
                        ? FILL[health]
                        : over
                          ? "bg-red-500/20"
                          : "bg-muted",
                    today && !lost && "opacity-70",
                  )}
                />
                <div
                  className={cn("mt-1 truncate text-center text-[10px] leading-tight", today ? "font-semibold" : "text-muted-foreground")}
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
