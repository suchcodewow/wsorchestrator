"use client";

/**
 * The rule groups in each of a track's three spaces, Required, Optional and Ignored, and its Leader Choice. Folded,
 * as it starts, it is one line naming each with how many it has; opened, a row each: each group or leader removed
 * with its X, groups added from those none of the track's spaces has yet, and leaders found among the employees who
 * manage someone. A group is in one space of a track at most.
 */

import { useState } from "react";
import { ChevronRight, Plus, X } from "lucide-react";
import { EVENT_LIMITS, ROSTER_SPACES, type RosterSpace } from "@/db/schema";
import { EmployeeMatches, useEmployeeSearch } from "@/components/employee-picker";
import { INLINE_SELECT } from "@/components/ui/inline-select";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";

/** A track's Leader Choice as the form holds it. */
export type LeaderDraft = { email: string; name: string | null };

export type RosterSpaceDraft = Record<RosterSpace, string[]>;

export const EMPTY_SPACES: RosterSpaceDraft = { required: [], optional: [], ignored: [] };

export const SPACE_LABELS: Record<RosterSpace, string> = { required: "Required", optional: "Optional", ignored: "Ignored" };

/** What inside the open card keeps its own click rather than closing the card. */
const INTERACTIVE = "button, input, select, a, li, [role='menu'], [role='listbox'], [role='option']";

/** A small select that sits in a row. */
const ROW_SELECT = cn(INLINE_SELECT, "h-8 w-auto bg-transparent px-2 text-muted-foreground");

/** The same select drawn as a round plus button: its own text is hidden, its options are not. */
const PLUS_SELECT =
  "size-6 cursor-pointer appearance-none rounded-full shadow-none focus-visible:shadow-none bg-emerald-500/15 text-transparent outline-none hover:bg-emerald-500/25 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-50";

export function RosterSpacesRows({
  idPrefix,
  ruleGroups,
  value,
  onChange,
  leaders,
  onLeadersChange,
}: {
  /** Tells one track's controls from another's. */
  idPrefix: string;
  ruleGroups: { id: string; name: string }[];
  value: RosterSpaceDraft;
  onChange: (next: RosterSpaceDraft) => void;
  leaders: LeaderDraft[];
  onLeadersChange: (next: LeaderDraft[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const nameOf = new Map(ruleGroups.map((g) => [g.id, g.name]));
  const used = new Set(ROSTER_SPACES.flatMap((s) => value[s]));
  const free = ruleGroups.filter((g) => !used.has(g.id));

  return (
    <div className="grid gap-1.5">
      <button
        type="button"
        aria-expanded={open}
        aria-label="Required, Optional, Ignored and Leader Choice"
        aria-controls={`${idPrefix}-spaces`}
        onClick={() => setOpen((o) => !o)}
        className="flex w-fit items-center gap-1.5 rounded-md text-sm text-muted-foreground hover:text-foreground"
      >
        <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
        {!open && (
          <>
            {ROSTER_SPACES.map((space, i) => (
              <span key={space}>
                {i > 0 && <span className="px-1">·</span>}
                {SPACE_LABELS[space]} <span className="tabular-nums">{value[space].length}</span>
              </span>
            ))}
            <span>
              <span className="px-1">·</span>
              Leader Choice <span className="tabular-nums">{leaders.length}</span>
            </span>
          </>
        )}
      </button>

      {open && (
        <div
          id={`${idPrefix}-spaces`}
          className="grid cursor-pointer gap-1.5 pl-5"
          onClick={(e) => {
            // A click on a control, or in a menu portalled out of this card, is that control's own.
            const t = e.target as HTMLElement;
            if (!e.currentTarget.contains(t) || t.closest(INTERACTIVE)) return;
            setOpen(false);
          }}
        >
          {ROSTER_SPACES.map((space) => {
            const full = value[space].length >= EVENT_LIMITS.spaceGroups;
            const add = (id: string) => id && onChange({ ...value, [space]: [...value[space], id] });
            const options = free.map((g) => (
              <option key={g.id} value={g.id} className="text-foreground">
                {g.name}
              </option>
            ));
            return (
              <div key={space} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
                <span className="w-20 shrink-0 font-medium">{SPACE_LABELS[space]}</span>
                {value[space].map((id) => (
                  <span key={id} className="inline-flex items-center gap-1 py-0.5 pr-1 text-sm">
                    {nameOf.get(id) ?? "Removed group"}
                    <button
                      type="button"
                      aria-label={`Remove ${nameOf.get(id) ?? "group"} from ${SPACE_LABELS[space]}`}
                      onClick={() => onChange({ ...value, [space]: value[space].filter((g) => g !== id) })}
                      className="rounded-full bg-red-500/15 p-0.5 text-red-600 hover:bg-red-500/25 dark:text-red-400"
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
                <span className="relative inline-flex">
                  <Select
                    id={`${idPrefix}-${space}`}
                    aria-label={`Add a rule group to ${SPACE_LABELS[space]}`}
                    title="Add a rule group"
                    value=""
                    disabled={free.length === 0 || full}
                    onChange={(e) => add(e.target.value)}
                    caret={false}
                    className={PLUS_SELECT}
                  >
                    {options}
                  </Select>
                  <Plus className="pointer-events-none absolute inset-0 m-auto size-3.5 text-emerald-600 dark:text-emerald-400" />
                </span>
              </div>
            );
          })}
          <LeadersRow idPrefix={idPrefix} leaders={leaders} onChange={onLeadersChange} />
        </div>
      )}
    </div>
  );
}

/** The Leader Choice row: each leader as a chip, and a field that finds someone who manages people to add. */
function LeadersRow({
  idPrefix,
  leaders,
  onChange,
}: {
  idPrefix: string;
  leaders: LeaderDraft[];
  onChange: (next: LeaderDraft[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const q = query.trim();
  const { matches, clear } = useEmployeeSearch(q, open && q.length > 0, "manager");
  const full = leaders.length >= EVENT_LIMITS.trackLeaders;
  const fresh = matches.filter((m) => !leaders.some((l) => l.email === m.email));

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
      <span className="w-20 shrink-0 font-medium">Leader Choice</span>
      {leaders.map((l) => (
        <span key={l.email} title={l.email} className="inline-flex items-center gap-1 py-0.5 pr-1 text-sm">
          {l.name || l.email}
          <button
            type="button"
            aria-label={`Remove ${l.name || l.email} from Leader Choice`}
            onClick={() => onChange(leaders.filter((x) => x.email !== l.email))}
            className="rounded-full bg-red-500/15 p-0.5 text-red-600 hover:bg-red-500/25 dark:text-red-400"
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
      {!adding && (
        <button
          type="button"
          aria-label="Add a leader to Leader Choice"
          title="Add a leader"
          disabled={full}
          onClick={() => {
            setAdding(true);
            setOpen(true);
          }}
          className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 outline-none hover:bg-emerald-500/25 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-50 dark:text-emerald-400"
        >
          <Plus className="size-3.5" />
        </button>
      )}
      {adding && (
        <span className="relative inline-flex">
          <input
            id={`${idPrefix}-leaders`}
            autoFocus
            aria-label="Add a leader to Leader Choice"
            placeholder="Add a leader"
            value={query}
            disabled={full}
            autoComplete="off"
            spellCheck={false}
            maxLength={200}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => {
              setOpen(false);
              if (!q) setAdding(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault();
              if (e.key === "Escape") setOpen(false);
            }}
            className={cn(ROW_SELECT, "w-44 placeholder:text-muted-foreground")}
          />
          {open && q.length > 0 && (
            <EmployeeMatches
              matches={fresh}
              onChoose={(m) => {
                onChange([...leaders, { email: m.email, name: m.fullName }]);
                setQuery("");
                setAdding(false);
                clear();
              }}
            />
          )}
        </span>
      )}
    </div>
  );
}
