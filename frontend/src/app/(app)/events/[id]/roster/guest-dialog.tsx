"use client";

/**
 * Adds someone from outside the company to the roster: a first and last name and a role at the least, in the space
 * the roster tab's "Add as" picks.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { AutoGrowTextarea } from "@/components/auto-grow-textarea";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { EVENT_LIMITS, type RosterAttendance } from "@/db/schema";
import { Labeled } from "./person-dialog";

const ERRORS: Record<string, string> = {
  invalid: "Give a first name, a last name and a role, and an email that is one.",
  exists: "Someone on the roster has that email.",
  full: "The roster is as long as it can be.",
};

export function GuestDialog({
  eventId,
  open,
  onOpenChange,
  tracks,
  attendance,
}: {
  eventId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tracks: { id: string; name: string }[];
  attendance: RosterAttendance;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <GuestForm eventId={eventId} tracks={tracks} attendance={attendance} onClose={() => onOpenChange(false)} />}
    </Dialog>
  );
}

function GuestForm({
  eventId,
  tracks,
  attendance,
  onClose,
}: {
  eventId: string;
  tracks: { id: string; name: string }[];
  attendance: RosterAttendance;
  onClose: () => void;
}) {
  const router = useRouter();
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [role, setRole] = useState("");
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState("");
  const [picked, setPicked] = useState<string[] | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setPending(true);
    setError(null);
    try {
      const res = await fetch(`/api/events/${eventId}/roster`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          guest: { firstName, lastName, role, email: email.trim() || null, notes },
          attendance,
          ...(picked ? { tracks: picked } : {}),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(ERRORS[body?.error ?? ""] ?? `Could not add them (${res.status}).`);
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
        <DialogTitle>Add a guest</DialogTitle>
      </DialogHeader>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        className="contents"
      >
        <DialogBody className="grid gap-4">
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
          <Labeled id="gd-notes" label="Notes">
            <AutoGrowTextarea id="gd-notes" value={notes} maxLength={EVENT_LIMITS.notes} onChange={(e) => setNotes(e.target.value)} />
          </Labeled>
          <p className="text-xs text-muted-foreground">With an email, they can sign in to answer the RSVP.</p>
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
          <Button type="submit" variant="brand" disabled={pending || !firstName.trim() || !lastName.trim() || !role.trim()}>
            {pending && <Loader2 className="animate-spin" />}
            Add
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
