/**
 * A schedule to print, in ink rather than colour, a bootcamp's or an event's:
 * one day of every track side by side (`?day=3`, from By Day), or every day
 * of one track (`?track=…`, from By Track). Each kind's print page loads its
 * schedule and its tracks, and hands them here; it sits outside the app's
 * shell so nothing else prints, and fits a landscape page.
 */

import { SCHEDULE_LIMITS } from "@/db/schema";
import type { SessionRow } from "@/lib/scheduler/schedule";
import { PRINT_STRIPES } from "@/lib/scheduler/session-style";
import { dayDate, formatClock, sideBySide } from "@/lib/scheduler/timeline";
import { cn } from "@/lib/utils";
import { PrintButton } from "@/components/print-button";

const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const dateLabel = (iso: string) => WEEKDAY.format(new Date(`${iso}T00:00:00Z`));

/** The body's height in CSS pixels, and one line of text in it, to know how much a block can hold. */
const BODY_PX = 6.4 * 96;
const LINE_PX = 11;

/** One track as the print shows it: its days, the schedule's day its day 1 falls on, and who attends it. */
export type PrintTrack = { key: string; label: string; days: number; firstDay: number; who: string };

/** A schedule to print: its title, its day 1, its tracks in order, each track's days of sessions by key, and its rooms. */
export type PrintSource = {
  title: string;
  startDate: string;
  tracks: PrintTrack[];
  days: Record<string, SessionRow[][]>;
  rooms: { id: string; name: string }[];
};

type PrintColumn = { key: string; title: string; detail: string; sessions: SessionRow[] };

/**
 * The columns to print: every day of `track`, or day `day` of the schedule on
 * every track running then; null when there are none, which is a 404.
 */
export function printColumns(
  source: PrintSource,
  query: { day?: number; track?: string },
): { view: string; columns: PrintColumn[] } | null {
  if (query.track) {
    const t = source.tracks.find((x) => x.key === query.track);
    if (!t || t.days === 0) return null;
    return {
      view: `${t.label} (${t.who}), every day`,
      columns: Array.from({ length: t.days }, (_, i) => ({
        key: `${i + 1}`,
        title: `Day ${i + 1}`,
        detail: dateLabel(dayDate(source.startDate, t.firstDay + i)),
        sessions: source.days[t.key]?.[i] ?? [],
      })),
    };
  }
  const day = query.day ?? 1;
  const running = source.tracks.filter((t) => day >= t.firstDay && day < t.firstDay + t.days);
  if (running.length === 0) return null;
  return {
    view: `Day ${day} · ${dateLabel(dayDate(source.startDate, day))}, every track`,
    columns: running.map((t) => ({ key: t.key, title: t.label, detail: t.who, sessions: source.days[t.key]?.[day - t.firstDay] ?? [] })),
  };
}

export function PrintSchedule({ source, view, columns }: { source: PrintSource; view: string; columns: PrintColumn[] }) {
  // From the first hour anything starts to the hour after the last ends, and never less than the working day.
  const sessions = columns.flatMap((c) => c.sessions);
  const from = Math.floor(Math.min(SCHEDULE_LIMITS.dayStart, ...sessions.map((s) => s.start)) / 60) * 60;
  const to = Math.ceil(Math.max(SCHEDULE_LIMITS.dayEnd, ...sessions.map((s) => s.start + s.minutes)) / 60) * 60;
  const span = to - from;
  const pct = (minutes: number) => `${(minutes / span) * 100}%`;
  const hours = Array.from({ length: span / 60 + 1 }, (_, i) => from + i * 60);
  const roomNames = new Map(source.rooms.map((r) => [r.id, r.name]));

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900 scheme-light print:min-h-0 print:bg-white">
      <style>{"@page { size: landscape; margin: 0.35in; }"}</style>
      <div className="mx-auto max-w-[10.3in] px-4 py-6 print:max-w-none print:p-0">
        <header className="mb-3 flex items-end justify-between gap-4">
          <div>
            <h1 className="text-lg font-semibold">{source.title}</h1>
            <p className="text-xs text-neutral-600">{view}</p>
          </div>
          <PrintButton />
        </header>

        <div className="flex border border-neutral-400 text-[9px] leading-[11px]">
          <div className="w-10 shrink-0 border-r border-neutral-400">
            <div className="h-9 border-b border-neutral-400" />
            <div className="relative h-[6.4in]">
              {hours.map((m) => (
                <div
                  key={m}
                  className="absolute right-1 -translate-y-1/2 text-neutral-600 tabular-nums first:translate-y-0 last:-translate-y-full"
                  style={{ top: pct(m - from) }}
                >
                  {formatClock(m).replace(":00", "")}
                </div>
              ))}
            </div>
          </div>

          {columns.map((c) => (
            <div key={c.key} className="min-w-0 flex-1 border-r border-neutral-400 last:border-r-0">
              <div className="flex h-9 flex-col justify-center border-b border-neutral-400 px-1.5">
                <div className="truncate text-[11px] leading-[13px] font-semibold">{c.title}</div>
                {c.detail && <div className="truncate text-neutral-600">{c.detail}</div>}
              </div>
              <div className="relative h-[6.4in]">
                {hours.slice(1, -1).map((m) => (
                  <div key={m} className="absolute inset-x-0 border-t border-neutral-200" style={{ top: pct(m - from) }} />
                ))}
                {/* Sessions side by side share the width equally, the first on the left. */}
                {sideBySide(c.sessions).flatMap((g) =>
                  g.columns.flatMap((lane, i) =>
                    lane.sessions.map((s) => (
                      <PrintedSession
                        key={s.id}
                        session={s}
                        roomNames={roomNames}
                        top={pct(s.start - from)}
                        height={pct(s.minutes)}
                        across={{ left: (i * 100) / g.columns.length, width: 100 / g.columns.length }}
                        lines={Math.floor(((s.minutes / span) * BODY_PX - 4) / LINE_PX)}
                      />
                    )),
                  ),
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function PrintedSession({
  session: s,
  roomNames,
  top,
  height,
  across,
  lines,
}: {
  session: SessionRow;
  roomNames: Map<string, string>;
  top: string;
  height: string;
  /** Where it sits across its column, in percent. */
  across: { left: number; width: number };
  /** How many lines of text the block has room for. */
  lines: number;
}) {
  const leader = s.staff.find((p) => p.leader) ?? s.staff[0];
  const rooms =
    s.kind === "main"
      ? s.roomId
        ? [roomNames.get(s.roomId) ?? "A removed room"]
        : []
      : s.kind === "breakout"
        ? s.staff.flatMap((p) => (p.roomId ? [roomNames.get(p.roomId) ?? "A removed room"] : []))
        : [];
  const people = [leader && `${leader.fullName}${s.staff.length > 1 ? ` +${s.staff.length - 1}` : ""}`, rooms.join(", ")]
    .filter(Boolean)
    .join(" · ");
  const time = `${formatClock(s.start)}–${formatClock(s.start + s.minutes)}`;

  return (
    <div className="absolute px-0.5 py-px" style={{ top, height, left: `${across.left}%`, width: `${across.width}%` }}>
      <div
        className={cn(
          "h-full overflow-hidden rounded-[2px] border border-l-[3px] border-neutral-400 bg-neutral-50 px-1 print:bg-white break-inside-avoid",
          PRINT_STRIPES[s.color],
        )}
      >
        {lines < 3 ? (
          <>
            <div className="flex min-w-0 items-baseline gap-1">
              <span className="min-w-0 flex-1 truncate font-semibold">{s.name}</span>
              <span className="shrink-0 text-neutral-600 tabular-nums">{time}</span>
            </div>
            {people && lines > 1 && <div className="truncate text-neutral-700">{people}</div>}
          </>
        ) : (
          <>
            {/* A block tall enough wraps its name and puts the time and people under it. */}
            <div
              className="font-semibold wrap-break-word"
              style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: lines - (people ? 2 : 1), overflow: "hidden" }}
            >
              {s.name}
            </div>
            <div className="truncate text-neutral-600 tabular-nums">{time}</div>
            {people && <div className="truncate text-neutral-700">{people}</div>}
          </>
        )}
      </div>
    </div>
  );
}
