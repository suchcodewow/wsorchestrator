"use client";

/**
 * A leader's org chart from them down, with Required, Optional and No for each
 * person on each track they decide on. Managers start folded and open one
 * level at a time, as far down as the org goes. Unselected only, as it starts,
 * shows only those still to decide and the managers above them. Choices are
 * held here until Save, which stays in view at the top while scrolling.
 */

import { Fragment, useEffect, useMemo, useState } from "react";
import { ChevronRight, Loader2, Save } from "lucide-react";
import type { LeaderChoice } from "@/db/schema";
import { PillSwitch } from "@/components/pill-switch";
import { Button } from "@/components/ui/button";
import { noticeDialog } from "@/components/ui/confirm";
import type { LeaderOrgRow, LeaderSlot, LeaderSummary } from "@/lib/events/leader-choice";
import type { Page } from "@/lib/paging";
import { cn } from "@/lib/utils";

const CHOICES: { id: LeaderChoice; label: string }[] = [
  { id: "required", label: "Required" },
  { id: "optional", label: "Optional" },
  { id: "no", label: "No" },
];

/** One manager's direct reports as loaded so far. */
type Level = { rows: LeaderOrgRow[]; page: number; hasMore: boolean; loading: boolean };

const keyOf = (trackId: string, email: string) => `${trackId} ${email}`;

/** What a slot shows before any change here: the saved choice, else where the rules put them; Ignored reads as No. */
const savedOf = (slot: LeaderSlot): LeaderChoice | null => slot.choice ?? (slot.rule === "ignored" ? "no" : slot.rule);

export function LeaderChoiceView({ summary, initial }: { summary: LeaderSummary; initial: Page<LeaderOrgRow> }) {
  const root = summary.leader.email;
  const locked = summary.status !== "active";
  const [unselected, setUnselected] = useState(true);
  const [pendingCount, setPendingCount] = useState(summary.pending);
  const [levels, setLevels] = useState<Map<string, Level>>(
    () => new Map([[root, { rows: initial.rows, page: initial.page, hasMore: initial.hasMore, loading: false }]]),
  );
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [edits, setEdits] = useState<Map<string, { email: string; trackId: string; choice: LeaderChoice }>>(new Map());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Loads one page of `under`'s direct reports, the first replacing what was there. */
  async function load(under: string, page: number, onlyUnselected = unselected) {
    setLevels((m) => new Map(m).set(under, { ...(m.get(under) ?? { rows: [], page: 1, hasMore: false }), loading: true }));
    try {
      const params = new URLSearchParams({ under, unselected: onlyUnselected ? "1" : "0", page: String(page) });
      const res = await fetch(`/api/events/${summary.eventId}/leader-choice?${params}`);
      const body = res.ok ? ((await res.json()) as { people: LeaderOrgRow[]; page: number; hasMore: boolean; pending: number }) : null;
      if (!body) throw new Error(String(res.status));
      setPendingCount(body.pending);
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
    for (const under of [root, ...open]) void load(under, 1, onlyUnselected);
  }

  // Leaving with choices not saved asks first.
  useEffect(() => {
    if (edits.size === 0) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [edits.size]);

  function choose(row: LeaderOrgRow, slot: LeaderSlot, choice: LeaderChoice) {
    const key = keyOf(slot.trackId, row.email);
    setEdits((m) => {
      const next = new Map(m);
      // Back to what was saved is no change at all.
      if (slot.choice === choice) next.delete(key);
      else next.set(key, { email: row.email, trackId: slot.trackId, choice });
      return next;
    });
  }

  function toggle(email: string) {
    if (!open.has(email) && !levels.has(email)) void load(email, 1);
    setOpen((s) => {
      const next = new Set(s);
      if (next.has(email)) next.delete(email);
      else next.add(email);
      return next;
    });
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/events/${summary.eventId}/leader-choice`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ choices: [...edits.values()] }),
      });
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
      setPendingCount(body.pending);
      reloadAll(unselected);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setSaving(false);
    }
  }

  const tracks = summary.tracks;
  const columns = useMemo(() => `minmax(14rem,1fr) repeat(${tracks.length}, 13.5rem)`, [tracks.length]);
  const rootLevel = levels.get(root);

  function renderLevel(under: string, depth: number): React.ReactNode {
    const level = levels.get(under);
    if (!level) return <LoadingRow depth={depth} columns={columns} />;
    return (
      <>
        {level.rows.map((row) => (
          <Fragment key={row.email}>
            <PersonRow
              row={row}
              depth={depth}
              columns={columns}
              open={open.has(row.email)}
              locked={locked}
              edits={edits}
              onToggle={() => toggle(row.email)}
              onChoose={choose}
            />
            {open.has(row.email) && row.reports > 0 && renderLevel(row.email, depth + 1)}
          </Fragment>
        ))}
        {level.rows.length === 0 && !level.loading && depth > 0 && (
          <div className="px-5 py-2.5 text-sm text-muted-foreground" style={{ paddingLeft: `${1.25 + depth * 1.5}rem` }}>
            {unselected ? "Nobody here is waiting on you." : "Nobody reports to them."}
          </div>
        )}
        {level.hasMore && (
          <div className="px-5 py-2" style={{ paddingLeft: `${1.25 + depth * 1.5}rem` }}>
            <Button type="button" variant="ghost" size="sm" disabled={level.loading} onClick={() => void load(under, level.page + 1)}>
              {level.loading && <Loader2 className="animate-spin" />}
              Show more
            </Button>
          </div>
        )}
        {level.loading && level.rows.length === 0 && <LoadingRow depth={depth} columns={columns} />}
      </>
    );
  }

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{summary.eventName}</h1>
        <p className="text-sm text-muted-foreground">
          {pendingCount === 0
            ? "Everyone in your org is decided"
            : `${pendingCount} ${pendingCount === 1 ? "person" : "people"} in your org to decide`}
          {" · "}
          {summary.leader.fullName}
        </p>
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-2.5 text-sm text-destructive">
          {error}
        </p>
      )}

      <div>
        {/* Save and the column labels stay in view however far down the org a leader scrolls. */}
        <div className="sticky top-14 z-30 bg-background">
          <div className="flex flex-wrap items-center justify-between gap-3 py-2">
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
            <Button type="button" variant="brand" disabled={edits.size === 0 || saving || locked} onClick={() => void save()}>
              {saving ? <Loader2 className="animate-spin" /> : <Save />}
              Save{edits.size > 0 && ` (${edits.size})`}
            </Button>
          </div>
          <div
            className="grid items-end gap-3 rounded-t-2xl border bg-card px-5 py-2.5 text-xs font-medium text-muted-foreground"
            style={{ gridTemplateColumns: columns }}
          >
            <span>{summary.leader.fullName}&apos;s org</span>
            {tracks.map((t) => (
              <div key={t.id} className="grid gap-1">
                {tracks.length > 1 && <span className="truncate text-foreground">{t.name}</span>}
                <div className="grid grid-cols-3 text-center">
                  {CHOICES.map((c) => (
                    <span key={c.id}>{c.label}</span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="rounded-b-2xl border border-t-0 bg-card shadow-sm">
          <div className="divide-y">
            {rootLevel && rootLevel.rows.length === 0 && !rootLevel.loading ? (
              <div className="px-5 py-8 text-center text-sm text-muted-foreground">
                {unselected ? "Nobody in your org is waiting on you." : "Nobody reports to you."}
              </div>
            ) : (
              renderLevel(root, 0)
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function LoadingRow({ depth, columns }: { depth: number; columns: string }) {
  return (
    <div className="grid px-5 py-2.5" style={{ gridTemplateColumns: columns, paddingLeft: `${1.25 + depth * 1.5}rem` }}>
      <Loader2 className="size-4 animate-spin text-muted-foreground" />
    </div>
  );
}

function PersonRow({
  row,
  depth,
  columns,
  open,
  locked,
  edits,
  onToggle,
  onChoose,
}: {
  row: LeaderOrgRow;
  depth: number;
  columns: string;
  open: boolean;
  locked: boolean;
  edits: Map<string, { choice: LeaderChoice }>;
  onToggle: () => void;
  onChoose: (row: LeaderOrgRow, slot: LeaderSlot, choice: LeaderChoice) => void;
}) {
  return (
    <div className="grid items-center gap-3 px-5 py-2" style={{ gridTemplateColumns: columns }}>
      <div className="flex min-w-0 items-center gap-1.5" style={{ paddingLeft: `${depth * 1.5}rem` }}>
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
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">{row.fullName}</span>
            {row.pendingBelow > 0 && (
              <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-700 tabular-nums dark:text-amber-300">
                {row.pendingBelow} to decide
              </span>
            )}
          </div>
          {row.title && <div className="truncate text-xs text-muted-foreground">{row.title}</div>}
        </div>
      </div>
      {row.slots.map((slot) => {
        const edit = edits.get(keyOf(slot.trackId, row.email));
        const shown = edit?.choice ?? savedOf(slot);
        const byRules = !edit && slot.choice === null && slot.rule !== null;
        const readOnly = locked || !slot.decides || row.setByStaff;
        const why = row.setByStaff ? "Set by event staff" : !slot.decides && slot.decidedBy ? `${slot.decidedBy} decides` : null;
        return (
          <div key={slot.trackId} className="grid gap-0.5">
            <div role="radiogroup" aria-label={`${row.fullName}`} className="grid grid-cols-3 justify-items-center">
              {CHOICES.map((c) => (
                <input
                  key={c.id}
                  type="radio"
                  name={keyOf(slot.trackId, row.email)}
                  aria-label={c.label}
                  checked={shown === c.id}
                  disabled={readOnly}
                  onChange={() => onChoose(row, slot, c.id)}
                  className={cn(
                    "size-4 cursor-pointer accent-primary disabled:cursor-default disabled:opacity-50",
                    edit && "accent-amber-500",
                  )}
                />
              ))}
            </div>
            {(why || byRules) && (
              <span className="truncate text-center text-[0.7rem] text-muted-foreground" title={why ?? undefined}>
                {why ?? "By the event's rules"}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
