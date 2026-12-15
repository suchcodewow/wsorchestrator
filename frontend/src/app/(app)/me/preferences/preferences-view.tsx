"use client";

/** The preferences a person sets for themselves; for now, whether page tours play for them again. */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FloatingField } from "@/components/ui/floating-field";

export function PreferencesView({ initialName, initialLightningBugMode }: { initialName: string; initialLightningBugMode: boolean }) {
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
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5">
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
