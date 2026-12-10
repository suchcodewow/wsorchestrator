"use client";

/**
 * The Enterprise Developer's two-week sprint, pinned along the top for the
 * whole experience: a cell for each business day, filled up to today, with a
 * marker on today saying what the day went on. The fill is green while the
 * sprint is on track, amber once it is getting close, and red once the work
 * runs past the sprint's last day, when the late days are added on the end.
 * Three weeks are always drawn, with "Release Day!" on the sprint's last day,
 * the release target, so the days past it are there from the start.
 * A solid red line marks where the sprint should have ended. In the next
 * sprint, the days already lost to the last one are hatched in red before any
 * work starts, and the sprint is late from its first day of work.
 *
 * A cartoon sky sits above the bar, the sun beaming over today's marker. The
 * sun and a moon in sunglasses sit on opposite sides of an invisible circle
 * centred on the marker's bubble. Seven eighths of the way through a day the
 * circle turns forward, so the sun rolls off to the right and down and the
 * moon comes up; a sixth of the way into the next day it turns again and the
 * sun returns. The bar never stops for it.
 */

import { SPRINT_DAYS, WARNING_DAY, shortDateOf, sprintStart, weekdayOf } from "@/lib/mimir/enterprise-dev/scenario";
import { cn } from "@/lib/utils";

const FILL = {
  "on-track": "bg-emerald-500",
  late: "bg-red-500",
} as const;
/** From the day trouble sets in, an on-track bar turns orange. */
const WARNING = "bg-orange-500";

/** The days always drawn: the sprint's two weeks and a third, which is where late work lands. The release target stays on the sprint's last day. */
const SHOWN_DAYS = SPRINT_DAYS + 5;
/** How long the bar takes to move at normal speed, in ms. */
const MOVE_MS = 700;
/** How long the circle takes to turn half way, in ms. */
const TURN_MS = 700;
/** How far through a day the sun sets, and how far through the next the sun is back. */
const DUSK = 7 / 8;
const DAWN = 1 / 6;
/** The circle's radius: the sun's centre sits this far above the bubble's centre, and the moon's the same far below. */
const ORBIT = 40;
/** The sky's height and the bubble's half height, which together put the circle's centre on the bubble. */
const SKY = 56;
const BUBBLE_HALF = 12;

/** `step` counts the steps taken since the day began, and moves the line on within it. */
type Shown = { day: number; sprint: number; label: string; step: number };

/**
 * The timeline driven from outside, as while waiting for approvals: the marker
 * is `at` of the way through `day` and gets there in a straight line over `ms`.
 */
export type Drive = { at: number; ms: number; concerned?: boolean };

/**
 * How far through its day the line has got after `step` steps: just inside the
 * day's left edge to begin with, then each step takes a share of what is left,
 * so it keeps moving but never reaches the next day by itself.
 */
export function dayFraction(step: number): number {
  return 0.05 + 0.9 * (1 - 0.75 ** step);
}

/** `concerned` keeps the sun worried when nothing is driving it, as it stays once trouble has set in. */
export function SprintTimeline(props: Shown & { drive?: Drive | null; concerned?: boolean }) {
  return <Timeline {...props} drive={props.drive ?? null} />;
}

/** Half turns of the circle made once the marker is `p` days along: one at each dusk and each dawn passed. */
function halfTurns(p: number, days: number): number {
  let n = 0;
  for (let k = 0; k <= days; k++) n += (p > k + DUSK ? 1 : 0) + (p > k + 1 + DAWN ? 1 : 0);
  return n;
}

function SunFace({ className, concerned = false, angry = false }: { className?: string; concerned?: boolean; angry?: boolean }) {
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
      <circle cx="32" cy="32" r="18" fill={angry ? "#fb923c" : "#fde047"} stroke={angry ? "#dc2626" : "#f59e0b"} strokeWidth="2.5" />
      <ellipse cx="21.5" cy="36.5" rx="3.4" ry="2.3" fill="#fb923c" opacity="0.55" />
      <ellipse cx="42.5" cy="36.5" rx="3.4" ry="2.3" fill="#fb923c" opacity="0.55" />
      <ellipse cx="26" cy="29" rx="2.4" ry="3.2" fill="#1f2937" />
      <ellipse cx="38" cy="29" rx="2.4" ry="3.2" fill="#1f2937" />
      <circle cx="26.8" cy="27.6" r="0.9" fill="#fff" />
      <circle cx="38.8" cy="27.6" r="0.9" fill="#fff" />
      {angry ? (
        <>
          <path d="M20.5 22 L30.5 27 M43.5 22 L33.5 27" stroke="#7f1d1d" strokeWidth="3" strokeLinecap="round" />
          <path d="M24 43.5 Q32 36 40 43.5 Z" fill="#fff" stroke="#7f1d1d" strokeWidth="2" strokeLinejoin="round" />
          <path d="M28 40.5 L28 43 M32 39.5 L32 43 M36 40.5 L36 43" stroke="#7f1d1d" strokeWidth="1" />
        </>
      ) : concerned ? (
        <>
          <path d="M22.5 22.5 L29 24.5 M41.5 22.5 L35 24.5" stroke="#1f2937" strokeWidth="2" strokeLinecap="round" />
          <path d="M26 42 Q29 39 32 41.5 Q35 44 38 41" stroke="#1f2937" strokeWidth="2.2" fill="none" strokeLinecap="round" />
          <path d="M45 24 Q47.5 28 45 30 Q42.5 28 45 24 Z" fill="#7dd3fc" stroke="#38bdf8" strokeWidth="0.8" />
        </>
      ) : (
        <>
          <path d="M24.5 36 Q32 47 39.5 36 Z" fill="#9a3412" stroke="#1f2937" strokeWidth="2" strokeLinejoin="round" />
          <path d="M28 41.2 Q32 38.5 36 41.2 Q32 44.6 28 41.2 Z" fill="#fb7185" />
        </>
      )}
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

function Timeline({ day, sprint, label, step, drive, concerned }: Shown & { drive: Drive | null; concerned?: boolean }) {
  const first = sprintStart(sprint);
  const last = first + SPRINT_DAYS - 1;
  const shown = Math.max(first + SHOWN_DAYS - 1, day) - first + 1;
  const days = Array.from({ length: shown }, (_, k) => first + k);
  const at = day - first;
  const today = drive ? drive.at : dayFraction(step);
  /** The marker's place across the bar, as a share of it: how far through today's cell the work has got. */
  const markerAt = ((at + today) / shown) * 100;
  /** From the sun's coming up on the first day past the sprint's end, it is angry. */
  const angry = first - 1 + at + today > last + DAWN;
  /** In the next sprint, the days spent finishing the last one, before this one's work began. */
  const lostDays = sprint > 1 ? at : 0;
  /** The colour of the work done on a day: red from the first day past the sprint's end, orange from the warning day, else green. */
  const fillFor = (d: number) => (lostDays > 0 || d > last ? FILL.late : d >= WARNING_DAY ? WARNING : FILL["on-track"]);
  /** How the bar moves: a straight line when driven, else a quick ease. */
  const move = drive
    ? { transitionDuration: `${drive.ms}ms`, transitionTimingFunction: "linear" }
    : { transitionDuration: `${MOVE_MS}ms`, transitionTimingFunction: "ease-out" };
  /** The circle only ever turns forward, so the angle keeps growing; each face turns back by as much to stay upright. */
  const angle = halfTurns(at + today, shown) * 180;
  const turn = { transitionDuration: `${TURN_MS}ms`, transitionTimingFunction: "ease-in-out" };
  const spin = "transition-transform motion-reduce:transition-none";

  return (
    <section aria-label="Sprint timeline" className="border-b bg-card px-14 pt-0 pb-3 sm:px-20">
      {/* The sky above the bar: an invisible circle centred on the marker's bubble, the sun on one side and the moon on the other. Whatever turns below the sky is clipped. */}
      <div className="-mx-8 overflow-hidden px-8" aria-hidden>
        <div className="relative" style={{ height: SKY }}>
          <div
            className="absolute size-0 transition-[left] motion-reduce:transition-none"
            style={{ left: `${markerAt}%`, top: SKY + BUBBLE_HALF, ...move }}
          >
            <div className={spin} style={{ transform: `rotate(${angle}deg)`, ...turn }}>
              <div className="absolute size-14" style={{ left: -28, top: -ORBIT - 28 }}>
                <div className={cn("size-full", spin)} style={{ transform: `rotate(${-angle}deg)`, ...turn }}>
                  <SunFace className="size-full drop-shadow-sm" concerned={drive?.concerned || concerned} angry={angry} />
                </div>
              </div>
              <div className="absolute size-14" style={{ left: -28, top: ORBIT - 28 }}>
                <div className={cn("size-full", spin)} style={{ transform: `rotate(${-angle}deg)`, ...turn }}>
                  <MoonFace className="size-full drop-shadow-[0_0_8px_rgba(226,232,240,0.55)]" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="relative pt-9">
        {/* The release target: the sprint's last day, which stays put as late days are added after it. */}
        <div
          className="absolute top-0 flex h-9 -translate-x-1/2 flex-col items-center justify-end"
          style={{ left: `${((last - first + 0.5) / shown) * 100}%` }}
        >
          <span className="text-sm leading-5 font-semibold whitespace-nowrap text-emerald-700 dark:text-emerald-400">Release Day!</span>
          <span className="size-0 border-x-4 border-t-4 border-x-transparent border-t-emerald-600 dark:border-t-emerald-400" aria-hidden />
        </div>

        {/* Today's marker and what the day went on. */}
        <div
          className="absolute top-0 bottom-0 z-10 transition-[left] motion-reduce:transition-none"
          style={{ left: `${markerAt}%`, ...move }}
        >
          <span
            className={cn(
              "absolute top-0 -translate-x-1/2 rounded-full px-2.5 py-0.5 text-sm font-medium whitespace-nowrap text-white shadow-sm",
              fillFor(day),
            )}
          >
            {label}
          </span>
          <span className="absolute top-6 h-6 w-0.5 -translate-x-1/2 rounded-full bg-foreground" aria-hidden />
        </div>

        <div className="grid" style={{ gridTemplateColumns: `repeat(${shown}, minmax(0, 1fr))` }}>
          {days.map((d, k) => {
            const past = d - first < at;
            const isToday = d === day;
            /** Days past the sprint's end, once the work has actually run into them. */
            const over = d > last && d <= day;
            const pastEnd = d === last + 1 && day > last;
            const lost = k < lostDays;
            return (
              <div
                key={d}
                className={cn(
                  "min-w-0 px-0.5",
                  pastEnd
                    ? "border-l-2 border-red-500 pl-1"
                    : k > 0 && weekdayOf(d) === "Mon" && "border-l-2 border-dashed border-border pl-1",
                )}
                title={pastEnd ? "Past the end of the sprint" : undefined}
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
                      className={cn("h-full transition-[width,background-color] motion-reduce:transition-none", fillFor(d))}
                      style={{
                        width: past ? "100%" : isToday ? `${today * 100}%` : "0%",
                        ...(drive
                          ? { transitionDuration: `${isToday ? drive.ms : 0}ms`, transitionTimingFunction: "linear" }
                          : { transitionDuration: `${MOVE_MS}ms`, transitionTimingFunction: "ease-out" }),
                      }}
                    />
                  )}
                </div>
                <div className={cn("mt-1 truncate text-center text-xs leading-tight", isToday ? "font-semibold" : "text-muted-foreground")}>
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
