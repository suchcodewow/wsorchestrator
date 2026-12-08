"use client";

/**
 * Feature flag groups a workshop can turn on in its Harness account, either the
 * site's own or one account's, which is all the two differ by.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { Loader2, Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { confirmDialog } from "@/components/ui/confirm";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { FloatingField, FloatingTextarea } from "@/components/ui/floating-field";
import { useRequiredCheck } from "@/components/use-required-check";
import { FEATURE_FLAG_LIMITS } from "@/db/schema";
import { HEADER_ROW, LINK_ROW, Pager, PlainHeader, SortHeader, TableSearch, useRowLink } from "@/components/data-table";
import type { FlagGroupRow } from "@/lib/feature-flag-groups";
import type { FlagGroupSort } from "@/lib/list-specs";
import type { ListQuery, Page } from "@/lib/paging";
import { riseChild, staggerParent } from "@/lib/motion";
import { cn } from "@/lib/utils";

const ERRORS: Record<string, string> = {
  invalid_name: `Give the group a name of up to ${FEATURE_FLAG_LIMITS.name} characters.`,
  invalid_flag: "A feature flag identifier holds letters, digits, underscores, dots, dollars and hyphens.",
  too_many: `A group holds at most ${FEATURE_FLAG_LIMITS.flags} flags.`,
  duplicate: "A group with that name is already on the list.",
  malformed: "That form was incomplete — reload the page and try again.",
  not_found: "That group was already removed — reload the page.",
  forbidden: "Your own role changed — reload the page.",
};

const message = (error: string | undefined, status: number) => ERRORS[error ?? ""] ?? `Could not save (${status})`;

const FLAG = /^[A-Za-z0-9_][A-Za-z0-9_.$-]*$/;

const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

/** How many flags a row shows before it says how many more there are. */
const SHOWN_FLAGS = 4;

export function FlagGroupsView({
  query,
  page,
  mine = false,
}: {
  query: ListQuery<FlagGroupSort>;
  page: Page<FlagGroupRow>;
  /** True on My settings, where the groups are one account's own. */
  mine?: boolean;
}) {
  const api = mine ? "/api/me/flag-groups" : "/api/workshop-settings/flag-groups";
  const groups = page.rows;
  const sortProps = { sort: query.sort, dir: query.dir };
  const router = useRouter();
  const rowLink = useRowLink();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** The group open in the dialog: a row, "new", or nothing. */
  const [editing, setEditing] = useState<FlagGroupRow | "new" | null>(null);

  async function send(key: string, url: string, init: RequestInit): Promise<string | null> {
    setBusy(key);
    try {
      const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json" } });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        return message(body?.error, res.status);
      }
      router.refresh();
      return null;
    } catch {
      return "Could not reach the server.";
    } finally {
      setBusy(null);
    }
  }

  async function remove(row: FlagGroupRow) {
    const ok = await confirmDialog({
      title: `Delete ${row.name}?`,
      description: "Workshops booked with it build without it. Flags it already turned on stay on in Harness.",
      confirmLabel: "Delete",
      destructive: true,
    });
    if (!ok) return;
    setError(await send(row.id, `${api}/${row.id}`, { method: "DELETE" }));
  }

  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-6">
      <motion.div variants={riseChild}>
        <h2 className="text-xl font-medium tracking-tight">{mine ? "My feature flags" : "Feature flags"}</h2>
      </motion.div>

      {error && (
        <motion.p variants={riseChild} role="alert" className="text-sm text-destructive">
          {error}
        </motion.p>
      )}

      <motion.div variants={riseChild} className="flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          onClick={() => {
            setError(null);
            setEditing("new");
          }}
        >
          <Plus className="size-3.5" />
          Add group
        </Button>
        <div className="min-w-64 flex-1">
          <TableSearch value={query.q} placeholder="Search by name, description or flag" label="Search feature flag groups" />
        </div>
      </motion.div>

      <motion.div variants={riseChild} className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-160 text-sm">
            <thead>
              <tr className={HEADER_ROW}>
                <SortHeader column="name" {...sortProps}>
                  Group
                </SortHeader>
                <SortHeader column="flags" {...sortProps}>
                  Flags
                </SortHeader>
                <SortHeader column="updatedAt" {...sortProps}>
                  Updated
                </SortHeader>
                <SortHeader column="updatedBy" {...sortProps}>
                  By
                </SortHeader>
                <PlainHeader className="w-14" />
              </tr>
            </thead>
            <tbody>
              {groups.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-muted-foreground">
                    {query.q
                      ? "No feature flag groups match."
                      : mine
                        ? "No feature flag groups of your own yet."
                        : "No feature flag groups yet."}
                  </td>
                </tr>
              )}

              {groups.map((row) => (
                <tr key={row.id} className={LINK_ROW} onClick={rowLink(() => setEditing(row))}>
                  <td className="px-5 py-3 align-top">
                    <button type="button" className="text-left font-medium group-hover:underline" onClick={() => setEditing(row)}>
                      {row.name}
                    </button>
                    {row.description && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{row.description}</p>}
                  </td>
                  <td className="px-5 py-3 align-top">
                    <div className="flex flex-wrap gap-1">
                      {row.flags.slice(0, SHOWN_FLAGS).map((flag) => (
                        <span key={flag} className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                          {flag}
                        </span>
                      ))}
                      {row.flags.length > SHOWN_FLAGS && (
                        <span className="px-1 py-0.5 text-xs text-muted-foreground">+{row.flags.length - SHOWN_FLAGS} more</span>
                      )}
                      {row.flags.length === 0 && <span className="text-xs text-muted-foreground">none</span>}
                    </div>
                  </td>
                  <td className="px-5 py-3 align-top text-muted-foreground">{shortDate(row.updatedAt)}</td>
                  <td className="px-5 py-3 align-top text-muted-foreground">{row.updatedBy ?? "—"}</td>
                  <td className="px-5 py-3 align-top">
                    <div className="flex justify-end">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Delete ${row.name}`}
                        disabled={busy === row.id}
                        className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => remove(row)}
                      >
                        {busy === row.id ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="border-t empty:hidden">
          <Pager page={page} noun="groups" />
        </div>
      </motion.div>

      <FlagGroupDialog
        key={editing === null ? "closed" : editing === "new" ? "new" : editing.id}
        group={editing}
        busy={busy === "dialog"}
        onClose={() => setEditing(null)}
        onSave={async (body) => {
          const row = editing === "new" ? null : editing;
          const failed = await send("dialog", row ? `${api}/${row.id}` : api, {
            method: row ? "PATCH" : "POST",
            body: JSON.stringify(body),
          });
          if (!failed) setEditing(null);
          return failed;
        }}
      />
    </motion.div>
  );
}

type GroupBody = { name: string; description: string; flags: string[] };

function FlagGroupDialog({
  group,
  busy,
  onClose,
  onSave,
}: {
  group: FlagGroupRow | "new" | null;
  busy: boolean;
  onClose: () => void;
  onSave: (body: GroupBody) => Promise<string | null>;
}) {
  const row = group === "new" ? null : group;
  const [name, setName] = useState(row?.name ?? "");
  const [description, setDescription] = useState(row?.description ?? "");
  const [flags, setFlags] = useState<string[]>(row && row.flags.length > 0 ? row.flags : [""]);
  const [error, setError] = useState<string | null>(null);

  const filled = flags.map((f) => f.trim()).filter((f) => f.length > 0);
  const badFlag = filled.find((f) => !FLAG.test(f) || f.length > FEATURE_FLAG_LIMITS.flag);
  const flagBad = (flag: string) => flag.trim().length > 0 && !FLAG.test(flag.trim());
  const missing = new Set<string>();
  if (name.trim().length === 0) missing.add("ffg-name");
  flags.forEach((flag, i) => {
    if (flagBad(flag) || flag.trim().length > FEATURE_FLAG_LIMITS.flag) missing.add(`ffg-flag-${i}`);
  });
  if (filled.length > FEATURE_FLAG_LIMITS.flags) missing.add("ffg-flags");
  const check = useRequiredCheck(missing);

  const setFlag = (i: number, value: string) => setFlags((prev) => prev.map((f, j) => (j === i ? value : f)));

  async function submit() {
    if (busy) return;
    setError(await onSave({ name: name.trim(), description: description.trim(), flags: filled }));
  }

  return (
    <Dialog open={group !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{row ? `Edit ${row.name}` : "Add a feature flag group"}</DialogTitle>
        </DialogHeader>

        <form className="contents" onSubmit={check.submit(submit)}>
          <DialogBody className="grid gap-4">
            <div className="grid gap-1.5">
              <FloatingField
                id="ffg-name"
                label="Name"
                required
                {...check.flag("ffg-name")}
                wrapperClassName={check.shake("ffg-name")}
                autoFocus
                value={name}
                maxLength={FEATURE_FLAG_LIMITS.name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className="grid gap-1.5">
              <FloatingTextarea
                id="ffg-description"
                label="Description"
                value={description}
                maxLength={FEATURE_FLAG_LIMITS.description}
                rows={2}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <fieldset className="grid gap-2">
              <legend className="mb-1.5 text-sm font-medium">Feature flags</legend>
              {flags.map((flag, i) => (
                <div key={i} className="flex items-center gap-1">
                  <Input
                    value={flag}
                    maxLength={FEATURE_FLAG_LIMITS.flag}
                    placeholder="FLAG_IDENTIFIER"
                    aria-label={`Feature flag ${i + 1}`}
                    {...check.flag(`ffg-flag-${i}`)}
                    spellCheck={false}
                    className={cn("font-mono aria-invalid:shadow-[inset_0_-2px_0_var(--destructive)]", check.shake(`ffg-flag-${i}`))}
                    onChange={(e) => setFlag(i, e.target.value)}
                    onPaste={(e) => {
                      // A pasted list becomes one row per flag.
                      const parts = e.clipboardData
                        .getData("text")
                        .split(/[\s,]+/)
                        .filter(Boolean);
                      if (parts.length < 2) return;
                      e.preventDefault();
                      setFlags((prev) => [...prev.slice(0, i), ...parts, ...prev.slice(i + 1)].filter((f) => f.trim().length > 0));
                    }}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove feature flag ${i + 1}`}
                    className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => setFlags((prev) => (prev.length === 1 ? [""] : prev.filter((_, j) => j !== i)))}
                  >
                    <X className="size-3.5" />
                  </Button>
                </div>
              ))}
              <div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={flags.length >= FEATURE_FLAG_LIMITS.flags}
                  onClick={() => setFlags((prev) => [...prev, ""])}
                >
                  <Plus className="size-3.5" />
                  Add flag
                </Button>
              </div>
              {badFlag && <p className="text-xs text-destructive">{ERRORS.invalid_flag}</p>}
            </fieldset>

            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </DialogBody>

          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="brand" disabled={busy}>
              {busy && <Loader2 className="animate-spin" />}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
