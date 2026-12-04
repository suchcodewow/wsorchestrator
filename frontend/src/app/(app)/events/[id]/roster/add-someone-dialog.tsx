"use client";

/**
 * Adds someone to the roster by hand, as required or optional: an employee, picked by name or email, or a guest
 * from outside the company, with a first and last name and a role at the least. The rules never change either's
 * space, and an Ignored group never takes them off.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { AutoGrowTextarea } from "@/components/auto-grow-textarea";
import { EmployeePicker } from "@/components/employee-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { EVENT_LIMITS, ROSTER_ATTENDANCE, type RosterAttendance } from "@/db/schema";
import { cn } from "@/lib/utils";
import { SPACE_LABELS } from "../../roster-spaces-rows";
import { Labeled } from "./person-dialog";

const ERRORS: Record<string, string> = {
  invalid: "Give a first name, a last name and a role, and an email that is one.",
  not_employee: "Nobody active on the employee list has that email; add them as a guest instead.",
  exists: "They are on the roster already.",
  full: "The roster is as long as it can be.",
};

type Kind = "employee" | "guest";

export function AddSomeoneDialog({
  eventId,
  open,
  onOpenChange,
  tracks,
}: {
  eventId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tracks: { id: string; name: string }[];
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <AddForm eventId={eventId} tracks={tracks} onClose={() => onOpenChange(false)} />}
    </Dialog>
  );
}

function AddForm({ eventId, tracks, onClose }: { eventId: string; tracks: { id: string; name: string }[]; onClose: () => void }) {
  const router = useRouter();
  const [kind, setKind] = useState<Kind>("employee");
  const [attendance, setAttendance] = useState<RosterAttendance>("required");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [role, setRole] = useState("");
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState("");
  const [picked, setPicked] = useState<string[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Sends one addition; true once they are on the roster. */
  async function post(body: Record<string, unknown>): Promise<boolean> {
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`/api/events/${eventId}/roster`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, attendance, ...(picked ? { tracks: picked } : {}) }),
      });
      const result = await res.json().catch(() => null);
      if (!res.ok) {
        setError(ERRORS[result?.error ?? ""] ?? `Could not add them (${res.status}).`);
        return false;
      }
      router.refresh();
      onClose();
      return true;
    } catch {
      setError("Could not reach the server.");
      return false;
    } finally {
      setPending(false);
    }
  }

  const guestReady = firstName.trim() !== "" && lastName.trim() !== "" && role.trim() !== "";

  return (
    <DialogContent className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>Add someone</DialogTitle>
      </DialogHeader>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (kind === "guest" && guestReady) void post({ guest: { firstName, lastName, role, email: email.trim() || null, notes } });
        }}
        className="contents"
      >
        <DialogBody className="grid gap-4">
          <div role="tablist" aria-label="Who" className="inline-flex w-fit rounded-lg border bg-card p-0.5 shadow-xs">
            {(["employee", "guest"] as const).map((k) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={kind === k}
                onClick={() => {
                  setKind(k);
                  setError(null);
                }}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm transition-colors",
                  kind === k ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {k === "employee" ? "Employee" : "Guest"}
              </button>
            ))}
          </div>

          {kind === "employee" ? (
            <EmployeePicker
              id="add-employee"
              label="Employee"
              placeholder="Name or email"
              busy={pending}
              onAdd={(address) => post({ email: address })}
            />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <Labeled id="gd-first" label="First name">
                <Input
                  id="gd-first"
                  value={firstName}
                  maxLength={EVENT_LIMITS.personName}
                  onChange={(e) => setFirstName(e.target.value)}
                  required
                  autoFocus
                />
              </Labeled>
              <Labeled id="gd-last" label="Last name">
                <Input
                  id="gd-last"
                  value={lastName}
                  maxLength={EVENT_LIMITS.personName}
                  onChange={(e) => setLastName(e.target.value)}
                  required
                />
              </Labeled>
              <Labeled id="gd-role" label="Role">
                <Input
                  id="gd-role"
                  value={role}
                  maxLength={EVENT_LIMITS.role}
                  placeholder="Customer, speaker, partner"
                  onChange={(e) => setRole(e.target.value)}
                  required
                />
              </Labeled>
              <Labeled id="gd-email" label="Email (optional)">
                <Input id="gd-email" type="email" value={email} maxLength={320} onChange={(e) => setEmail(e.target.value)} />
              </Labeled>
            </div>
          )}

          <fieldset className="grid gap-1.5">
            <legend className="mb-1.5 text-sm font-medium">Space</legend>
            <div className="flex gap-4">
              {ROSTER_ATTENDANCE.map((a) => (
                <label key={a} className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="add-space"
                    checked={attendance === a}
                    onChange={() => setAttendance(a)}
                    className="size-3.5 accent-brand"
                  />
                  {SPACE_LABELS[a]}
                </label>
              ))}
            </div>
          </fieldset>

          {tracks.length > 1 && (
            <fieldset className="grid gap-1.5">
              <legend className="mb-1.5 text-sm font-medium">Tracks</legend>
              {tracks.map((t) => (
                <label key={t.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={picked === null || picked.includes(t.id)}
                    onChange={(e) => {
                      const now = picked ?? tracks.map((x) => x.id);
                      setPicked(e.target.checked ? [...now, t.id] : now.filter((x) => x !== t.id));
                    }}
                    className="size-3.5 accent-brand"
                  />
                  {t.name}
                </label>
              ))}
            </fieldset>
          )}

          {kind === "guest" && (
            <>
              <Labeled id="gd-notes" label="Notes">
                <AutoGrowTextarea id="gd-notes" value={notes} maxLength={EVENT_LIMITS.notes} onChange={(e) => setNotes(e.target.value)} />
              </Labeled>
              <p className="text-xs text-muted-foreground">With an email, they can sign in to answer the RSVP.</p>
            </>
          )}
        </DialogBody>
        {error && (
          <p role="alert" className="px-6 text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={pending} onClick={onClose}>
            Cancel
          </Button>
          {kind === "guest" && (
            <Button type="submit" variant="brand" disabled={pending || !guestReady}>
              {pending && <Loader2 className="animate-spin" />}
              Add
            </Button>
          )}
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
