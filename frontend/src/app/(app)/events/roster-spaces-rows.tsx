"use client";

/**
 * The rule groups in each of a track's three spaces, Required, Optional and Ignored. Folded, as it starts, it is
 * one line naming each space with how many groups it has; opened, a row each: each group removed with its X, and
 * added from the groups none of the track's spaces has yet. A group is in one space of a track at most.
 */

import { useState } from "react";
import { ChevronRight, Plus, X } from "lucide-react";
import { EVENT_LIMITS, ROSTER_SPACES, type RosterSpace } from "@/db/schema";
import { cn } from "@/lib/utils";

export type RosterSpaceDraft = Record<RosterSpace, string[]>;

export const EMPTY_SPACES: RosterSpaceDraft = { required: [], optional: [], ignored: [] };

export const SPACE_LABELS: Record<RosterSpace, string> = { required: "Required", optional: "Optional", ignored: "Ignored" };

/** A small select that sits in a row. */
const ROW_SELECT =
  "h-8 rounded-md border bg-field px-2 text-sm text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50";

/** The same select drawn as a round plus button: its own text is hidden, its options are not. */
const PLUS_SELECT =
  "size-7 cursor-pointer appearance-none rounded-full border bg-field text-transparent outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default disabled:opacity-50";

export function RosterSpacesRows({
  idPrefix,
  ruleGroups,
  value,
  onChange,
}: {
  /** Tells one track's controls from another's. */
  idPrefix: string;
  ruleGroups: { id: string; name: string }[];
  value: RosterSpaceDraft;
  onChange: (next: RosterSpaceDraft) => void;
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
        aria-controls={`${idPrefix}-spaces`}
        onClick={() => setOpen((o) => !o)}
        className="flex w-fit items-center gap-1.5 rounded-md text-sm text-muted-foreground hover:text-foreground"
      >
        <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
        {ROSTER_SPACES.map((space, i) => (
          <span key={space}>
            {i > 0 && <span className="px-1">·</span>}
            {SPACE_LABELS[space]} <span className="tabular-nums">{value[space].length}</span>
          </span>
        ))}
      </button>

      {open && (
        <div id={`${idPrefix}-spaces`} className="grid gap-1.5 pl-5">
          {ROSTER_SPACES.map((space) => {
            const full = value[space].length >= EVENT_LIMITS.spaceGroups;
            const first = value[space].length === 0;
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
                  <span key={id} className="inline-flex items-center gap-1 rounded-full bg-muted py-0.5 pr-1 pl-2.5 text-xs">
                    {nameOf.get(id) ?? "Removed group"}
                    <button
                      type="button"
                      aria-label={`Remove ${nameOf.get(id) ?? "group"} from ${SPACE_LABELS[space]}`}
                      onClick={() => onChange({ ...value, [space]: value[space].filter((g) => g !== id) })}
                      className="rounded-full p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
                {first ? (
                  <select
                    id={`${idPrefix}-${space}`}
                    aria-label={`Add a rule group to ${SPACE_LABELS[space]}`}
                    value=""
                    disabled={free.length === 0}
                    onChange={(e) => add(e.target.value)}
                    className={ROW_SELECT}
                  >
                    <option value="">Add a rule group</option>
                    {options}
                  </select>
                ) : (
                  <span className="relative inline-flex">
                    <select
                      id={`${idPrefix}-${space}`}
                      aria-label={`Add another rule group to ${SPACE_LABELS[space]}`}
                      title="Add another"
                      value=""
                      disabled={free.length === 0 || full}
                      onChange={(e) => add(e.target.value)}
                      className={PLUS_SELECT}
                    >
                      <option value="" className="text-foreground">
                        Add another
                      </option>
                      {options}
                    </select>
                    <Plus className="pointer-events-none absolute inset-0 m-auto size-3.5 text-muted-foreground" />
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
