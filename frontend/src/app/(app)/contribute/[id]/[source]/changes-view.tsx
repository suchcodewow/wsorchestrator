"use client";

/**
 * One source's changes, a card each: the official item it was made inside,
 * greyed, what it is and what it is made of, and the choice of what becomes
 * of it. While a kept change's recipe is being prepared the page refreshes
 * itself.
 */

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { ChevronDown, Loader2, Lock, TriangleAlert } from "lucide-react";
import { Pager } from "@/components/data-table";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { CHANGE_CHOICE_LABELS, type ChangeChoice, type ChangeType } from "@/db/schema";
import type { ChangeItem, ChangeRow } from "@/lib/contribute/captures";
import { riseChild, staggerParent } from "@/lib/motion";
import type { Page } from "@/lib/paging";
import { cn } from "@/lib/utils";

const REFRESH_MS = 5_000;

/** The choices in the order a card offers them; Ignore, the default, last. */
const CHOICES: ChangeChoice[] = ["recommend", "my_content", "ignore"];

const TYPE_LABELS: Record<ChangeType, string> = { added: "Added", changed: "Changed", removed: "Removed" };

const TYPE_STYLES: Record<ChangeType, string> = {
  added: "bg-emerald-100 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300",
  changed: "bg-amber-100 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300",
  removed: "bg-red-100 text-red-700 dark:bg-red-400/15 dark:text-red-300",
};

/** PATCH /api/contribute/changes/{id} refusals worth more than a status code. */
const CHOICE_ERRORS: Record<string, string> = {
  removal_only_recommend: "A removal can only be recommended.",
  not_found: "This change is no longer there. Reload the page.",
};

export function ChangesView({ page }: { page: Page<ChangeRow> }) {
  const router = useRouter();
  const preparing = page.rows.some((c) => c.recipeStatus === "preparing");

  useEffect(() => {
    if (!preparing) return;
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [preparing, router]);

  if (page.rows.length === 0 && page.page === 1) {
    return <p className="text-sm text-muted-foreground">No changes here.</p>;
  }

  return (
    <TooltipProvider>
      <motion.div variants={staggerParent(0.04)} initial="hidden" animate="show" className="space-y-4">
        {page.rows.map((change) => (
          <motion.div key={change.id} variants={riseChild}>
            <ChangeCard change={change} onSaved={() => router.refresh()} />
          </motion.div>
        ))}
        <Pager page={page} noun="changes" />
      </motion.div>
    </TooltipProvider>
  );
}

function ChangeCard({ change, onSaved }: { change: ChangeRow; onSaved: () => void }) {
  const [current, setCurrent] = useState(change);
  const [shown, setShown] = useState(change);
  if (change !== shown) {
    setShown(change);
    setCurrent(change);
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function choose(choice: ChangeChoice) {
    if (choice === current.choice || busy) return;
    const before = current;
    setCurrent({ ...current, choice, recipeStatus: choice === "my_content" ? "preparing" : null, recipeError: null });
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/contribute/changes/${change.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ choice }),
      });
      const body = (await res.json().catch(() => null)) as { change?: ChangeRow; error?: string } | null;
      if (!res.ok || !body?.change) {
        setCurrent(before);
        setError(CHOICE_ERRORS[body?.error ?? ""] ?? `Could not save (${res.status}).`);
        return;
      }
      setCurrent(body.change);
      onSaved();
    } catch {
      setCurrent(before);
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="divide-y overflow-hidden rounded-2xl border bg-card shadow-sm">
      {current.officialParent && (
        <p className="flex items-center gap-2 bg-muted/40 px-5 py-2 text-xs text-muted-foreground">
          <Lock className="size-3.5 shrink-0" />
          <span className="truncate">Official: {current.officialParent.name}</span>
        </p>
      )}

      <div className="space-y-1 px-5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="min-w-0 text-base font-medium">{current.title}</h2>
          <span className={cn("rounded-full px-2 py-px text-xs font-medium", TYPE_STYLES[current.changeType])}>
            {TYPE_LABELS[current.changeType]}
          </span>
          {!current.present && (
            <span className="rounded-full bg-muted px-2 py-px text-xs text-muted-foreground">No longer in the workshop</span>
          )}
        </div>
        {current.summary && <p className="text-sm text-muted-foreground">{current.summary}</p>}
      </div>

      {current.items.map((item) => (
        <ItemRow key={`${item.type}:${item.key}`} item={item} />
      ))}

      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5">
        <ChoicePicker change={current} busy={busy} onChoose={(c) => void choose(c)} />
        <RecipeState change={current} />
      </div>
      {error && <p className="px-5 py-2 text-xs text-destructive">{error}</p>}
    </div>
  );
}

/** One piece of a change: its name and kind, and its configuration on request. */
function ItemRow({ item }: { item: ChangeItem }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="px-5 py-2.5 text-sm">
      <div className="flex items-center justify-between gap-3">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="truncate">{item.name}</span>
          <span className="shrink-0 font-mono text-xs text-muted-foreground">{item.kind}</span>
        </span>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-xs text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:text-foreground"
        >
          {open ? "Hide configuration" : "Show configuration"}
          <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} />
        </button>
      </div>
      {open && (
        <div className="mt-2 grid gap-2">
          {item.type === "changed" && item.before !== undefined && <Config label="Before" value={item.before} />}
          <Config label={item.type === "changed" ? "After" : item.type === "removed" ? "As it was" : undefined} value={item.body} />
        </div>
      )}
    </div>
  );
}

function Config({ label, value }: { label?: string; value: unknown }) {
  return (
    <div className="grid gap-1">
      {label && <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</span>}
      <pre className="max-h-80 overflow-auto rounded-lg bg-muted/40 p-3 font-mono text-xs leading-relaxed">
        {JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}

/** Recommend, keep or ignore: a removal can only be recommended, since there is nothing of it to build. */
function ChoicePicker({ change, busy, onChoose }: { change: ChangeRow; busy: boolean; onChoose: (choice: ChangeChoice) => void }) {
  return (
    <div
      role="radiogroup"
      aria-label="What to do with this change"
      className="flex flex-wrap items-center gap-0.5 rounded-lg bg-muted p-0.5"
    >
      {CHOICES.map((choice) => {
        const blocked = choice === "my_content" && change.changeType === "removed";
        const button = (
          <button
            key={choice}
            type="button"
            role="radio"
            aria-checked={change.choice === choice}
            disabled={blocked || busy}
            onClick={() => onChoose(choice)}
            className={cn(
              "cursor-pointer rounded-md px-3 py-1 text-xs text-muted-foreground transition-colors enabled:hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50",
              change.choice === choice && "bg-background font-medium text-foreground shadow-sm",
            )}
          >
            {CHANGE_CHOICE_LABELS[choice]}
          </button>
        );
        if (!blocked) return button;
        return (
          <Tooltip key={choice}>
            <TooltipTrigger asChild>
              <span tabIndex={0} className="rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
                {button}
              </span>
            </TooltipTrigger>
            <TooltipContent>A removal can only be recommended</TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}

/** Where a kept change's recipe stands; nothing once it is ready. */
function RecipeState({ change }: { change: ChangeRow }) {
  if (change.choice !== "my_content") return null;
  if (change.recipeStatus === "preparing") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 className="size-3.5 animate-spin" />
        Preparing
      </span>
    );
  }
  if (change.recipeStatus === "failed") {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span tabIndex={0} className="inline-flex items-center gap-1.5 text-xs text-destructive outline-none">
            <TriangleAlert className="size-3.5" />
            Could not prepare
          </span>
        </TooltipTrigger>
        <TooltipContent>{change.recipeError ?? "The recipe could not be prepared."}</TooltipContent>
      </Tooltip>
    );
  }
  return null;
}
