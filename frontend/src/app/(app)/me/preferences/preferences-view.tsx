"use client";

/** The preferences a person sets for themselves; for now, whether page tours play for them again. */

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Laptop, Loader2, Moon, ShieldCheck, Sun, type LucideIcon } from "lucide-react";
import { Avatar } from "@/components/avatar";
import { Button } from "@/components/ui/button";
import { FloatingField } from "@/components/ui/floating-field";
import { THEME_PREFERENCES, type ThemePreference } from "@/db/schema";
import { applyTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { setThemePreference } from "@/lib/user-settings";

const THEME_OPTIONS: { value: ThemePreference; label: string; Icon: LucideIcon }[] = [
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
  { value: "system", label: "System default", Icon: Laptop },
];

/** Who the account is, as the account menu shows it: read only here. */
export type Profile = { name: string | null; email: string; image: string | null; badges: string[] };

export function PreferencesView({
  profile,
  initialName,
  initialLightningBugMode,
  initialTheme,
}: {
  profile: Profile;
  initialName: string;
  initialLightningBugMode: boolean;
  initialTheme: ThemePreference;
}) {
  const [theme, setTheme] = useState<ThemePreference>(initialTheme);
  const [, startTransition] = useTransition();

  function chooseTheme(preference: ThemePreference) {
    if (!THEME_PREFERENCES.includes(preference)) return;
    setTheme(preference);
    applyTheme(preference);
    startTransition(() => {
      void setThemePreference(preference);
    });
  }

  const router = useRouter();
  const [bugs, setBugs] = useState(initialLightningBugMode);
  const [bugsError, setBugsError] = useState<string | null>(null);

  const [name, setName] = useState(initialName);
  const [savedName, setSavedName] = useState(initialName);
  const [nameBusy, setNameBusy] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [nameSaved, setNameSaved] = useState(false);

  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function saveName() {
    setNameBusy(true);
    setNameError(null);
    setNameSaved(false);
    try {
      const res = await fetch("/api/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferredName: name }),
      });
      if (res.status === 409) throw new Error("You have no employee record to apply a preferred name to.");
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      const first = name.trim().split(/\s+/)[0] ?? "";
      setName(first);
      setSavedName(first);
      setNameSaved(true);
    } catch (e) {
      setNameError(e instanceof Error ? e.message : "Could not save the preferred name.");
    } finally {
      setNameBusy(false);
    }
  }

  async function toggleBugs(next: boolean) {
    setBugs(next);
    setBugsError(null);
    try {
      const res = await fetch("/api/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lightningBugMode: next }),
      });
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      router.refresh();
    } catch (e) {
      setBugs(!next);
      setBugsError(e instanceof Error ? e.message : "Could not save lightning bug mode.");
    }
  }

  async function resetTours() {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const res = await fetch("/api/tours/seen", { method: "DELETE" });
      const body = (await res.json().catch(() => null)) as { reset?: number } | null;
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      setDone(body?.reset ?? 0);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reset the tours.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="divide-y rounded-2xl border bg-card lg:w-1/2">
      <div className="flex items-center gap-3 px-5 py-3">
        <Avatar name={profile.name} email={profile.email} image={profile.image} className="size-10" />
        <div className="min-w-0 text-sm">
          <span className="block truncate font-medium">{profile.name ?? profile.email}</span>
          {profile.name && <span className="block truncate text-xs text-muted-foreground">{profile.email}</span>}
          {profile.badges.length > 0 && (
            <span className="mt-1.5 flex flex-wrap gap-1">
              {profile.badges.map((badge) => (
                <span
                  key={badge}
                  className="inline-flex items-center gap-1 rounded-full bg-brand/10 px-2 py-0.5 text-[11px] font-medium text-brand"
                >
                  <ShieldCheck className="size-3" />
                  {badge}
                </span>
              ))}
            </span>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5">
        <span className="text-sm font-medium">Appearance</span>
        <div role="radiogroup" aria-label="Appearance" className="flex items-center gap-0.5 rounded-lg bg-muted p-0.5">
          {THEME_OPTIONS.map(({ value, label, Icon }) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={theme === value}
              aria-label={label}
              title={label}
              onClick={() => chooseTheme(value)}
              className={cn(
                "flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground [&_svg]:size-4",
                theme === value && "bg-background text-foreground shadow-sm",
              )}
            >
              <Icon />
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 px-5 py-2.5">
        <div className="flex items-center gap-2">
          <FloatingField
            id="preferred-name"
            label="Preferred name"
            wrapperClassName="w-56"
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && name !== savedName && !nameBusy && saveName()}
          />
          <Button variant="outline" size="sm" disabled={nameBusy || name === savedName} onClick={saveName}>
            {nameBusy && <Loader2 className="animate-spin" />}
            Save
          </Button>
        </div>
        <div className="text-sm">
          {nameSaved && (
            <span role="status" className="text-muted-foreground">
              Saved.
            </span>
          )}
          {nameError && (
            <span role="alert" className="text-destructive">
              {nameError}
            </span>
          )}
        </div>
      </div>
      <label className="flex cursor-pointer flex-wrap items-center justify-between gap-3 px-5 py-2.5">
        <span className="text-sm">
          <span className="font-medium">Lightning bug mode</span>
          {bugsError && (
            <span role="alert" className="ml-2 text-destructive">
              {bugsError}
            </span>
          )}
        </span>
        <input type="checkbox" className="size-4 accent-brand" checked={bugs} onChange={(e) => toggleBugs(e.target.checked)} />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5">
        <div className="text-sm">
          <span className="font-medium">Page tours</span>
          {done !== null && (
            <span role="status" className="ml-2 text-muted-foreground">
              {done === 1 ? "1 tour" : `${done} tours`} will play again.
            </span>
          )}
          {error && (
            <span role="alert" className="ml-2 text-destructive">
              {error}
            </span>
          )}
        </div>
        <Button variant="outline" size="sm" disabled={busy} onClick={resetTours}>
          {busy && <Loader2 className="animate-spin" />}
          Reset all tours
        </Button>
      </div>
    </div>
  );
}
