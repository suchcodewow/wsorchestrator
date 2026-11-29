"use client";

/** The form that books a workshop or a challenge. */

import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  CLOUDS,
  CLOUD_LABELS,
  DEFAULT_TTL_DAYS,
  MAX_TTL_DAYS,
  limitsFor,
  type Cloud,
  type WorkshopMode,
  type ScenarioId,
} from "@/db/schema";
import { ScenarioPicker } from "@/components/scenario-picker";
import { withClusterScenario } from "@/lib/scenario-catalog";
import { SPRING_SNAPPY, riseChild, staggerParent } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { motion } from "framer-motion";
import { Check, Loader2, Zap } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

type FlagGroupChoice = { id: string; name: string; description: string; flags: string[]; mine: boolean };

function defaultStart(initialDate: Date | null): Date {
  const base = initialDate ? new Date(initialDate) : new Date();
  if (initialDate) base.setHours(9, 0, 0, 0);
  else base.setHours(base.getHours() + 1, 0, 0, 0);
  return base;
}

function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const COPY: Record<WorkshopMode, { title: string; description: string; noun: string; who: string }> = {
  workshop: {
    title: "Schedule a workshop",
    description: "Attendee accounts and one shared cloud environment are created at the start time.",
    noun: "workshop",
    who: "attendee",
  },
  challenge: {
    title: "Start a challenge",
    description: "Each competitor gets their own account and cloud environment at the start time.",
    noun: "challenge",
    who: "competitor",
  },
};

export function CreateWorkshopDialog({
  open,
  onOpenChange,
  initialDate,
  mode,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialDate: Date | null;
  mode: WorkshopMode;
}) {
  const copy = COPY[mode];
  const limits = limitsFor(mode);
  const singleCloud = limits.maxClouds === 1;
  const fallbackAllowed = limits.minClouds === 0;

  const router = useRouter();
  const [name, setName] = useState("");
  const [userCount, setUserCount] = useState(String(limits.defaultUsers));
  const [ttlDays, setTtlDays] = useState(String(DEFAULT_TTL_DAYS));
  const [clouds, setClouds] = useState<Cloud[]>([]);
  const [scenarios, setScenarios] = useState<ScenarioId[]>([]);
  const [flagGroups, setFlagGroups] = useState<FlagGroupChoice[] | null>(null);
  const [flagGroupIds, setFlagGroupIds] = useState<string[]>([]);
  const noCloudSelected = clouds.length === 0;
  const [start, setStart] = useState("");
  const [pending, setPending] = useState<"now" | "schedule" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setStart(toLocalInput(defaultStart(initialDate)));
      setName("");
      setUserCount(String(limits.defaultUsers));
      setTtlDays(String(DEFAULT_TTL_DAYS));
      setClouds([]);
      setScenarios([]);
      setFlagGroupIds([]);
      setError(null);
    }
  }

  // The groups are read each time the dialog opens, so one added in settings a
  // moment ago is there to tick.
  useEffect(() => {
    if (!open) return;
    let live = true;
    fetch("/api/runs/flag-groups")
      .then((res) => (res.ok ? res.json() : { groups: [] }))
      .then((body: { groups: FlagGroupChoice[] }) => live && setFlagGroups(body.groups))
      .catch(() => live && setFlagGroups([]));
    return () => {
      live = false;
    };
  }, [open]);

  function toggleFlagGroup(id: string) {
    setFlagGroupIds((prev) => (prev.includes(id) ? prev.filter((g) => g !== id) : [...prev, id]));
  }

  function toggleCloud(cloud: Cloud) {
    // Changing the cloud clears the scenarios: they belong to a cloud, so any
    // that were ticked describe an environment this workshop will no longer build.
    setScenarios([]);
    if (singleCloud) {
      setClouds([cloud]);
      return;
    }
    setClouds((prev) => (prev.includes(cloud) ? prev.filter((c) => c !== cloud) : [...prev, cloud]));
  }

  function toggleScenario(id: ScenarioId) {
    setScenarios((prev) => {
      const next = prev.includes(id) ? prev.filter((s) => s !== id) : [...prev, id];
      // Ticking something that needs a cluster ticks the cluster too, in the
      // same click — the server does this as well, but only doing it there
      // would leave the checkbox looking un-ticked until the page reloaded.
      return withClusterScenario(next, clouds);
    });
  }

  async function createRun(startNow: boolean) {
    if (name.trim().length === 0) {
      setError(`Give the ${copy.noun} a name.`);
      return;
    }
    const count = Number(userCount);
    if (!Number.isInteger(count) || count < 1 || count > limits.maxUsers) {
      setError(`Enter a number of users between 1 and ${limits.maxUsers}.`);
      return;
    }
    const days = Number(ttlDays);
    if (!Number.isInteger(days) || days < 1 || days > MAX_TTL_DAYS) {
      setError(`Enter a number of days between 1 and ${MAX_TTL_DAYS}.`);
      return;
    }
    if (clouds.length < limits.minClouds) {
      setError(singleCloud ? "Pick a cloud." : "Pick at least one cloud.");
      return;
    }

    setPending(startNow ? "now" : "schedule");
    setError(null);
    try {
      const res = await fetch("/api/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          mode,
          userCount: count,
          ttlDays: days,
          clouds,
          scenarios,
          featureFlagGroupIds: flagGroupIds,
          ...(startNow ? { startNow: true } : { scheduledStart: new Date(start).toISOString() }),
        }),
      });
      if (!res.ok) throw new Error(`Could not create ${copy.noun} (${res.status})`);
      const { run } = await res.json();
      onOpenChange(false);
      if (startNow) router.push(`/runs/${run.id}`);
      else router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not create ${copy.noun}`);
    } finally {
      setPending(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogDescription className="leading-relaxed">{copy.description}</DialogDescription>
        </DialogHeader>

        <motion.form
          variants={staggerParent(0.04, 0.08)}
          initial="hidden"
          animate="show"
          onSubmit={(e) => {
            e.preventDefault();
            void createRun(false);
          }}
          className="contents"
        >
          <DialogBody className="grid gap-5">
            <motion.div variants={riseChild} className="grid gap-1.5">
              <label htmlFor="ws-name" className="text-sm font-medium">
                {mode === "challenge" ? "Challenge name" : "Workshop name"}
              </label>
              <Input
                id="ws-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="platform team workshop"
                required
                autoFocus
              />
            </motion.div>

            <motion.div variants={riseChild} className="grid gap-1.5">
              <label htmlFor="ws-users" className="text-sm font-medium">
                How many {copy.who}s?
              </label>
              <Input
                id="ws-users"
                type="number"
                inputMode="numeric"
                min={1}
                max={limits.maxUsers}
                step={1}
                value={userCount}
                onChange={(e) => setUserCount(e.target.value)}
                required
                className="tnum"
              />
              <p className="text-xs leading-relaxed text-muted-foreground">
                1–{limits.maxUsers} accounts are created in an organizational unit named after the {copy.noun}.
              </p>
            </motion.div>

            <motion.fieldset variants={riseChild} className="grid gap-2">
              <legend className="mb-2 text-sm font-medium">
                {singleCloud ? "Cloud" : "(Optional) Cloud(s) to provision for attendee access"}
              </legend>
              <div className="grid gap-2">
                {CLOUDS.map((cloud) => {
                  const selected = clouds.includes(cloud);
                  return (
                    <motion.button
                      key={cloud}
                      type="button"
                      role={singleCloud ? "radio" : "checkbox"}
                      aria-checked={selected}
                      onClick={() => toggleCloud(cloud)}
                      whileTap={{ scale: 0.99 }}
                      transition={SPRING_SNAPPY}
                      className={cn(
                        "flex cursor-pointer items-center gap-3 rounded-lg border p-3 text-left text-sm transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                        selected ? "border-brand-border bg-brand/8" : "hover:border-brand-border/60 hover:bg-accent/40",
                      )}
                    >
                      <span
                        className={cn(
                          "flex size-4.5 shrink-0 items-center justify-center border transition-colors",
                          singleCloud ? "rounded-full" : "rounded-[5px]",
                          selected ? "border-brand bg-brand text-brand-foreground" : "border-input",
                        )}
                      >
                        {selected && (
                          <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={SPRING_SNAPPY}>
                            <Check className="size-3" strokeWidth={3} />
                          </motion.span>
                        )}
                      </span>
                      <span className="font-medium">{CLOUD_LABELS[cloud]}</span>
                    </motion.button>
                  );
                })}

                {fallbackAllowed && (
                  <div
                    role="checkbox"
                    aria-checked={noCloudSelected}
                    aria-disabled="true"
                    className={cn(
                      "flex items-center gap-3 rounded-lg border p-3 text-left text-sm opacity-60",
                      noCloudSelected ? "border-brand-border bg-brand/8" : "border-dashed",
                    )}
                  >
                    <span
                      className={cn(
                        "flex size-4.5 shrink-0 items-center justify-center rounded-[5px] border transition-colors",
                        noCloudSelected ? "border-brand bg-brand text-brand-foreground" : "border-input",
                      )}
                    >
                      {noCloudSelected && (
                        <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={SPRING_SNAPPY}>
                          <Check className="size-3" strokeWidth={3} />
                        </motion.span>
                      )}
                    </span>
                    <span className="font-medium">Internal Google project</span>
                  </div>
                )}
              </div>
              {singleCloud ? (
                <p className="text-xs text-muted-foreground">A challenge runs on a single cloud.</p>
              ) : (
                fallbackAllowed && (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {noCloudSelected
                      ? "With no cloud selected, attendees share the long-lived testing project."
                      : "Leave all unselected to use the shared testing project instead."}
                  </p>
                )
              )}
            </motion.fieldset>

            {mode === "challenge" && (
              <motion.div variants={riseChild}>
                <ScenarioPicker
                  clouds={clouds}
                  selected={scenarios}
                  onToggle={toggleScenario}
                  legend="(Optional) Scenarios"
                  hint="Each competitor gets their own Kubernetes cluster, built alongside their environment, with these problems already in it. You can turn them on and off once the challenge is running."
                />
              </motion.div>
            )}

            {flagGroups && flagGroups.length > 0 && (
              <motion.fieldset variants={riseChild} className="grid gap-2">
                <legend className="mb-2 text-sm font-medium">(Optional) Feature flags to turn on in the Harness account</legend>
                {(["site", "mine"] as const).map((owner) => {
                  const choices = flagGroups.filter((g) => g.mine === (owner === "mine"));
                  if (choices.length === 0) return null;
                  return (
                    <div key={owner} className="grid gap-2">
                      <p className="text-xs font-medium text-muted-foreground">{owner === "mine" ? "Mine" : "Orchestrator"}</p>
                      {choices.map((group) => {
                        const selected = flagGroupIds.includes(group.id);
                        return (
                          <motion.button
                            key={group.id}
                            type="button"
                            role="checkbox"
                            aria-checked={selected}
                            onClick={() => toggleFlagGroup(group.id)}
                            whileTap={{ scale: 0.99 }}
                            transition={SPRING_SNAPPY}
                            className={cn(
                              "flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-left text-sm transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                              selected ? "border-brand-border bg-brand/8" : "hover:border-brand-border/60 hover:bg-accent/40",
                            )}
                          >
                            <span
                              className={cn(
                                "mt-0.5 flex size-4.5 shrink-0 items-center justify-center rounded-[5px] border transition-colors",
                                selected ? "border-brand bg-brand text-brand-foreground" : "border-input",
                              )}
                            >
                              {selected && (
                                <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={SPRING_SNAPPY}>
                                  <Check className="size-3" strokeWidth={3} />
                                </motion.span>
                              )}
                            </span>
                            <span className="grid min-w-0 gap-0.5">
                              <span className="font-medium">
                                {group.name} <span className="text-xs font-normal text-muted-foreground tnum">({group.flags.length})</span>
                              </span>
                              {group.description && <span className="text-xs text-muted-foreground">{group.description}</span>}
                            </span>
                          </motion.button>
                        );
                      })}
                    </div>
                  );
                })}
              </motion.fieldset>
            )}

            <motion.div variants={riseChild} className="grid gap-1.5">
              <label htmlFor="ws-days" className="text-sm font-medium">
                How many days should it run?
              </label>
              <Input
                id="ws-days"
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_TTL_DAYS}
                step={1}
                value={ttlDays}
                onChange={(e) => setTtlDays(e.target.value)}
                required
                className="tnum"
              />
              <p className="text-xs leading-relaxed text-muted-foreground">
                Everything is torn down after this many days (1–{MAX_TTL_DAYS}), and you can add a day later.
              </p>
            </motion.div>

            <motion.div variants={riseChild} className="grid gap-1.5 rounded-lg border border-dashed p-3">
              <Button type="button" variant="secondary" disabled={pending !== null} onClick={() => createRun(true)}>
                {pending === "now" ? <Loader2 className="animate-spin" /> : <Zap />}
                {pending === "now" ? "Starting…" : "Start now"}
              </Button>
              <p className="text-xs text-muted-foreground">Builds the {copy.noun} immediately, ignoring the start time below.</p>
            </motion.div>

            <motion.div variants={riseChild} className="grid gap-1.5">
              <label htmlFor="ws-start" className="text-sm font-medium">
                Start date &amp; time
              </label>
              <Input
                id="ws-start"
                type="datetime-local"
                className="datetime-field border-0 shadow-none pr-1"
                value={start}
                onChange={(e) => setStart(e.target.value)}
                required
              />
            </motion.div>
          </DialogBody>

          {error && (
            <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="text-sm text-destructive">
              {error}
            </motion.p>
          )}

          <DialogFooter>
            <Button type="button" variant="ghost" disabled={pending !== null} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="brand" disabled={pending !== null}>
              {pending === "schedule" && <Loader2 className="animate-spin" />}
              {pending === "schedule" ? "Scheduling…" : "Schedule"}
            </Button>
          </DialogFooter>
        </motion.form>
      </DialogContent>
    </Dialog>
  );
}
