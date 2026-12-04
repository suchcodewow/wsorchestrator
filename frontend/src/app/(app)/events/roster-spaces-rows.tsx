"use client";

/**
 * The rule groups in each of a track's three spaces, Required, Optional and Ignored, a row each: each group removed
 * with its X, and added from the groups none of the track's spaces has yet. A group is in one space of a track at
 * most.
 */

import { X } from "lucide-react";
import { EVENT_LIMITS, ROSTER_SPACES, type RosterSpace } from "@/db/schema";
import { cn } from "@/lib/utils";

export type RosterSpaceDraft = Record<RosterSpace, string[]>;

export const EMPTY_SPACES: RosterSpaceDraft = { required: [], optional: [], ignored: [] };

export const SPACE_LABELS: Record<RosterSpace, string> = { required: "Required", optional: "Optional", ignored: "Ignored" };

/** A small select that sits in a card's row. */
const ROW_SELECT =
  "h-8 rounded-md border bg-field px-2 text-sm text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50";

export function RosterSpacesRows({
  idPrefix,
  ruleGroups,
  value,
  onChange,
  className,
}: {
  /** Tells one track's selects from another's. */
  idPrefix: string;
  ruleGroups: { id: string; name: string }[];
  value: RosterSpaceDraft;
  onChange: (next: RosterSpaceDraft) => void;
  className?: string;
}) {
  const nameOf = new Map(ruleGroups.map((g) => [g.id, g.name]));
  const used = new Set(ROSTER_SPACES.flatMap((s) => value[s]));
  const free = ruleGroups.filter((g) => !used.has(g.id));

  return (
    <>
      {ROSTER_SPACES.map((space) => {
        const full = value[space].length >= EVENT_LIMITS.spaceGroups;
        return (
          <div key={space} className={cn("flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm", className)}>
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
            <select
              id={`${idPrefix}-${space}`}
              aria-label={`Add a rule group to ${SPACE_LABELS[space]}`}
              value=""
              disabled={free.length === 0 || full}
              onChange={(e) => e.target.value && onChange({ ...value, [space]: [...value[space], e.target.value] })}
              className={ROW_SELECT}
            >
              <option value="">{value[space].length === 0 ? "Add a rule group" : "Add another"}</option>
              {free.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>
        );
      })}
    </>
  );
}
