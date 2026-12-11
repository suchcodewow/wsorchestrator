"use client";

/**
 * Adds someone to the roster by hand, laid out as the person dialog is: an employee, found by name or email, or a
 * guest from outside the company, with a first and last name and a role at the least; then each track as Required,
 * Optional or No, and notes. The rules never change what is picked here, and an Ignored group never takes them off.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { EmployeeMatches, useEmployeeSearch, type EmployeeCandidate } from "@/components/employee-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FloatingField, FloatingTextarea } from "@/components/ui/floating-field";
import { Select } from "@/components/ui/select";
import { useRequiredCheck } from "@/components/use-required-check";
import { EVENT_LIMITS, ROSTER_ATTENDANCE, type RosterAttendance } from "@/db/schema";
import { cn } from "@/lib/utils";
import { SPACE_LABELS } from "../../roster-spaces-rows";

const ERRORS: Record<string, string> = {
  invalid: "Give a first name, a last name and a role, and an email that is one.",
  not_employee: "Nobody active on the employee list has that email; add them as a guest instead.",
  exists: "They are on the roster already.",
  full: "The roster is as long as it can be.",
  unknown_track: "A track was removed; reload the page.",
};

type Kind = "employee" | "guest";

/** One track as they will have it. */
type Choice = RosterAttendance | "no";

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
  const [query, setQuery] = useState("");
  const [employee, setEmployee] = useState<EmployeeCandidate | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [role, setRole] = useState("");
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState("");
  /** Each track as they will have it; every one Required to start. */
  const [choices, setChoices] = useState<Record<string, Choice>>(() => Object.fromEntries(tracks.map((t) => [t.id, "required"])));
  /** Their type when the event has no tracks to pick. */
  const [attendance, setAttendance] = useState<RosterAttendance>("required");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const q = query.trim();
  const { matches } = useEmployeeSearch(q, kind === "employee" && q.length > 0 && !employee);

  const on = tracks.filter((t) => choices[t.id] !== "no");
  const missing = new Set<string>();
  if (kind === "employee" && !employee) missing.add("add-employee");
  if (kind === "guest") {
    if (!firstName.trim()) missing.add("ad-first");
    if (!lastName.trim()) missing.add("ad-last");
    if (!role.trim()) missing.add("ad-role");
  }
  // With no track they would not be on the roster at all.
  if (tracks.length > 0 && on.length === 0) for (const t of tracks) missing.add(`ad-track-${t.id}`);
  const check = useRequiredCheck(missing);

  async function add() {
    setPending(true);
    setError(null);
    const placement =
      tracks.length > 0
        ? {
            tracks: on.map((t) => t.id),
            trackAttendance: Object.fromEntries(on.map((t) => [t.id, choices[t.id]])),
            attendance: on.some((t) => choices[t.id] === "required") ? "required" : "optional",
          }
        : { attendance };
    const body =
      kind === "employee"
        ? { email: employee!.email, notes, ...placement }
        : { guest: { firstName, lastName, role, email: email.trim() || null, notes }, ...placement };
    try {
      const res = await fetch(`/api/events/${eventId}/roster`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await res.json().catch(() => null);
      if (!res.ok) {
        setError(ERRORS[result?.error ?? ""] ?? `Could not add them (${res.status}).`);
        return;
      }
      router.refresh();
      onClose();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setPending(false);
    }
  }

  return (
    <DialogContent className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>Add someone</DialogTitle>
      </DialogHeader>
      <form noValidate onSubmit={check.submit(add)} className="contents">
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
            <div className="relative">
              <FloatingField
                id="add-employee"
                label="Employee"
                required
                {...check.flag("add-employee")}
                wrapperClassName={check.shake("add-employee")}
                value={query}
                maxLength={320}
                autoComplete="off"
                spellCheck={false}
                autoFocus
                onChange={(e) => {
                  setQuery(e.target.value);
                  setEmployee(null);
                  setListOpen(true);
                }}
                onFocus={() => setListOpen(true)}
                onBlur={() => setListOpen(false)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && listOpen) {
                    e.stopPropagation();
                    setListOpen(false);
                  }
                }}
              />
              {listOpen && !employee && q.length > 0 && (
                <EmployeeMatches
                  matches={matches}
                  onChoose={(e) => {
                    setEmployee(e);
                    setQuery(`${e.fullName} <${e.email}>`);
                    setListOpen(false);
                  }}
                />
              )}
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <FloatingField
                id="ad-first"
                label="First name"
                value={firstName}
                maxLength={EVENT_LIMITS.personName}
                onChange={(e) => setFirstName(e.target.value)}
                required
                autoFocus
                {...check.flag("ad-first")}
                wrapperClassName={check.shake("ad-first")}
              />
              <FloatingField
                id="ad-last"
                label="Last name"
                value={lastName}
                maxLength={EVENT_LIMITS.personName}
                onChange={(e) => setLastName(e.target.value)}
                required
                {...check.flag("ad-last")}
                wrapperClassName={check.shake("ad-last")}
              />
              <FloatingField
                id="ad-role"
                label="Role"
                value={role}
                maxLength={EVENT_LIMITS.role}
                onChange={(e) => setRole(e.target.value)}
                required
                {...check.flag("ad-role")}
                wrapperClassName={check.shake("ad-role")}
              />
              <FloatingField
                id="ad-email"
                label="Email"
                type="email"
                value={email}
                maxLength={320}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          )}

          {tracks.length > 0 ? (
            <fieldset className="grid gap-1.5">
              <legend className={cn("mb-1.5 text-sm font-medium", check.tab(on.length === 0))}>Tracks</legend>
              {tracks.map((t) => (
                <div key={t.id} className="flex items-center justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate">{t.name}</span>
                  <Select
                    aria-label={t.name}
                    value={choices[t.id]}
                    onChange={(e) => setChoices({ ...choices, [t.id]: e.target.value as Choice })}
                    {...check.flag(`ad-track-${t.id}`)}
                    className={cn("h-8 w-32 bg-transparent px-2", check.shake(`ad-track-${t.id}`))}
                  >
                    {ROSTER_ATTENDANCE.map((a) => (
                      <option key={a} value={a}>
                        {SPACE_LABELS[a]}
                      </option>
                    ))}
                    <option value="no">No</option>
                  </Select>
                </div>
              ))}
            </fieldset>
          ) : (
            <div className="flex items-center justify-between gap-3 text-sm">
              <span>Type</span>
              <Select
                aria-label="Type"
                value={attendance}
                onChange={(e) => setAttendance(e.target.value as RosterAttendance)}
                className="h-8 w-32 bg-transparent px-2"
              >
                {ROSTER_ATTENDANCE.map((a) => (
                  <option key={a} value={a}>
                    {SPACE_LABELS[a]}
                  </option>
                ))}
              </Select>
            </div>
          )}

          <FloatingTextarea
            id="ad-notes"
            label="Notes"
            value={notes}
            maxLength={EVENT_LIMITS.notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          {kind === "guest" && <p className="text-xs text-muted-foreground">With an email, they can sign in to answer the RSVP.</p>}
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
          <Button type="submit" variant="brand" disabled={pending}>
            {pending && <Loader2 className="animate-spin" />}
            Add
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
