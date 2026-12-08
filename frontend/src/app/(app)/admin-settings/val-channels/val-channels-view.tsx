"use client";

/**
 * The Allow Channel Responses tab: the Slack channels Val answers in, a page
 * at a time, searched and sorted by the database. Val also answers direct
 * messages; anywhere else it says it cannot answer there.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Hash, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { HEADER_ROW, Pager, PlainHeader, SortHeader, TableSearch } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import { confirmDialog } from "@/components/ui/confirm";
import { useRequiredCheck } from "@/components/use-required-check";
import { Input } from "@/components/ui/input";
import { VAL_CHANNEL_LIMITS } from "@/db/schema";
import type { ValChannelSort } from "@/lib/list-specs";
import type { ListQuery, Page } from "@/lib/paging";
import { cn } from "@/lib/utils";
import { normalizeChannelName } from "@/lib/val/channel-values";

export type ValChannelRow = { id: string; name: string; note: string; createdAt: string; addedBy: string | null };

const API = "/api/settings/val-channels";

const ERRORS: Record<string, string> = {
  invalid: "Use the channel's name as Slack shows it, like enablement-team.",
  duplicate: "That channel is already on the list.",
  not_found: "That entry was already removed — reload the page.",
  forbidden: "Your own role changed — reload the page.",
};

export function ValChannelsView({ query, page }: { query: ListQuery<ValChannelSort>; page: Page<ValChannelRow> }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const sortProps = { sort: query.sort, dir: query.dir };

  async function send(key: string, url: string, init: RequestInit): Promise<boolean> {
    setBusy(key);
    setError(null);
    try {
      const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(ERRORS[body?.error ?? ""] ?? `Could not save (${res.status})`);
        return false;
      }
      router.refresh();
      return true;
    } catch {
      setError("Could not reach the server.");
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function remove(row: ValChannelRow) {
    const ok = await confirmDialog({
      title: `Stop Val answering in #${row.name}?`,
      description: "Val will tell anyone who tags it there that it can't answer in that channel.",
      confirmLabel: "Remove",
      destructive: true,
    });
    if (ok) await send(row.id, `${API}/${row.id}`, { method: "DELETE" });
  }

  return (
    <div className="space-y-4">
      <TableSearch value={query.q} placeholder="Search by channel, note or who added it" label="Search channels" />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="overflow-hidden rounded-2xl border bg-card shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full min-w-160 text-sm">
            <thead>
              <tr className={HEADER_ROW}>
                <SortHeader column="name" {...sortProps}>
                  Channel
                </SortHeader>
                <SortHeader column="note" {...sortProps}>
                  Note
                </SortHeader>
                <SortHeader column="addedBy" {...sortProps}>
                  Added by
                </SortHeader>
                <PlainHeader className="w-24" />
              </tr>
            </thead>
            <tbody>
              {page.rows.map((row) =>
                editing === row.id ? (
                  <EditRow
                    key={row.id}
                    row={row}
                    busy={busy === row.id}
                    onCancel={() => setEditing(null)}
                    onSave={async (values) => {
                      if (await send(row.id, `${API}/${row.id}`, { method: "PATCH", body: JSON.stringify(values) })) setEditing(null);
                    }}
                  />
                ) : (
                  <tr key={row.id} className="border-b transition-colors last:border-b-0 hover:bg-muted/30">
                    <td className="px-5 py-3 font-mono font-medium">
                      <span className="inline-flex items-center gap-1">
                        <Hash className="size-3.5 text-muted-foreground" />
                        {row.name}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-muted-foreground">{row.note || "—"}</td>
                    <td className="px-5 py-3 text-muted-foreground">{row.addedBy ?? "—"}</td>
                    <td className="px-5 py-3">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Edit #${row.name}`}
                          onClick={() => {
                            setError(null);
                            setEditing(row.id);
                          }}
                        >
                          <Pencil className="size-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Remove #${row.name}`}
                          disabled={busy === row.id}
                          className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => remove(row)}
                        >
                          {busy === row.id ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ),
              )}
              {adding ? (
                <EditRow
                  busy={busy === "new"}
                  onCancel={() => setAdding(false)}
                  onSave={async (values) => {
                    if (await send("new", API, { method: "POST", body: JSON.stringify(values) })) setAdding(false);
                  }}
                />
              ) : (
                <tr>
                  <td colSpan={4} className="px-5 py-3">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-muted-foreground"
                      onClick={() => {
                        setError(null);
                        setAdding(true);
                      }}
                    >
                      <Plus className="size-3.5" />
                      Add channel
                    </Button>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t empty:hidden">
          <Pager page={page} noun="channels" />
        </div>
      </div>
    </div>
  );
}

function EditRow({
  row,
  busy,
  onSave,
  onCancel,
}: {
  row?: ValChannelRow;
  busy: boolean;
  onSave: (values: { name: string; note: string }) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(row?.name ?? "");
  const [note, setNote] = useState(row?.note ?? "");
  const missing = new Set<string>();
  if (normalizeChannelName(name) === null) missing.add("name");
  const check = useRequiredCheck(missing);

  function submit() {
    if (!busy) check.run(() => onSave({ name, note }));
  }
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") submit();
    if (e.key === "Escape") onCancel();
  };

  return (
    <tr className="border-b bg-muted/20 last:border-b-0">
      <td className="px-5 py-2.5">
        <Input
          autoFocus
          value={name}
          maxLength={VAL_CHANNEL_LIMITS.name + 1}
          placeholder="enablement-team"
          aria-label="Channel"
          required
          spellCheck={false}
          {...check.flag("name")}
          className={cn("font-mono aria-invalid:shadow-[inset_0_-2px_0_var(--destructive)]", check.shake("name"))}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={keys}
        />
      </td>
      <td className="px-5 py-2.5" colSpan={2}>
        <Input
          value={note}
          maxLength={VAL_CHANNEL_LIMITS.note}
          placeholder="Who is in it (optional)"
          aria-label="Note"
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={keys}
        />
      </td>
      <td className="px-5 py-2.5">
        <div className="flex justify-end gap-1">
          <Button variant="ghost" size="icon" aria-label="Save" disabled={busy} onClick={submit}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
          </Button>
          <Button variant="ghost" size="icon" aria-label="Cancel" disabled={busy} onClick={onCancel}>
            <X className="size-3.5" />
          </Button>
        </div>
      </td>
    </tr>
  );
}
