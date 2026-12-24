"use client";

/** Picks one of the person's saved Harness tokens, then the account and orgs to capture everything from. */

import { useEffect, useState } from "react";
import { ChevronDown, Eye, EyeOff, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { FloatingField } from "@/components/ui/floating-field";
import { useRequiredCheck } from "@/components/use-required-check";
import type { CaptureProject } from "@/lib/contribute/captures";
import { messageFor as tokenMessageFor } from "@/lib/harness-token-errors";
import type { HarnessTokenSummary } from "@/lib/harness-tokens";
import { cn } from "@/lib/utils";

/** POST /api/contribute/captures refusals worth more than a status code. */
const CAPTURE_ERRORS: Record<string, string> = {
  not_found: "That token is no longer saved.",
  harness_unreadable: "That token can no longer be decrypted. Save it again.",
  nothing_chosen: "Tick the account or at least one org.",
};

const PICK = "capture-scope";

type Scopes = { account: boolean; orgs: CaptureProject[] };

export function CaptureAccountDialog({
  open,
  onOpenChange,
  onCaptured,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCaptured: () => void;
}) {
  const [tokens, setTokens] = useState<HarnessTokenSummary[] | null>(null);
  const [selected, setSelected] = useState("");
  // Kept with the token it was read for, so picking another shows it loading.
  const [loaded, setLoaded] = useState<{ token: string; scopes: Scopes | "failed" } | null>(null);
  const scopes = loaded && loaded.token === selected ? loaded.scopes : null;
  const [account, setAccount] = useState(false);
  const [orgs, setOrgs] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const missing = new Set<string>();
  if (selected && !account && orgs.size === 0) missing.add(PICK);
  if (!selected) missing.add("capture-token");
  const check = useRequiredCheck(missing);

  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setTokens(null);
      setSelected("");
      setLoaded(null);
      setError(null);
      check.reset();
    }
  }

  useEffect(() => {
    if (!open) return;
    let live = true;
    fetch("/api/me/harness-tokens")
      .then((res) => (res.ok ? res.json() : { tokens: [] }))
      .then((body: { tokens: HarnessTokenSummary[] }) => live && setTokens(body.tokens))
      .catch(() => live && setTokens([]));
    return () => {
      live = false;
    };
  }, [open]);

  // The account and every org the token can see, all ticked to begin with.
  useEffect(() => {
    if (!selected) return;
    let live = true;
    fetch(`/api/contribute/accounts/${selected}/scopes`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((body: Scopes) => {
        if (!live) return;
        setLoaded({ token: selected, scopes: body });
        setAccount(body.account);
        setOrgs(new Set(body.orgs.map((o) => o.identifier)));
      })
      .catch(() => live && setLoaded({ token: selected, scopes: "failed" }));
    return () => {
      live = false;
    };
  }, [selected]);

  const toggleOrg = (id: string) =>
    setOrgs((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function capture() {
    setPending(true);
    setError(null);
    try {
      const res = await fetch("/api/contribute/captures", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tokenId: selected, account, orgs: [...orgs] }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(CAPTURE_ERRORS[body?.error ?? ""] ?? `Could not start the capture (${res.status})`);
      }
      onOpenChange(false);
      onCaptured();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the capture");
    } finally {
      setPending(false);
    }
  }

  const list = scopes && scopes !== "failed" ? scopes : null;
  const rows = list ? (list.account ? 1 : 0) + list.orgs.length : 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Capture Content</DialogTitle>
        </DialogHeader>

        <form noValidate onSubmit={check.submit(capture)} className="contents">
          <DialogBody>
            {tokens === null ? (
              <p className="flex items-center gap-2 py-2.5 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                Loading…
              </p>
            ) : (
              <TokenPicker
                tokens={tokens}
                selected={selected}
                invalid={check.flag("capture-token")}
                shake={check.shake("capture-token")}
                onSelect={setSelected}
                onSaved={(t) => {
                  setTokens((prev) => [...(prev ?? []).filter((p) => p.id !== t.id), t]);
                  if (t.usable) setSelected(t.id);
                }}
              />
            )}

            {selected && scopes === null && (
              <p className="flex items-center gap-2 pt-4 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                Reading what the token can see…
              </p>
            )}
            {scopes === "failed" && <p className="pt-4 text-sm text-destructive">Could not read that account with this token.</p>}
            {list && rows === 0 && (
              <p className="pt-4 text-sm text-muted-foreground">This token can read neither the account nor any org.</p>
            )}
            {list && rows > 0 && (
              <fieldset className="grid gap-1.5 pt-4">
                <legend className="pb-1.5 text-sm font-medium">Capture Account</legend>
                <div
                  {...check.flag(PICK)}
                  className={cn(
                    rows > 1 && "max-h-64 divide-y overflow-y-auto rounded-2xl border",
                    "aria-invalid:border-destructive aria-invalid:text-destructive",
                    check.shake(PICK),
                  )}
                >
                  {list.account && <Tick label="Account" checked={account} boxed={rows > 1} onChange={setAccount} />}
                  {list.orgs.map((o) => (
                    <Tick
                      key={o.identifier}
                      label={o.name}
                      hint={o.name !== o.identifier ? o.identifier : undefined}
                      checked={orgs.has(o.identifier)}
                      boxed={rows > 1}
                      onChange={() => toggleOrg(o.identifier)}
                    />
                  ))}
                </div>
              </fieldset>
            )}
          </DialogBody>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="brand" disabled={pending || tokens === null || (selected !== "" && scopes === null)}>
              {pending && <Loader2 className="animate-spin" />}
              OK
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Tick({
  label,
  hint,
  checked,
  boxed,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  boxed: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className={cn("flex cursor-pointer items-center gap-3 py-2.5 text-sm", boxed && "px-5 hover:bg-accent/40")}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-3.5 shrink-0 accent-brand" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint && <span className="truncate text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

/** The person's saved tokens, and a field that saves a pasted one to the same list. */
function TokenPicker({
  tokens,
  selected,
  invalid,
  shake,
  onSelect,
  onSaved,
}: {
  tokens: HarnessTokenSummary[];
  selected: string;
  invalid: Record<string, unknown>;
  shake: string | undefined;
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
    } catch {
      setError("Could not reach the server.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid gap-2">
      <DropdownMenu>
        <div className={cn("float-field", shake)}>
          <DropdownMenuTrigger asChild>
            <button id="capture-token" type="button" data-float-trigger {...invalid}>
              <span className="block truncate">{current ? (current.accountName ?? current.accountId) : ""}</span>
            </button>
          </DropdownMenuTrigger>
          <label htmlFor="capture-token">Capture Account</label>
          <ChevronDown className="pointer-events-none absolute right-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        </div>
        <DropdownMenuContent align="start" className="w-(--radix-dropdown-menu-trigger-width) rounded-2xl p-1.5">
          <DropdownMenuRadioGroup value={selected} onValueChange={onSelect}>
            {tokens.map((t) => (
              <DropdownMenuRadioItem key={t.id} value={t.id} disabled={!t.usable} className="px-3 py-2">
                <span className="min-w-0 flex-1 truncate">{t.accountName ?? t.accountId}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {t.usable ? <span className="font-mono">…{t.tail}</span> : "can no longer be decrypted"}
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <FloatingField
            id="capture-pat"
            label="Add PAT"
            type={reveal ? "text" : "password"}
            value={token}
            autoComplete="off"
            spellCheck={false}
            disabled={saving}
            className="pr-12 font-mono"
            onChange={(e) => setToken(e.target.value)}
            onKeyDown={(e) => {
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
        <Button type="button" variant="secondary" disabled={saving || trimmed.length === 0} onClick={() => void save()}>
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
          Save
        </Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
