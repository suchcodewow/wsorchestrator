"use client";

/**
 * The form that books a workshop or a challenge: what it is and where it goes on
 * the left, what goes into its Harness organization on the right, and when it
 * runs along the bottom.
 */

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
import type { DeployChoices } from "@/lib/harness-deploy-choices";
import { administersAccount } from "@/lib/harness-permissions";
import { messageFor as tokenMessageFor } from "@/lib/harness-token-errors";
import type { HarnessTokenSummary } from "@/lib/harness-tokens";
import type { TemplateSourceRow } from "@/lib/harness-templates";
import { withClusterScenario } from "@/lib/scenario-catalog";
import { SPRING_SNAPPY, riseChild, staggerParent } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { motion } from "framer-motion";
import { Check, Eye, EyeOff, Loader2, Plus, Zap } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

type FlagGroupChoice = { id: string; name: string; description: string; flags: string[]; mine: boolean };

/** What GET /api/me/harness-tokens answers, as far as this form reads it. */
type TokenChoices = { tokens: HarnessTokenSummary[]; choices: DeployChoices; configured: boolean };

/** This deployment's own Harness account, which a workshop deploys into unless a saved token is picked. */
const SITE_ACCOUNT = "site";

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

const sourceLabel = (s: TemplateSourceRow) =>
  s.projectIdentifier === null
    ? (s.orgName ?? s.orgIdentifier)
    : `${s.orgName ?? s.orgIdentifier} / ${s.projectName ?? s.projectIdentifier}`;

/** Why a saved token cannot take a workshop, or null when it can. */
function tokenBlocked(token: HarnessTokenSummary): string | null {
  if (!token.usable) return "can no longer be decrypted";
  if (!administersAccount(token.permissions)) return "not an account admin";
  return null;
}

/** POST /api/runs refusals worth more than a status code. */
const BOOKING_ERRORS: Record<string, string> = {
  unknown_harness_token: "That Harness token is no longer saved — pick another account.",
  harness_token_unreadable: "That Harness token can no longer be decrypted — save it again in My Harness tokens.",
  harness_token_not_admin: "That Harness token does not administer its account.",
  unknown_template_source: "One of the ticked templates is no longer saved — reopen this form.",
  unknown_flag_group: "One of the ticked flag groups is gone — reopen this form.",
};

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
  const [tokenChoices, setTokenChoices] = useState<TokenChoices | null>(null);
  const [account, setAccount] = useState<string>(SITE_ACCOUNT);
  const [siteOrgSecrets, setSiteOrgSecrets] = useState(true);
  const [myOrgSecrets, setMyOrgSecrets] = useState(false);
  const [siteTemplates, setSiteTemplates] = useState(true);
  const [templateSourceIds, setTemplateSourceIds] = useState<string[]>([]);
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
      setAccount(SITE_ACCOUNT);
      setSiteOrgSecrets(true);
      setMyOrgSecrets(false);
      setSiteTemplates(true);
      setTemplateSourceIds([]);
      setError(null);
    }
  }

  // Read each time the dialog opens, so a group, token, secret or template added
  // in settings a moment ago is there to pick.
  useEffect(() => {
    if (!open) return;
    let live = true;
    fetch("/api/runs/flag-groups")
      .then((res) => (res.ok ? res.json() : { groups: [] }))
      .then((body: { groups: FlagGroupChoice[] }) => live && setFlagGroups(body.groups))
      .catch(() => live && setFlagGroups([]));
    fetch("/api/me/harness-tokens")
      .then((res) => (res.ok ? res.json() : null))
      .then((body: TokenChoices | null) => live && setTokenChoices(body))
      .catch(() => live && setTokenChoices(null));
    return () => {
      live = false;
    };
  }, [open]);

  const toggleIn = (id: string) => (prev: string[]) => (prev.includes(id) ? prev.filter((g) => g !== id) : [...prev, id]);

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

  /** A token pasted here is saved to My Harness tokens, and picked when it can take a workshop. */
  function tokenSaved(token: HarnessTokenSummary) {
    setTokenChoices((prev) => (prev ? { ...prev, tokens: [...prev.tokens, token] } : prev));
    if (tokenBlocked(token) === null) setAccount(token.id);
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
          harnessTokenId: account === SITE_ACCOUNT ? null : account,
          siteOrgSecrets,
          myOrgSecrets,
          siteTemplates,
          templateSourceIds,
          ...(startNow ? { startNow: true } : { scheduledStart: new Date(start).toISOString() }),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(BOOKING_ERRORS[body?.error ?? ""] ?? `Could not create ${copy.noun} (${res.status})`);
      }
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

  const choices = tokenChoices?.choices ?? null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl">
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
          <DialogBody className="grid gap-6">
            <div className="grid gap-6 md:grid-cols-2">
              {/* What it is, and where it goes. */}
              <div className="grid content-start gap-5">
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

                <motion.div variants={riseChild}>
                  <AccountPicker
                    tokens={tokenChoices?.tokens ?? []}
                    canSave={tokenChoices?.configured ?? false}
                    selected={account}
                    onSelect={setAccount}
                    onSaved={tokenSaved}
                  />
                </motion.div>
              </div>

              {/* What goes into its Harness organization. */}
              <motion.div variants={riseChild} className="grid content-start">
                <div className="divide-y rounded-2xl border">
                  <Section title="Feature flags" />
                  {flagGroups === null ? (
                    <Loading />
                  ) : flagGroups.length === 0 ? (
                    <Empty>No flag groups yet.</Empty>
                  ) : (
                    flagGroups.map((group) => (
                      <Tick
                        key={group.id}
                        label={group.name}
                        owner={group.mine ? "Mine" : "Orchestrator"}
                        count={group.flags.length}
                        hint={group.description}
                        checked={flagGroupIds.includes(group.id)}
                        onChange={() => setFlagGroupIds(toggleIn(group.id))}
                      />
                    ))
                  )}

                  <Section title="Org secrets" />
                  {choices === null ? (
                    <Loading />
                  ) : (
                    <>
                      <Tick
                        label="Orchestrator secrets"
                        owner="Orchestrator"
                        count={choices.official.secrets}
                        checked={siteOrgSecrets && choices.official.secrets > 0}
                        disabled={choices.official.secrets === 0}
                        onChange={setSiteOrgSecrets}
                      />
                      <Tick
                        label="My secrets"
                        owner="Mine"
                        count={choices.mySecrets}
                        checked={myOrgSecrets && choices.mySecrets > 0}
                        disabled={choices.mySecrets === 0}
                        onChange={setMyOrgSecrets}
                      />
                    </>
                  )}

                  <Section title="Org content" />
                  {choices === null ? (
                    <Loading />
                  ) : (
                    <>
                      <Tick
                        label="Orchestrator templates"
                        owner="Orchestrator"
                        count={choices.official.sources}
                        checked={siteTemplates && choices.official.sources > 0}
                        disabled={choices.official.sources === 0}
                        onChange={setSiteTemplates}
                      />
                      {choices.myTemplates.map((source) => (
                        <Tick
                          key={source.id}
                          label={sourceLabel(source)}
                          owner="Mine"
                          hint={source.usable ? (source.accountName ?? source.accountId) : "Its token can no longer be decrypted"}
                          checked={templateSourceIds.includes(source.id)}
                          disabled={!source.usable}
                          onChange={() => setTemplateSourceIds(toggleIn(source.id))}
                        />
                      ))}
                    </>
                  )}
                </div>
              </motion.div>
            </div>

            {/* When it runs. */}
            <motion.div variants={riseChild} className="grid gap-4 border-t pt-5 sm:grid-cols-[10rem_1fr]">
              <div className="grid gap-1.5">
                <label htmlFor="ws-days" className="text-sm font-medium">
                  Days to run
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
                <p className="text-xs text-muted-foreground">1–{MAX_TTL_DAYS}, then torn down</p>
              </div>
              <div className="grid content-start gap-1.5">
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
              </div>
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
            <Button type="button" variant="secondary" disabled={pending !== null} onClick={() => createRun(true)}>
              {pending === "now" ? <Loader2 className="animate-spin" /> : <Zap />}
              {pending === "now" ? "Starting…" : "Start now"}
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

/**
 * Which Harness account the workshop is built in: this deployment's own, or one
 * of the organizer's saved tokens — including one pasted here, which is saved to
 * My Harness tokens on the way.
 */
function AccountPicker({
  tokens,
  canSave,
  selected,
  onSelect,
  onSaved,
}: {
  tokens: HarnessTokenSummary[];
  canSave: boolean;
  selected: string;
  onSelect: (id: string) => void;
  onSaved: (token: HarnessTokenSummary) => void;
}) {
  const [token, setToken] = useState("");
  const [reveal, setReveal] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = token.trim();

  async function save() {
    if (trimmed.length === 0 || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/me/harness-tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: trimmed }),
      });
      const body = (await res.json().catch(() => null)) as { token?: HarnessTokenSummary; error?: unknown; detail?: unknown } | null;
      if (!res.ok || !body?.token) {
        setError(tokenMessageFor(body?.error, res.status, body?.detail));
        return;
      }
      setToken("");
      setReveal(false);
      onSaved(body.token);
      const blocked = tokenBlocked(body.token);
      if (blocked) setError(`Saved to My Harness tokens, but it is ${blocked}, so it can't take a workshop.`);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-medium">Harness account</legend>
      <div className="divide-y rounded-2xl border" role="radiogroup">
        <AccountOption label="HarnessEvents" checked={selected === SITE_ACCOUNT} onSelect={() => onSelect(SITE_ACCOUNT)} />
        {tokens.map((t) => {
          const blocked = tokenBlocked(t);
          return (
            <AccountOption
              key={t.id}
              label={t.accountName ?? t.accountId}
              detail={blocked ?? <span className="font-mono">…{t.tail}</span>}
              checked={selected === t.id}
              disabled={blocked !== null}
              onSelect={() => onSelect(t.id)}
            />
          );
        })}
        <div className="flex items-center gap-2 px-5 py-2.5">
          <div className="relative min-w-0 flex-1">
            <Input
              type={reveal ? "text" : "password"}
              value={token}
              autoComplete="off"
              spellCheck={false}
              placeholder="Paste an account admin token"
              aria-label="Harness account admin token"
              disabled={!canSave || saving}
              className="pr-9 font-mono"
              onChange={(e) => setToken(e.target.value)}
              onKeyDown={(e) => {
                // Enter here saves the token rather than booking the workshop.
                if (e.key === "Enter") {
                  e.preventDefault();
                  void save();
                }
              }}
            />
            <button
              type="button"
              onClick={() => setReveal((r) => !r)}
              aria-label={reveal ? "Hide token" : "Show token"}
              className="absolute right-0 top-0 flex h-9 w-9 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
            >
              {reveal ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
          <Button type="button" variant="secondary" disabled={!canSave || saving || trimmed.length === 0} onClick={() => void save()}>
            {saving ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
            Save
          </Button>
        </div>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </fieldset>
  );
}

function AccountOption({
  label,
  detail,
  checked,
  disabled = false,
  onSelect,
}: {
  label: string;
  detail?: ReactNode;
  checked: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  return (
    <label className={cn("flex items-center gap-3 px-5 py-2.5 text-sm", disabled ? "opacity-60" : "cursor-pointer hover:bg-accent/40")}>
      <input
        type="radio"
        name="ws-harness-account"
        checked={checked}
        disabled={disabled}
        onChange={onSelect}
        className="size-3.5 shrink-0 accent-brand"
      />
      <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
      {detail && <span className="shrink-0 text-xs text-muted-foreground">{detail}</span>}
    </label>
  );
}

function Section({ title }: { title: string }) {
  return <p className="bg-muted/40 px-5 py-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{title}</p>;
}

function Loading() {
  return (
    <p className="flex items-center gap-2 px-5 py-2.5 text-xs text-muted-foreground">
      <Loader2 className="size-3.5 animate-spin" />
      Loading…
    </p>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="px-5 py-2.5 text-xs text-muted-foreground">{children}</p>;
}

/** One checkbox row: its name and whose it is on one line, with a count where there is one. */
function Tick({
  label,
  owner,
  count,
  hint,
  checked,
  disabled = false,
  onChange,
}: {
  label: string;
  owner: "Orchestrator" | "Mine";
  count?: number;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className={cn("flex items-start gap-3 px-5 py-2.5 text-sm", disabled ? "opacity-60" : "cursor-pointer hover:bg-accent/40")}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 size-3.5 shrink-0 accent-brand"
      />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 truncate font-medium">{label}</span>
          {count !== undefined && <span className="text-xs text-muted-foreground tnum">({count})</span>}
          <span className="ml-auto shrink-0 text-xs text-muted-foreground">{owner}</span>
        </span>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </span>
    </label>
  );
}
