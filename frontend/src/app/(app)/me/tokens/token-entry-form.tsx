"use client";

/** Paste a Harness token to save it; the account comes from the token itself. */

import { useState } from "react";
import { Eye, EyeOff, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { FloatingField } from "@/components/ui/floating-field";
import { useRequiredCheck } from "@/components/use-required-check";
import { MAX_HARNESS_TOKENS_PER_USER } from "@/db/schema";

export function TokenEntryForm({
  disabled,
  full,
  saving,
  onSave,
}: {
  /** No encryption key, so nothing can be stored. */
  disabled: boolean;
  /** At `MAX_HARNESS_TOKENS_PER_USER` already. */
  full: boolean;
  saving: boolean;
  /** Resolves true once saved, which clears the field. */
  onSave: (token: string) => Promise<boolean>;
}) {
  const [token, setToken] = useState("");
  const [reveal, setReveal] = useState(false);
  const trimmed = token.trim();
  const closed = disabled || full;
  const missing = new Set<string>();
  if (trimmed.length === 0) missing.add("token-entry");
  const check = useRequiredCheck(missing);

  async function save() {
    if (closed || saving) return;
    if (await onSave(trimmed)) {
      setToken("");
      setReveal(false);
    }
  }

  return (
    <Card>
      <CardContent className="py-5">
        <form noValidate onSubmit={check.submit(save)} className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-64 flex-1">
              <FloatingField
                id="token-entry"
                label="Harness platform token (pat.xxxxxxxx.xxxxxxxx.xxxxxxxx)"
                type={reveal ? "text" : "password"}
                value={token}
                autoComplete="off"
                spellCheck={false}
                disabled={closed}
                required
                {...check.flag("token-entry")}
                wrapperClassName={check.shake("token-entry")}
                className="pr-12 font-mono"
                onChange={(e) => setToken(e.target.value)}
              />
              <button
                type="button"
                onClick={() => setReveal((r) => !r)}
                aria-label={reveal ? "Hide token" : "Show token"}
                className="absolute right-0 top-0 flex h-14 w-11 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
              >
                {reveal ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>

            <Button type="submit" disabled={closed || saving}>
              {saving ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
              Save
            </Button>
          </div>

          <p className="text-xs text-muted-foreground">
            {full
              ? `${MAX_HARNESS_TOKENS_PER_USER} saved tokens is the limit — remove one first.`
              : "Nothing else to fill in — the account comes from the token."}
          </p>
        </form>
      </CardContent>
    </Card>
  );
}
