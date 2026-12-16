"use client";

/**
 * The form that books a workshop or a challenge: what it is and where it goes on
 * the left, what goes into its Harness organization on the right, and when it
 * runs along the bottom.
 */

import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FloatingField } from "@/components/ui/floating-field";
import { useRequiredCheck } from "@/components/use-required-check";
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
import { riseChild, staggerParent } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { motion } from "framer-motion";
import { ChevronDown, Eye, EyeOff, Loader2, Plus, Zap } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

type FlagGroupChoice = { id: string; name: string; description: string; flags: string[]; mine: boolean };

/** A My Content card switched on for new workshops, as GET /api/contribute/my-content?enabled=1 answers it. */
type MyContentChoice = { id: string; name: string; keptCount: number };

/** What GET /api/me/harness-tokens answers, as far as this form reads it. */
type TokenChoices = { tokens: HarnessTokenSummary[]; choices: DeployChoices; configured: boolean };

/** Every picker card in the form: one radius, clipped so a section header's fill follows the corners. */
const CARD = "divide-y overflow-hidden rounded-2xl border";

/** Ticked when the form opens: no cloud-wide quota stands in its way, and its resource groups are gone in minutes when a workshop ends. */
const DEFAULT_CLOUD: Cloud = "azure";

/** The default first, then the rest in their usual order. */
const CLOUD_ORDER: Cloud[] = [DEFAULT_CLOUD, ...CLOUDS.filter((c) => c !== DEFAULT_CLOUD)];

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
  unknown_my_content: "One of the ticked My Content cards is switched off or empty — reopen this form.",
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

  const router = useRouter();
  const [name, setName] = useState("");
  const [userCount, setUserCount] = useState(String(limits.defaultUsers));
  const [ttlDays, setTtlDays] = useState(String(DEFAULT_TTL_DAYS));
  const [clouds, setClouds] = useState<Cloud[]>([DEFAULT_CLOUD]);
  const [scenarios, setScenarios] = useState<ScenarioId[]>([]);
  const [flagGroups, setFlagGroups] = useState<FlagGroupChoice[] | null>(null);
  const [flagGroupIds, setFlagGroupIds] = useState<string[]>([]);
  const [tokenChoices, setTokenChoices] = useState<TokenChoices | null>(null);
  const [account, setAccount] = useState<string>(SITE_ACCOUNT);
  const [siteOrgSecrets, setSiteOrgSecrets] = useState(true);
  const [myOrgSecrets, setMyOrgSecrets] = useState(false);
  const [siteTemplates, setSiteTemplates] = useState(true);
  const [templateSourceIds, setTemplateSourceIds] = useState<string[]>([]);
  const [myContent, setMyContent] = useState<MyContentChoice[]>([]);
  const [myContentIds, setMyContentIds] = useState<string[]>([]);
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
      setClouds([DEFAULT_CLOUD]);
      setScenarios([]);
      setFlagGroupIds([]);
      setAccount(SITE_ACCOUNT);
      setSiteOrgSecrets(true);
      setMyOrgSecrets(false);
      setSiteTemplates(true);
      setTemplateSourceIds([]);
      setMyContentIds([]);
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
    fetch("/api/contribute/my-content?enabled=1")
      .then((res) => (res.ok ? res.json() : { cards: [] }))
      .then((body: { cards: MyContentChoice[] }) => live && setMyContent(body.cards))
      .catch(() => live && setMyContent([]));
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
          myContentCaptureIds: myContentIds,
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

  /** What is missing or out of range; Schedule also needs a start, Start now does not. */
  const missingNow = new Set<string>();
  if (name.trim().length === 0) missingNow.add("ws-name");
  const countNum = Number(userCount);
  if (!Number.isInteger(countNum) || countNum < 1 || countNum > limits.maxUsers) missingNow.add("ws-users");
  const daysNum = Number(ttlDays);
  if (!Number.isInteger(daysNum) || daysNum < 1 || daysNum > MAX_TTL_DAYS) missingNow.add("ws-days");
  if (clouds.length < limits.minClouds) missingNow.add("ws-clouds");
  const missingSchedule = new Set(missingNow);
  if (!start) missingSchedule.add("ws-start");
  const checkNow = useRequiredCheck(missingNow);
  const checkSchedule = useRequiredCheck(missingSchedule);
  /** Either button's refusal marks a field red and shakes it. */
  const flag = (id: string) => ({ "aria-invalid": checkNow.flag(id)["aria-invalid"] ?? checkSchedule.flag(id)["aria-invalid"] });
  const shake = (id: string) => cn(checkNow.shake(id), checkSchedule.shake(id));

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
          noValidate
          onSubmit={checkSchedule.submit(() => createRun(false))}
          className="contents"
        >
          <DialogBody className="grid gap-6">
            <div className="grid gap-6 md:grid-cols-2">
              {/* What it is, and where it goes. */}
              <div className="grid content-start gap-5">
                <motion.div variants={riseChild} className="grid gap-1.5">
                  <FloatingField
                    id="ws-name"
                    {...flag("ws-name")}
                    wrapperClassName={shake("ws-name")}
                    label={mode === "challenge" ? "Challenge name" : "Workshop name"}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                    autoFocus
                  />
                </motion.div>

                <motion.div variants={riseChild} className="grid grid-cols-2 gap-3">
                  <FloatingField
                    id="ws-users"
                    {...flag("ws-users")}
                    wrapperClassName={shake("ws-users")}
                    label={`How many ${copy.who}s? (1–${limits.maxUsers})`}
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
                  <FloatingField
                    id="ws-days"
                    {...flag("ws-days")}
                    wrapperClassName={shake("ws-days")}
                    label={`Days to run (1–${MAX_TTL_DAYS})`}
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
                </motion.div>

                <motion.div variants={riseChild}>
                  <AccountPicker
                    tokens={tokenChoices?.tokens ?? []}
                    canSave={tokenChoices?.configured ?? false}
                    selected={account}
                    onSelect={setAccount}
                    onSaved={tokenSaved}
                  />
                </motion.div>

                <motion.div variants={riseChild} className="grid gap-2">
                  <p className="text-xs text-muted-foreground">Azure is recommended when the cloud doesn&rsquo;t matter.</p>
                  <div
                    className={cn(CARD, "aria-invalid:border-destructive", shake("ws-clouds"))}
                    role={singleCloud ? "radiogroup" : "group"}
                    aria-label="Clouds"
                    {...flag("ws-clouds")}
                  >
                    <Section title={singleCloud ? "Cloud" : "Cloud(s) to provision attendee access"} />
                    {CLOUD_ORDER.map((cloud) => (
                      <Tick
                        key={cloud}
                        type={singleCloud ? "radio" : "checkbox"}
                        label={CLOUD_LABELS[cloud]}
                        checked={clouds.includes(cloud)}
                        onChange={() => toggleCloud(cloud)}
                      />
                    ))}
                  </div>
                  {singleCloud && <p className="text-xs text-muted-foreground">A challenge runs on a single cloud.</p>}
                </motion.div>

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
              </div>

              {/* What goes into its Harness organization. */}
              <motion.div variants={riseChild} className="grid content-start">
                <div className={CARD}>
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

                  {/* Only once there is a card to tick: most people have none. */}
                  {myContent.length > 0 && (
                    <>
                      <Section title="My Content" />
                      {myContent.map((card) => (
                        <Tick
                          key={card.id}
                          label={card.name}
                          count={card.keptCount}
                          checked={myContentIds.includes(card.id)}
                          onChange={() => setMyContentIds(toggleIn(card.id))}
                        />
                      ))}
                    </>
                  )}
                </div>
              </motion.div>
            </div>

            {/* When it runs. */}
            <motion.div variants={riseChild} className="grid items-end gap-3 border-t pt-5 sm:grid-cols-[13rem_1fr_13rem]">
              <Button
                type="button"
                variant="secondary"
                className="h-12 w-full"
                disabled={pending !== null}
                onClick={() => checkNow.run(() => createRun(true))}
              >
                {pending === "now" ? <Loader2 className="animate-spin" /> : <Zap />}
                {pending === "now" ? "Starting…" : "Start now"}
              </Button>
              <div className="min-w-0">
                <FloatingField
                  id="ws-start"
                  {...flag("ws-start")}
                  wrapperClassName={shake("ws-start")}
                  label="Start date & time"
                  type="datetime-local"
                  className="datetime-field"
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                  required
                />
              </div>
              <Button type="submit" variant="brand" className="h-12 w-full" disabled={pending !== null}>
                {pending === "schedule" && <Loader2 className="animate-spin" />}
                {pending === "schedule" ? "Scheduling…" : "Schedule"}
              </Button>
            </motion.div>
          </DialogBody>

          {error && (
            <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} className="text-sm text-destructive">
              {error}
            </motion.p>
          )}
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
  const current = tokens.find((t) => t.id === selected) ?? null;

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
    <div className="grid gap-2">
      <DropdownMenu>
        <div className="float-field">
          <DropdownMenuTrigger asChild>
            <button id="ws-account" type="button" data-float-trigger>
              <span className="block truncate">{current ? (current.accountName ?? current.accountId) : "HarnessEvents"}</span>
            </button>
          </DropdownMenuTrigger>
          <label htmlFor="ws-account">Harness account for workshop</label>
          <ChevronDown className="pointer-events-none absolute right-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        </div>
        <DropdownMenuContent align="start" className="w-(--radix-dropdown-menu-trigger-width) rounded-2xl p-1.5">
          <DropdownMenuRadioGroup value={selected} onValueChange={onSelect}>
            <DropdownMenuRadioItem value={SITE_ACCOUNT} className="px-3 py-2">
              HarnessEvents
            </DropdownMenuRadioItem>
            {tokens.map((t) => {
              const blocked = tokenBlocked(t);
              return (
                <DropdownMenuRadioItem key={t.id} value={t.id} disabled={blocked !== null} className="px-3 py-2">
                  <span className="min-w-0 flex-1 truncate">{t.accountName ?? t.accountId}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{blocked ?? <span className="font-mono">…{t.tail}</span>}</span>
                </DropdownMenuRadioItem>
              );
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <FloatingField
            id="ws-token"
            label="Add PAT here to deploy into a different account"
            type={reveal ? "text" : "password"}
            value={token}
            autoComplete="off"
            spellCheck={false}
            disabled={!canSave || saving}
            className="pr-12 font-mono"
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
            className="absolute right-0 top-0 flex h-12 w-11 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
          >
            {reveal ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        </div>
        <Button type="button" variant="secondary" disabled={!canSave || saving || trimmed.length === 0} onClick={() => void save()}>
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
          Save
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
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
  type = "checkbox",
  label,
  owner,
  count,
  hint,
  checked,
  disabled = false,
  onChange,
}: {
  type?: "checkbox" | "radio";
  label: string;
  owner?: "Orchestrator" | "Mine";
  count?: number;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className={cn("flex items-start gap-3 px-5 py-2.5 text-sm", !disabled && "cursor-pointer hover:bg-accent/40")}>
      <input
        type={type}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 size-3.5 shrink-0 accent-brand disabled:opacity-50"
      />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 truncate font-medium">{label}</span>
          {count !== undefined && <span className="text-xs text-muted-foreground tnum">({count})</span>}
          {owner && <span className="ml-auto shrink-0 text-xs text-muted-foreground">{owner}</span>}
        </span>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </span>
    </label>
  );
}
