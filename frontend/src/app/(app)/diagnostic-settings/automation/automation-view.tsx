"use client";

/**
 * The Mindtickle modules a Diagnostic placement assigns. One subject at a
 * time; a row per track and a column per level, each cell a list of modules
 * with a button to add another from Mindtickle's published modules.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { confirmDialog } from "@/components/ui/confirm";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PillSwitch } from "@/components/pill-switch";
import { Input } from "@/components/ui/input";
import { MAX_MODULES_PER_CELL, type AutomationModule, type MindtickleModuleOption } from "@/lib/iris/automation-values";
import { LEVEL_LABELS, OPEN_SUBJECT_KEYS, SUBJECTS, TRACKS, TRACK_LABELS, type SubjectKey, type Track } from "@/lib/iris/subjects";
import type { Level } from "@/lib/iris/engine";
import { cn } from "@/lib/utils";

const LEVELS: Level[] = [1, 2, 3];
const SHOWN = 50;

const ERRORS: Record<string, string> = {
  already_added: "That module is already in this cell.",
  cell_full: `A cell holds at most ${MAX_MODULES_PER_CELL} modules.`,
  unknown_module: "Mindtickle no longer lists that module.",
  not_configured: "Mindtickle is not connected on this server.",
  mindtickle_error: "Mindtickle could not be reached.",
};

type Cell = { track: Track; level: Level };

export function AutomationView({ subject, enabled, modules }: { subject: SubjectKey; enabled: boolean; modules: AutomationModule[] }) {
  const router = useRouter();
  const [cell, setCell] = useState<Cell | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function toggle(on: boolean) {
    if (
      on &&
      !(await confirmDialog({
        title: `Assign ${SUBJECTS[subject].short} modules automatically?`,
        description: `From now on, whoever finishes the ${SUBJECTS[subject].short} test is assigned the Mindtickle modules listed for their track and the level they placed at. Tests finished earlier are not assigned.`,
        confirmLabel: "Turn on",
      }))
    )
      return;
    setError(null);
    const res = await fetch("/api/diagnostic/automation/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ subject, enabled: on }),
    });
    if (!res.ok) setError(`It could not be changed (${res.status}).`);
    router.refresh();
  }

  const inCell = (track: Track, level: Level) => modules.filter((m) => m.track === track && m.level === level);

  async function remove(m: AutomationModule) {
    if (
      !(await confirmDialog({
        title: `Remove ${m.moduleName}?`,
        description: "People already assigned it keep it. It is no longer assigned to anyone placed here from now on.",
        confirmLabel: "Remove",
        destructive: true,
      }))
    )
      return;
    setError(null);
    const res = await fetch(`/api/diagnostic/automation/${m.id}`, { method: "DELETE" });
    if (!res.ok && res.status !== 404) setError(`It could not be removed (${res.status}).`);
    router.refresh();
  }

  return (
    <div className="space-y-5">
      <nav aria-label="Subject" className="flex flex-wrap gap-1.5">
        {OPEN_SUBJECT_KEYS.map((key) => (
          <Link
            key={key}
            href={`/diagnostic-settings/automation?subject=${key}`}
            aria-current={key === subject ? "page" : undefined}
            className={cn(
              "rounded-md border px-3 py-1.5 text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
              key === subject ? "border-brand bg-brand/10 font-medium" : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            {SUBJECTS[key].short}
          </Link>
        ))}
      </nav>

      <PillSwitch label="Enabled" on={enabled} onChange={toggle} />

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="overflow-x-auto rounded-2xl border bg-card">
        <table className="w-full min-w-3xl table-fixed text-sm">
          <thead>
            <tr className="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="w-44 px-5 py-2.5 font-medium">Track</th>
              {LEVELS.map((level) => (
                <th key={level} className="px-5 py-2.5 font-medium">
                  {LEVEL_LABELS[level]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {TRACKS.map((track) => (
              <tr key={track} className="align-top">
                <th scope="row" className="px-5 py-3 text-left font-medium">
                  {track}
                  <span className="block text-xs font-normal text-muted-foreground">{TRACK_LABELS[track]}</span>
                </th>
                {LEVELS.map((level) => {
                  const here = inCell(track, level);
                  return (
                    <td key={level} className="px-5 py-3">
                      <ul className="space-y-1.5">
                        {here.map((m) => (
                          <li
                            key={m.id}
                            className="flex items-start justify-between gap-2 rounded-md bg-muted/50 px-2.5 py-1.5"
                            title={m.seriesName}
                          >
                            <span className="min-w-0 wrap-break-word">{m.moduleName}</span>
                            <button
                              type="button"
                              onClick={() => remove(m)}
                              aria-label={`Remove ${m.moduleName}`}
                              className="mt-0.5 shrink-0 cursor-pointer rounded text-muted-foreground outline-none hover:text-destructive focus-visible:ring-[3px] focus-visible:ring-ring/50"
                            >
                              <X className="size-3.5" />
                            </button>
                          </li>
                        ))}
                      </ul>
                      {here.length < MAX_MODULES_PER_CELL && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className={cn("-ml-2", here.length > 0 && "mt-1.5")}
                          onClick={() => setCell({ track, level })}
                        >
                          <Plus /> Add module
                        </Button>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ModulePicker
        key={cell ? `${cell.track}-${cell.level}` : "closed"}
        subject={subject}
        cell={cell}
        taken={cell ? inCell(cell.track, cell.level) : []}
        onClose={() => setCell(null)}
        onAdded={() => {
          setCell(null);
          router.refresh();
        }}
      />
    </div>
  );
}

/** Mindtickle's modules are fetched once, when the first picker opens, and kept for the page's life. */
let loaded: MindtickleModuleOption[] | null = null;

function ModulePicker({
  subject,
  cell,
  taken,
  onClose,
  onAdded,
}: {
  subject: SubjectKey;
  cell: Cell | null;
  taken: AutomationModule[];
  onClose: () => void;
  onAdded: () => void;
}) {
  const [options, setOptions] = useState<MindtickleModuleOption[] | null>(loaded);
  const [failed, setFailed] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!cell || loaded) return;
    let live = true;
    fetch("/api/diagnostic/automation/modules")
      .then(async (res) => {
        const body = (await res.json().catch(() => null)) as { modules?: MindtickleModuleOption[]; error?: string } | null;
        if (!live) return;
        if (res.ok && body?.modules) {
          loaded = body.modules;
          setOptions(body.modules);
        } else setFailed(ERRORS[body?.error ?? ""] ?? `Mindtickle's modules could not be loaded (${res.status}).`);
      })
      .catch(() => live && setFailed("Mindtickle's modules could not be loaded."));
    return () => {
      live = false;
    };
  }, [cell]);

  const takenIds = useMemo(() => new Set(taken.map((m) => m.moduleId)), [taken]);
  const matches = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return (options ?? []).filter((o) => words.every((w) => `${o.moduleName} ${o.seriesName}`.toLowerCase().includes(w)));
  }, [options, search]);

  async function add(option: MindtickleModuleOption) {
    if (!cell) return;
    setAdding(option.moduleId);
    setError(null);
    const res = await fetch("/api/diagnostic/automation", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ subject, track: cell.track, level: cell.level, seriesId: option.seriesId, moduleId: option.moduleId }),
    });
    setAdding(null);
    if (res.ok) return onAdded();
    const body = (await res.json().catch(() => null)) as { error?: string } | null;
    setError(ERRORS[body?.error ?? ""] ?? `It could not be added (${res.status}).`);
  }

  return (
    <Dialog open={cell !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Add a module{cell ? ` — ${SUBJECTS[subject].short}, ${cell.track}, ${LEVEL_LABELS[cell.level]}` : ""}</DialogTitle>
          <DialogDescription className="sr-only">Choose a published Mindtickle module to assign.</DialogDescription>
        </DialogHeader>
        <Input
          autoFocus
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by module or series"
          aria-label="Search modules"
        />
        <DialogBody>
          {failed ? (
            <p className="text-sm text-destructive">{failed}</p>
          ) : !options ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Loading Mindtickle modules…
            </p>
          ) : matches.length === 0 ? (
            <p className="text-sm text-muted-foreground">No module matches.</p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {matches.slice(0, SHOWN).map((o) => (
                <li key={o.moduleId}>
                  <button
                    type="button"
                    disabled={takenIds.has(o.moduleId) || adding !== null}
                    onClick={() => add(o)}
                    className="flex w-full cursor-pointer items-center justify-between gap-3 px-3 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span className="min-w-0">
                      <span className="block wrap-break-word">{o.moduleName}</span>
                      <span className="block text-xs text-muted-foreground">{o.seriesName}</span>
                    </span>
                    {adding === o.moduleId ? (
                      <Loader2 className="size-4 shrink-0 animate-spin" />
                    ) : (
                      takenIds.has(o.moduleId) && <span className="shrink-0 text-xs text-muted-foreground">Added</span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {matches.length > SHOWN && (
            <p className="mt-2 text-xs text-muted-foreground">{matches.length - SHOWN} more. Narrow the search.</p>
          )}
        </DialogBody>
        {error && <p className="text-sm text-destructive">{error}</p>}
      </DialogContent>
    </Dialog>
  );
}
