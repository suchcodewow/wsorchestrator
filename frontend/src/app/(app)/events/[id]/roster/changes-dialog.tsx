"use client";

/** Whom a refresh would add and drop, the first 100 of each, without changing anything. */

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { RosterChanges } from "@/lib/events/roster";

export function ChangesDialog({ eventId, onClose }: { eventId: string; onClose: () => void }) {
  const [changes, setChanges] = useState<RosterChanges | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`/api/events/${eventId}/roster/changes`, { signal: ctrl.signal, cache: "no-store" })
      .then(async (res) => (res.ok ? setChanges(await res.json()) : setError(`Could not work it out (${res.status}).`)))
      .catch(() => !ctrl.signal.aborted && setError("Could not reach the server."));
    return () => ctrl.abort();
  }, [eventId]);

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {changes
              ? `${changes.joining.total.toLocaleString()} would join, ${changes.leaving.total.toLocaleString()} would drop`
              : "What a refresh would change"}
          </DialogTitle>
        </DialogHeader>
        <DialogBody className="grid gap-4 sm:grid-cols-2">
          {error ? (
            <p className="text-sm text-destructive">{error}</p>
          ) : !changes ? (
            <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground sm:col-span-2" />
          ) : (
            <>
              <List
                title="Joining"
                total={changes.joining.total}
                people={changes.joining.people.map((p) => ({
                  key: p.email,
                  name: p.fullName,
                  detail: [p.title, p.department].filter(Boolean).join(" · "),
                }))}
              />
              <List
                title="Dropping"
                total={changes.leaving.total}
                people={changes.leaving.people.map((p) => ({ key: p.email, name: p.name || p.email, detail: p.email }))}
              />
            </>
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function List({ title, total, people }: { title: string; total: number; people: { key: string; name: string; detail: string }[] }) {
  return (
    <section className="grid content-start gap-1.5">
      <h3 className="text-sm font-medium">
        {title} <span className="text-muted-foreground tabular-nums">{total.toLocaleString()}</span>
      </h3>
      {people.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nobody.</p>
      ) : (
        <ul className="max-h-80 divide-y overflow-y-auto rounded-lg border">
          {people.map((p) => (
            <li key={p.key} className="px-3 py-1.5 text-sm">
              <div className="truncate font-medium">{p.name}</div>
              {p.detail && <div className="truncate text-xs text-muted-foreground">{p.detail}</div>}
            </li>
          ))}
          {total > people.length && (
            <li className="px-3 py-1.5 text-xs text-muted-foreground">and {(total - people.length).toLocaleString()} more</li>
          )}
        </ul>
      )}
    </section>
  );
}
