"use client";

/**
 * A card per workshop with changes kept from it: its name, which can be
 * changed, the workshop it came from, whether new workshops may build it in,
 * and the kept changes with where each one's recipe stands. While any recipe
 * is still being prepared the page refreshes itself.
 */

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { Check, Loader2, Pencil, TriangleAlert, X } from "lucide-react";
import { Pager } from "@/components/data-table";
import { PillSwitch } from "@/components/pill-switch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { CAPTURE_SOURCE_LABELS, CONTRIBUTION_LIMITS } from "@/db/schema";
import type { KeptChange, MyContentCard } from "@/lib/contribute/captures";
import { riseChild, staggerParent } from "@/lib/motion";
import type { Page } from "@/lib/paging";

const REFRESH_MS = 5_000;

export function MyContentView({ page }: { page: Page<MyContentCard> }) {
  const router = useRouter();
  const preparing = page.rows.some((card) => card.changes.some((c) => c.recipeStatus === "preparing"));

  useEffect(() => {
    if (!preparing) return;
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [preparing, router]);

  if (page.rows.length === 0 && page.page === 1) {
    return <p className="text-sm text-muted-foreground">Nothing kept as My Content yet.</p>;
  }

  return (
    <TooltipProvider>
      <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-4">
        {page.rows.map((card) => (
          <motion.div key={card.id} variants={riseChild}>
            <ContentCard card={card} onSaved={() => router.refresh()} />
          </motion.div>
        ))}
        <Pager page={page} noun="cards" />
      </motion.div>
    </TooltipProvider>
  );
}

/** PATCH /api/contribute/captures/{id}; the message to show, or null when it saved. */
async function save(id: string, body: { myContentName?: string | null; myContentEnabled?: boolean }): Promise<string | null> {
  try {
    const res = await fetch(`/api/contribute/captures/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) return null;
    const answer = (await res.json().catch(() => null)) as { error?: string } | null;
    return answer?.error === "invalid_name"
      ? `At most ${CONTRIBUTION_LIMITS.myContentName} characters.`
      : `Could not save (${res.status}).`;
  } catch {
    return "Could not reach the server.";
  }
}

function ContentCard({ card, onSaved }: { card: MyContentCard; onSaved: () => void }) {
  const [enabled, setEnabled] = useState(card.enabled);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(card.myContentName ?? card.workshopName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function rename() {
    setBusy(true);
    const problem = await save(card.id, { myContentName: draft });
    setBusy(false);
    setError(problem);
    if (problem) return;
    setEditing(false);
    onSaved();
  }

  async function toggle(on: boolean) {
    setEnabled(on);
    const problem = await save(card.id, { myContentEnabled: on });
    setError(problem);
    if (problem) setEnabled(!on);
    else onSaved();
  }

  const hidden = card.keptCount - card.changes.length;

  return (
    <div className="divide-y overflow-hidden rounded-2xl border bg-card shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
        <div className="min-w-0 flex-1">
          {editing ? (
            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void rename();
              }}
            >
              <Input
                aria-label="My Content name"
                value={draft}
                maxLength={CONTRIBUTION_LIMITS.myContentName}
                autoFocus
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setEditing(false);
                    setDraft(card.myContentName ?? card.workshopName);
                  }
                }}
                className="h-8 max-w-sm"
              />
              <Button type="submit" size="icon" variant="ghost" aria-label="Save name" disabled={busy}>
                {busy ? <Loader2 className="animate-spin" /> : <Check />}
              </Button>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label="Cancel"
                onClick={() => {
                  setEditing(false);
                  setDraft(card.myContentName ?? card.workshopName);
                }}
              >
                <X />
              </Button>
            </form>
          ) : (
            <div className="flex items-center gap-1">
              <h2 className="truncate text-base font-medium">{card.name}</h2>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Rename"
                    className="size-7 text-muted-foreground"
                    onClick={() => setEditing(true)}
                  >
                    <Pencil className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Rename</TooltipContent>
              </Tooltip>
            </div>
          )}
          <p className="truncate text-xs text-muted-foreground">From {card.workshopName}</p>
          {error && <p className="text-xs text-destructive">{error}</p>}
        </div>
        <PillSwitch label="Enabled for new workshops" on={enabled} onChange={(on) => void toggle(on)} />
      </div>

      {card.changes.map((change) => (
        <KeptRow key={change.id} change={change} />
      ))}
      {hidden > 0 && <p className="px-5 py-2.5 text-xs text-muted-foreground">and {hidden.toLocaleString()} more</p>}
    </div>
  );
}

function KeptRow({ change }: { change: KeptChange }) {
  return (
    <div className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
      <span className="flex min-w-0 items-baseline gap-2">
        <span className="truncate">{change.title}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{CAPTURE_SOURCE_LABELS[change.source]}</span>
      </span>
      {change.recipeStatus === "preparing" && (
        <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          Preparing
        </span>
      )}
      {change.recipeStatus === "failed" && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span tabIndex={0} className="inline-flex shrink-0 items-center gap-1.5 text-xs text-destructive outline-none">
              <TriangleAlert className="size-3.5" />
              Could not prepare
            </span>
          </TooltipTrigger>
          <TooltipContent>{change.recipeError ?? "The recipe could not be prepared."}</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}
