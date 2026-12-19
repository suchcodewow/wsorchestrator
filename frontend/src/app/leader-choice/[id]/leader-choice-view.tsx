"use client";

/**
 * A leader's org chart from them down, with Required, Optional and No for each
 * person on each track they decide on. Managers start open, as far down
 * as the org goes, and fold with their caret. Unselected only, as it starts,
 * shows only those still to decide and the managers above them. All, at the
 * top, picks for everyone the leader decides on a track, and a manager's Set
 * team for everyone below them, loaded yet or not; a choice for one person
 * made afterwards beats either. Everything is held here until Save, which
 * says how many people it will set and stays in view at the top while
 * scrolling.
 *
 * Given a Team Details summary instead, it is the same chart read-only: where
 * the roster puts each person on the leader's own tracks, with nothing to
 * choose or save.
 */

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Loader2, Save, Undo2 } from "lucide-react";
import type { LeaderChoice } from "@/db/schema";
import { PillSwitch } from "@/components/pill-switch";
import { Button } from "@/components/ui/button";
import { confirmDialog, noticeDialog } from "@/components/ui/confirm";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { LeaderOrgRow, LeaderSlot, LeaderSummary } from "@/lib/events/leader-choice";
import type { TeamSummary } from "@/lib/events/team-details";
import type { Page } from "@/lib/paging";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const CHOICES: { id: LeaderChoice; label: string }[] = [
  { id: "required", label: "Required" },
  { id: "optional", label: "Optional" },
  { id: "no", label: "No" },
];

/** One manager's direct reports as loaded so far. */
type Level = { rows: LeaderOrgRow[]; page: number; hasMore: boolean; loading: boolean };

const keyOf = (trackId: string, email: string) => `${trackId} ${email}`;

/** A choice for one person, with whom they sit under, from the leader down. */
type Edit = { email: string; trackId: string; choice: LeaderChoice; path: string[]; open: boolean };

type Below = { under: string; trackId: string; choice: LeaderChoice; path: string[]; unselected?: boolean };

/** The latest of `below` that covers someone with `path` above them on a track, if any; `open` is whether they are still to decide. */
const coveringOf = (below: Below[], trackId: string, path: string[], open: boolean) =>
  [...below].reverse().find((b) => b.trackId === trackId && path.includes(b.under) && (open || !b.unselected));

/** One track's choices put on another, for everyone the leader decides on the second, saved or not yet on screen. */
type Copy = { from: string; to: string };

/** What a slot shows before any change here: the saved choice, else where the rules put them. */
const savedOf = (slot: LeaderSlot): LeaderChoice | null => slot.choice ?? (slot.rule === "ignored" ? null : slot.rule);

export function LeaderChoiceView({
  summary,
  initial,
  onBehalfOf = null,
}: {
  summary: LeaderSummary | TeamSummary;
  initial: Page<LeaderOrgRow>;
  /** The leader's name when event staff are choosing for them. */
  onBehalfOf?: string | null;
}) {
  const root = summary.leader.email;
  /** Added to every request while choosing for another leader. */
  const asQuery: Record<string, string> = onBehalfOf ? { as: summary.leader.email } : {};
  /** Team Details: the chart to look at, with nothing to choose. */
  const viewOnly = "invited" in summary;
  const locked = viewOnly || summary.status !== "active";
  const [unselected, setUnselected] = useState(!viewOnly);
  const [pendingCount, setPendingCount] = useState("pending" in summary ? summary.pending : 0);
  const [levels, setLevels] = useState<Map<string, Level>>(
    () => new Map([[root, { rows: initial.rows, page: initial.page, hasMore: initial.hasMore, loading: false }]]),
  );
  // Every manager starts open; this holds the ones folded away.
  const [folded, setFolded] = useState<Set<string>>(new Set());
  const requested = useRef(new Set<string>([root]));
  const [edits, setEdits] = useState<Map<string, Edit>>(new Map());
  const [below, setBelow] = useState<Below[]>([]);
  const [copies, setCopies] = useState<Copy[]>([]);
  const changes = edits.size + below.length + copies.length;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Loads one page of `under`'s direct reports, the first replacing what was there. */
  async function load(under: string, page: number, onlyUnselected = unselected) {
    setLevels((m) => new Map(m).set(under, { ...(m.get(under) ?? { rows: [], page: 1, hasMore: false }), loading: true }));
    try {
      const params = new URLSearchParams({ under, unselected: onlyUnselected ? "1" : "0", page: String(page), ...asQuery });
      const res = await fetch(`/api/events/${summary.eventId}/${viewOnly ? "team-details" : "leader-choice"}?${params}`);
      const body = res.ok ? ((await res.json()) as { people: LeaderOrgRow[]; page: number; hasMore: boolean; pending?: number }) : null;
      if (!body) throw new Error(String(res.status));
      if (body.pending !== undefined) setPendingCount(body.pending);
      setLevels((m) => {
        const before = page > 1 ? (m.get(under)?.rows ?? []) : [];
        return new Map(m).set(under, { rows: [...before, ...body.people], page: body.page, hasMore: body.hasMore, loading: false });
      });
    } catch {
      setError("Could not load your org. Try again in a moment.");
      setLevels((m) => {
        const level = m.get(under);
        return level ? new Map(m).set(under, { ...level, loading: false }) : m;
      });
    }
  }

  /** Loads again everything open, after a save or the toggle. */
  function reloadAll(onlyUnselected: boolean) {
    setLevels(new Map());
    requested.current = new Set([root]);
    void load(root, 1, onlyUnselected);
  }

  // Opens every manager as their rows arrive, so each level loads without a click.
  useEffect(() => {
    const walk = (under: string) => {
      for (const row of levels.get(under)?.rows ?? []) {
        if (row.reports === 0 || folded.has(row.email)) continue;
        if (!levels.has(row.email) && !requested.current.has(row.email)) {
          requested.current.add(row.email);
          void load(row.email, 1);
        } else walk(row.email);
      }
    };
    walk(root);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [levels, folded]);

  // Leaving with choices not saved asks first.
  useEffect(() => {
    if (changes === 0) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changes]);

  function choose(row: LeaderOrgRow, slot: LeaderSlot, choice: LeaderChoice, path: string[]) {
    const key = keyOf(slot.trackId, row.email);
    // Without a choice of its own, a slot shows what a copy onto it or everyone below someone above it was set to, or what was saved.
    const otherwise = resolve(row, slot.trackId, path, true).value;
    setEdits((m) => {
      const next = new Map(m);
      if (otherwise === choice) next.delete(key);
      else next.set(key, { email: row.email, trackId: slot.trackId, choice, path, open: (slot.choice ?? slot.rule) === null });
      return next;
    });
  }

  /** Picks for everyone below `under` on a track: what was picked there before, and for one person there, gives way. */
  function chooseBelow(under: string, path: string[], trackId: string, choice: LeaderChoice, onlyUnselected = false) {
    // Picking for only those still to decide leaves earlier picks for the rest standing.
    const gives = (b: Below) => !onlyUnselected || b.unselected;
    setBelow((list) => [
      ...list.filter((b) => b.trackId !== trackId || !(b.under === under || b.path.includes(under)) || !gives(b)),
      { under, trackId, choice, path, unselected: onlyUnselected },
    ]);
    setEdits((m) => new Map([...m].filter(([, e]) => e.trackId !== trackId || !e.path.includes(under) || (onlyUnselected && !e.open))));
  }

  /** Puts `from`'s choices on `to` for everyone, replacing what was picked for `to` here, until a pick made after it. */
  function copyTrack(from: string, to: string) {
    setCopies((list) => [...list.filter((c) => c.to !== to && !(c.from === to && c.to === from)), { from, to }]);
    setEdits((m) => new Map([...m].filter(([, e]) => e.trackId !== to)));
    setBelow((list) => list.filter((b) => b.trackId !== to));
  }

  /**
   * What `row` shows on a track and whether that is a change from what is saved: their own pick here, else what everyone
   * below someone above them was set to, else what a copy onto the track brings from another, else what was saved.
   * `plain` leaves out their own pick, for what it would fall back to.
   */
  function resolve(
    row: LeaderOrgRow,
    trackId: string,
    path: string[],
    plain = false,
    seen: string[] = [],
  ): { value: LeaderChoice | null; changed: boolean } {
    const slot = row.slots.find((s) => s.trackId === trackId);
    if (!slot) return { value: null, changed: false };
    const readOnly = locked || !slot.decides || row.setByStaff;
    if (!plain && !readOnly) {
      const edit = edits.get(keyOf(trackId, row.email));
      if (edit) return { value: edit.choice, changed: true };
    }
    // Picking for a whole team after a copy onto the track beats the copy for them, as on the server.
    const covering = readOnly ? undefined : coveringOf(below, trackId, path, (slot.choice ?? slot.rule) === null);
    if (covering) return { value: covering.choice, changed: true };
    const copy = readOnly ? undefined : copies.find((c) => c.to === trackId && !seen.includes(c.from));
    if (copy) {
      const copied = resolve(row, copy.from, path, false, [...seen, trackId]).value;
      if (copied) return { value: copied, changed: true };
    }
    return { value: plain ? slot.choice : savedOf(slot), changed: false };
  }

  /** Puts back every choice made since the last save, as the page was before. */
  async function revert() {
    const yes = await confirmDialog({
      title: `Revert ${changes} unsaved ${changes === 1 ? "change" : "changes"}?`,
      description: "Every choice made since the last save goes back to how it was.",
      confirmLabel: "Revert",
      destructive: true,
    });
    if (!yes) return;
    setEdits(new Map());
    setBelow([]);
    setCopies([]);
  }

  function toggle(email: string) {
    setFolded((s) => {
      const next = new Set(s);
      if (next.has(email)) next.delete(email);
      else next.add(email);
      return next;
    });
  }

  async function save() {
    setSaving(true);
    setError(null);
    const put = (dryRun: boolean) =>
      fetch(`/api/events/${summary.eventId}/leader-choice${onBehalfOf ? `?${new URLSearchParams(asQuery)}` : ""}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          choices: [...edits.values()].map(({ email, trackId, choice }) => ({ email, trackId, choice })),
          below: below.map(({ under, trackId, choice, unselected }) => ({ under, trackId, choice, ...(unselected && { unselected }) })),
          copy: copies,
          dryRun,
        }),
      });
    try {
      // Picking for whole teams reaches people not on screen, so say how many before saving.
      if (below.length > 0 || copies.length > 0) {
        const preview = await put(true);
        const counted = await preview.json().catch(() => null);
        if (preview.ok) {
          const n = counted.people as number;
          const yes = await confirmDialog({
            title: `Save choices for ${n} ${n === 1 ? "person" : "people"}?`,
            description: "That counts everyone in the teams and tracks you picked for at once, including people not opened on this page.",
            confirmLabel: "Save",
          });
          if (!yes) return;
        }
      }
      const res = await put(false);
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        if (body?.error === "not_yours")
          await noticeDialog({
            title: "Some of these aren't yours to choose",
            description:
              "Someone may have moved, left, or been set by the event's staff since this page loaded. Nothing was saved; reload to see where things stand.",
          });
        else
          setError(
            body?.error === "complete" ? "This event is complete, so choices can no longer change." : `Could not save (${res.status}).`,
          );
        return;
      }
      setEdits(new Map());
      setBelow([]);
      setCopies([]);
      setPendingCount(body.pending);
      reloadAll(unselected);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setSaving(false);
    }
  }

  const tracks = summary.tracks;
  // The table of columns needs this much room; narrower than that (a phone), each person stacks their tracks instead.
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const needRem = NAME_REM + tracks.length * (TRACK_REM + GAP_REM) + PAD_REM;
  const wide = width !== null && width >= needRem * 16;
  const columns = useMemo(
    () => (wide ? `minmax(${NAME_REM}rem,1fr) repeat(${tracks.length}, ${TRACK_REM}rem)` : "minmax(0,1fr)"),
    [wide, tracks.length],
  );
  const rootLevel = levels.get(root);

  /** `under`'s direct reports and, below each one open, theirs; `path` is everyone above them, from the leader down. */
  function renderLevel(under: string, depth: number, path: string[]): React.ReactNode {
    const level = levels.get(under);
    if (!level) return <LoadingRow depth={depth} columns={columns} wide={wide} />;
    return (
      <>
        {level.rows.map((row) => (
          <Fragment key={row.email}>
            <PersonRow
              row={row}
              depth={depth}
              columns={columns}
              wide={wide}
              path={path}
              tracks={tracks}
              open={!folded.has(row.email)}
              locked={locked}
              viewOnly={viewOnly}
              unselected={unselected}
              resolve={resolve}
              onToggle={() => toggle(row.email)}
              onChoose={choose}
              onChooseBelow={chooseBelow}
            />
            {!folded.has(row.email) && row.reports > 0 && renderLevel(row.email, depth + 1, [...path, row.email])}
          </Fragment>
        ))}
        {level.rows.length === 0 && !level.loading && depth > 0 && (
          <div
            className="px-3 py-2.5 text-sm text-muted-foreground sm:px-5"
            style={{ paddingLeft: `${(wide ? 1.25 : 0.75) + depth * (wide ? 1.5 : 1)}rem` }}
          >
            {unselected ? "Nobody here is waiting on you." : "Nobody reports to them."}
          </div>
        )}
        {level.hasMore && (
          <div className="px-3 py-2 sm:px-5" style={{ paddingLeft: `${(wide ? 1.25 : 0.75) + depth * (wide ? 1.5 : 1)}rem` }}>
            <Button type="button" variant="ghost" size="sm" disabled={level.loading} onClick={() => void load(under, level.page + 1)}>
              {level.loading && <Loader2 className="animate-spin" />}
              Show more
            </Button>
          </div>
        )}
        {level.loading && level.rows.length === 0 && <LoadingRow depth={depth} columns={columns} wide={wide} />}
      </>
    );
  }

  /** "Copy all →": puts `track`'s choices on the next track for everyone, folded away or not. */
  function copyButton(track: { id: string; name: string }, label: string) {
    const next = tracks[tracks.findIndex((t) => t.id === track.id) + 1];
    if (!next || viewOnly) return null;
    const active = copies.some((c) => c.from === track.id && c.to === next.id);
    return (
      <button
        type="button"
        disabled={locked}
        aria-pressed={active}
        aria-label={`Copy every choice on ${track.name} to ${next.name}, for everyone, including anyone not opened here`}
        title={`Copy ${track.name}'s choices to ${next.name} for everyone; anyone ${next.name} doesn't invite or you don't decide there is left out`}
        onClick={() => copyTrack(track.id, next.id)}
        className={cn(
          "rounded-md border px-2 py-0.5 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50",
          active && "border-amber-500/60 bg-amber-500/15 text-amber-700 dark:text-amber-300",
        )}
      >
        {label}
      </button>
    );
  }

  /** One "All" button: everyone the leader decides on `track` set to `choice`. */
  function allButton({
    track,
    choice,
    label = "All",
  }: {
    track: { id: string; name: string };
    choice: { id: LeaderChoice; label: string };
    label?: string;
  }) {
    const picked = [...below].reverse().find((b) => b.trackId === track.id && b.under === root && !!b.unselected === unselected)?.choice;
    return (
      <button
        type="button"
        disabled={locked}
        aria-pressed={picked === choice.id}
        aria-label={`Set everyone${tracks.length > 1 ? ` on ${track.name}` : ""} to ${choice.label}`}
        onClick={() => chooseBelow(root, [], track.id, choice.id, unselected)}
        className={cn(
          "rounded-md border px-2 py-0.5 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50",
          picked === choice.id && "border-amber-500/60 bg-amber-500/15 text-amber-700 dark:text-amber-300",
        )}
      >
        {label}
      </button>
    );
  }

  return (
    <TooltipProvider>
      <div ref={frame} className="space-y-5">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{summary.eventName}</h1>
          <p className="text-sm text-muted-foreground">
            {"invited" in summary
              ? `${summary.invited} in your org invited`
              : pendingCount === 0
                ? `Everyone in ${onBehalfOf ? "their" : "your"} org is decided`
                : `${pendingCount} ${pendingCount === 1 ? "person" : "people"} in ${onBehalfOf ? "their" : "your"} org to decide`}
            {" · "}
            {summary.leader.fullName}
            {onBehalfOf && " · choosing using their list"}
          </p>
        </div>

        {error && (
          <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-2.5 text-sm text-destructive">
            {error}
          </p>
        )}

        <div>
          {/* Save and the column labels stay in view however far down the org a leader scrolls. */}
          {(!viewOnly || wide) && (
            <div className="sticky top-14 z-30 rounded-t-2xl border bg-card">
              {!viewOnly && (
                <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 sm:px-5">
                  <label className="flex items-center gap-2.5 text-sm font-medium">
                    Unselected only
                    <PillSwitch
                      label={unselected ? "On" : "Off"}
                      on={unselected}
                      onChange={(on) => {
                        setUnselected(on);
                        reloadAll(on);
                      }}
                    />
                  </label>
                  <div className="flex items-center gap-2">
                    <Button type="button" variant="outline" disabled={changes === 0 || saving} onClick={() => void revert()}>
                      <Undo2 />
                      Revert
                    </Button>
                    <Button type="button" variant="brand" disabled={changes === 0 || saving || locked} onClick={() => void save()}>
                      {saving ? <Loader2 className="animate-spin" /> : <Save />}
                      Save{changes > 0 && ` (${changes})`}
                    </Button>
                  </div>
                </div>
              )}
              {wide && (
                <div
                  className="relative grid items-end gap-3 px-5 py-2.5 text-xs font-medium text-muted-foreground"
                  style={{ gridTemplateColumns: columns }}
                >
                  <TrackDividers count={tracks.length} />
                  <span>{summary.leader.fullName}&apos;s org</span>
                  {tracks.map((t) => (
                    <div key={t.id} className="grid gap-1">
                      {tracks.length > 1 && (
                        <div className="flex items-center justify-center gap-2">
                          <span className="truncate text-foreground">{t.name}</span>
                          {copyButton(t, "Copy all →")}
                        </div>
                      )}
                      <div className="grid grid-cols-3 text-center">
                        {CHOICES.map((c) => (
                          <span key={c.id}>{c.label}</span>
                        ))}
                      </div>
                    </div>
                  ))}
                  {!viewOnly && <span className="self-center">Everyone</span>}
                  {!viewOnly &&
                    tracks.map((t) => (
                      <div key={t.id} className="grid grid-cols-3 justify-items-center">
                        {CHOICES.map((c) => (
                          <Fragment key={c.id}>{allButton({ track: t, choice: c })}</Fragment>
                        ))}
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}
          <div className={cn("relative border bg-card shadow-sm", viewOnly && !wide ? "rounded-2xl" : "rounded-b-2xl border-t-0")}>
            {wide && <TrackDividers count={tracks.length} />}
            {!wide && !viewOnly && (
              <div className="space-y-2 border-b px-3 py-2.5">
                <div className="text-xs font-medium text-muted-foreground">Set everyone</div>
                {tracks.map((t) => (
                  <div key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    {tracks.length > 1 && <span className="w-16 shrink-0 truncate text-xs font-medium">{t.name}</span>}
                    <div className="flex flex-wrap gap-1.5">
                      {CHOICES.map((c) => (
                        <Fragment key={c.id}>{allButton({ track: t, choice: c, label: c.label })}</Fragment>
                      ))}
                      {copyButton(t, "Copy all →")}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <div>
              {rootLevel && rootLevel.rows.length === 0 && !rootLevel.loading ? (
                <div className="px-3 py-8 text-center text-sm text-muted-foreground sm:px-5">
                  {unselected ? "Nobody in your org is waiting on you." : "Nobody reports to you."}
                </div>
              ) : (
                renderLevel(root, 0, [root])
              )}
            </div>
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
}

/** Each track's column is 13.5rem wide, with the rows' 0.75rem gap between columns and 1.25rem padding at the right. */
const TRACK_REM = 13.5;
const NAME_REM = 14;
const GAP_REM = 0.75;
const PAD_REM = 1.25;

/** A vertical line between each two tracks' columns, the full height of what it sits in, which must be `relative`. */
function TrackDividers({ count }: { count: number }) {
  return Array.from({ length: count - 1 }, (_, i) => {
    // From the right edge to the middle of the gap before the (i + 1)th track from the right.
    const after = i + 1;
    const right = PAD_REM + after * TRACK_REM + (after - 1) * GAP_REM + GAP_REM / 2;
    return <span key={i} aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-border" style={{ right: `${right}rem` }} />;
  });
}

function LoadingRow({ depth, columns, wide }: { depth: number; columns: string; wide: boolean }) {
  return (
    <div
      className="grid px-3 py-2.5 sm:px-5"
      style={{ gridTemplateColumns: columns, paddingLeft: `${(wide ? 1.25 : 0.75) + depth * (wide ? 1.5 : 1)}rem` }}
    >
      <Loader2 className="size-4 animate-spin text-muted-foreground" />
    </div>
  );
}

function PersonRow({
  row,
  depth,
  columns,
  wide,
  path,
  tracks,
  open,
  locked,
  viewOnly,
  unselected,
  resolve,
  onToggle,
  onChoose,
  onChooseBelow,
}: {
  row: LeaderOrgRow;
  depth: number;
  columns: string;
  /** Whether the tracks sit in columns beside the name, or under it. */
  wide: boolean;
  /** Everyone above them, from the leader down. */
  path: string[];
  tracks: { id: string; name: string }[];
  open: boolean;
  locked: boolean;
  /** Team Details: nothing here is anyone's to choose, so nothing says why not. */
  viewOnly: boolean;
  /** Only people still waiting are listed: a leader shown just to reach them has nothing left to choose. */
  unselected: boolean;
  /** What the row shows on a track, and whether that is changed here. */
  resolve: (row: LeaderOrgRow, trackId: string, path: string[]) => { value: LeaderChoice | null; changed: boolean };
  onToggle: () => void;
  onChoose: (row: LeaderOrgRow, slot: LeaderSlot, choice: LeaderChoice, path: string[]) => void;
  onChooseBelow: (under: string, path: string[], trackId: string, choice: LeaderChoice) => void;
}) {
  // Only tracks where setting the whole team reaches someone: not a nearer leader's branch, nor anyone uninvited.
  const teamTracks = tracks.filter((t) => row.slots.find((s) => s.trackId === t.id)?.decidesBelow);
  return (
    <div className={cn("grid items-center gap-3 px-3 py-2 sm:px-5", !wide && "gap-y-1.5")} style={{ gridTemplateColumns: columns }}>
      <div className="flex min-w-0 items-center gap-1.5" style={{ paddingLeft: `${depth * (wide ? 1.5 : 1)}rem` }}>
        {row.reports > 0 ? (
          <button
            type="button"
            aria-expanded={open}
            aria-label={`${open ? "Fold" : "Open"} ${row.fullName}'s team`}
            onClick={onToggle}
            className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <ChevronRight className={cn("size-4 transition-transform", open && "rotate-90")} />
          </button>
        ) : (
          <span className="w-5 shrink-0" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="truncate text-sm font-medium">{row.fullName}</span>
          </div>
          {row.title && <div className="truncate text-xs text-muted-foreground">{row.title}</div>}
        </div>
        {/* Beside the choices, where it is seen: it sets everyone below them at once. */}
        {row.reports > 0 && teamTracks.length > 0 && !locked && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="inline-flex shrink-0 items-center gap-0.5 rounded-md border px-2 py-0.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
              >
                Set team
                <ChevronDown className="size-3" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {teamTracks.map((t, i) => (
                <Fragment key={t.id}>
                  {i > 0 && <DropdownMenuSeparator />}
                  <DropdownMenuLabel>
                    Everyone below {row.fullName.split(" ")[0]}
                    {tracks.length > 1 && ` · ${t.name}`}
                  </DropdownMenuLabel>
                  {CHOICES.map((c) => (
                    <DropdownMenuItem key={c.id} onSelect={() => onChooseBelow(row.email, path, t.id, c.id)}>
                      {c.label}
                    </DropdownMenuItem>
                  ))}
                </Fragment>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {row.slots.map((slot) => {
        // Not invited to this track: nothing to choose, so the cell stays empty.
        if (unselected && row.reports > 0 && (slot.choice ?? slot.rule) !== null) return wide ? <span key={slot.trackId} /> : null;
        if (!slot.invited) return wide ? <span key={slot.trackId} aria-label="Not invited" /> : null;
        const readOnly = locked || !slot.decides || row.setByStaff;
        // A pick of their own, a copy onto the track or everyone below someone above them reaches them only where this leader may choose for them.
        const { value: shown, changed } = resolve(row, slot.trackId, path);
        // Why the choices are greyed out, shown on hover.
        const why =
          !readOnly || viewOnly
            ? null
            : slot.leads
              ? "A leader on this track, so required on it."
              : row.setByStaff
                ? "Set by event staff, so it can't be changed here."
                : !slot.decides
                  ? slot.decidedBy
                    ? `${slot.decidedBy} decides for them.`
                    : "Not yours to decide."
                  : "This event is complete, so choices can no longer change.";
        const radio = (c: { id: LeaderChoice; label: string }) => (
          <input
            key={c.id}
            type="radio"
            name={keyOf(slot.trackId, row.email)}
            aria-label={c.label}
            checked={shown === c.id}
            disabled={readOnly}
            onChange={() => onChoose(row, slot, c.id, path)}
            className={cn(
              // A greyed-out choice lets the pointer through, so hovering it reaches the popup saying why.
              "size-4 cursor-pointer accent-primary disabled:pointer-events-none disabled:opacity-50",
              changed && "accent-amber-500",
            )}
          />
        );
        // A choice that can't change shows only what was picked; the column of each choice still holds its place.
        const hidden = (c: { id: LeaderChoice }) => readOnly && shown !== c.id;
        const group = wide ? (
          <div role="radiogroup" aria-label={`${row.fullName}`} className="grid grid-cols-3 justify-items-center">
            {CHOICES.map((c) => (hidden(c) ? <span key={c.id} /> : radio(c)))}
          </div>
        ) : (
          // Under the name, each track on its own line with its choices spelled out beside their buttons.
          <div
            role="radiogroup"
            aria-label={`${row.fullName}${tracks.length > 1 ? ` on ${tracks.find((t) => t.id === slot.trackId)?.name}` : ""}`}
            className="flex flex-wrap items-center gap-x-4 gap-y-1"
            style={{ paddingLeft: `${depth + 1.75}rem` }}
          >
            {tracks.length > 1 && (
              <span className="w-16 shrink-0 truncate text-xs font-medium text-muted-foreground">
                {tracks.find((t) => t.id === slot.trackId)?.name}
              </span>
            )}
            {CHOICES.filter((c) => !hidden(c)).map((c) => (
              <label key={c.id} className="flex items-center gap-1.5 py-1 text-xs">
                {radio(c)}
                {c.label}
              </label>
            ))}
          </div>
        );
        if (!why) return <Fragment key={slot.trackId}>{group}</Fragment>;
        return (
          <Tooltip key={slot.trackId}>
            <TooltipTrigger asChild>{group}</TooltipTrigger>
            <TooltipContent>{why}</TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}
