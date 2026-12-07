"use client";

/**
 * One person on the roster: whether they are on it, their type (required or optional), their tracks, notes,
 * why they cannot attend if they are required and declined, and a guest's own details.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { confirmDialog } from "@/components/ui/confirm";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FloatingField, FloatingTextarea } from "@/components/ui/floating-field";
import { EVENT_LIMITS, ROSTER_ATTENDANCE, type RosterAttendance } from "@/db/schema";
import type { RosterRow } from "@/lib/events/roster";
import { shiftDay } from "@/lib/events/track-dates";
import { formatDays } from "../../format";
import { SPACE_LABELS } from "../../roster-spaces-rows";

const ERRORS: Record<string, string> = {
  invalid: "Check the details: a guest needs a first name, a last name and a role.",
  unknown_track: "A track was removed; reload the page.",
  exists: "Someone else on the roster has that email.",
  hotel_dates: "Give both hotel dates, checking out after checking in, within the hotel's dates, or neither.",
  not_found: "They are no longer on the roster.",
  from_rules: "The rules put them on; take them off instead.",
};

export function PersonDialog({
  eventId,
  person,
  tracks,
  hotel,
  canEdit,
  onClose,
}: {
  eventId: string;
  person: RosterRow | null;
  tracks: { id: string; name: string }[];
  hotel: { from: string; to: string } | null;
  canEdit: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog open={person !== null} onOpenChange={(next) => !next && onClose()}>
      {person && (
        <PersonForm key={person.id} eventId={eventId} person={person} tracks={tracks} hotel={hotel} canEdit={canEdit} onClose={onClose} />
      )}
    </Dialog>
  );
}

function PersonForm({
  eventId,
  person: p,
  tracks,
  hotel,
  canEdit,
  onClose,
}: {
  eventId: string;
  person: RosterRow;
  tracks: { id: string; name: string }[];
  hotel: { from: string; to: string } | null;
  canEdit: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const [excluded, setExcluded] = useState(p.excluded);
  /** Their type, required or optional, as picked by hand, or null to follow the rules. */
  const [space, setSpace] = useState<RosterAttendance | null>(p.attendancePinned ? p.attendance : null);
  const [picked, setPicked] = useState<string[] | null>(p.tracksPinned ? p.tracks : null);
  const [notes, setNotes] = useState(p.notes);
  const [firstName, setFirstName] = useState(p.firstName);
  const [lastName, setLastName] = useState(p.lastName);
  const [role, setRole] = useState(p.role);
  const [email, setEmail] = useState(p.email ?? "");
  /** The days they check in and out as shown: what an organizer set, or else what they picked. Editing either sets both by hand. */
  const [arrival, setArrival] = useState(p.hotelArrival ?? "");
  const [departure, setDeparture] = useState(p.hotelDeparture ?? "");
  const [hotelTouched, setHotelTouched] = useState(false);
  const [pending, setPending] = useState<"save" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shownTracks = picked ?? p.tracks;

  async function save() {
    setPending("save");
    setError(null);
    const patch: Record<string, unknown> = { excluded, notes };
    if (picked !== null || p.tracksPinned) patch.tracks = picked;
    if (space !== (p.attendancePinned ? p.attendance : null)) patch.attendance = space;
    if (hotelTouched) Object.assign(patch, { hotelArrival: arrival || null, hotelDeparture: departure || null });
    if (p.external) Object.assign(patch, { firstName, lastName, role, email: email.trim() || null });
    try {
      const res = await fetch(`/api/events/${eventId}/roster/${p.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(ERRORS[body?.error ?? ""] ?? `Could not save (${res.status}).`);
        return;
      }
      router.refresh();
      onClose();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setPending(null);
    }
  }

  async function remove() {
    if (!(await confirmDialog({ title: `Remove ${p.name || p.email} from the roster?`, confirmLabel: "Remove", destructive: true })))
      return;
    setPending("delete");
    setError(null);
    try {
      const res = await fetch(`/api/events/${eventId}/roster/${p.id}`, { method: "DELETE" });
      const body = await res.json().catch(() => null);
      if (!res.ok && res.status !== 404) {
        setError(ERRORS[body?.error ?? ""] ?? `Could not remove them (${res.status}).`);
        return;
      }
      router.refresh();
      onClose();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setPending(null);
    }
  }

  const readOnly = !canEdit;

  return (
    <DialogContent className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{p.name || p.email}</DialogTitle>
        <DialogDescription>
          {[
            p.role,
            p.department,
            p.site,
            p.external ? "Guest" : null,
            { rule: "From the rules", leader: "A leader's choice", added: "Added by hand" }[p.source],
          ]
            .filter(Boolean)
            .join(" · ")}
        </DialogDescription>
      </DialogHeader>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        className="contents"
      >
        <DialogBody className="grid gap-4">
          {p.left && <p className="text-sm text-amber-700 dark:text-amber-400">Left the company since being added.</p>}
          {p.rsvp === false && p.declineReason && (
            <Labeled id="pd-reason" label="Why they cannot attend">
              <p id="pd-reason" className="text-sm whitespace-pre-wrap text-muted-foreground">
                {p.declineReason}
              </p>
            </Labeled>
          )}
          <fieldset className="grid gap-1.5">
            <legend className="mb-1.5 flex w-full items-center justify-between text-sm font-medium">
              Type
              {space !== null && canEdit && p.source !== "added" && (
                <button
                  type="button"
                  className="text-xs font-normal text-muted-foreground underline underline-offset-2"
                  onClick={() => setSpace(null)}
                >
                  Go back to the rules
                </button>
              )}
            </legend>
            <div className="flex gap-4">
              {ROSTER_ATTENDANCE.map((a) => (
                <label key={a} className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="pd-space"
                    disabled={readOnly}
                    checked={(space ?? p.attendance) === a}
                    onChange={() => setSpace(a)}
                    className="size-3.5 accent-brand"
                  />
                  {SPACE_LABELS[a]}
                </label>
              ))}
            </div>
          </fieldset>
          {p.external && (
            <div className="grid gap-3 sm:grid-cols-2">
              <FloatingField
                id="pd-first"
                label="First name"
                value={firstName}
                disabled={readOnly}
                maxLength={EVENT_LIMITS.personName}
                onChange={(e) => setFirstName(e.target.value)}
                required
              />
              <FloatingField
                id="pd-last"
                label="Last name"
                value={lastName}
                disabled={readOnly}
                maxLength={EVENT_LIMITS.personName}
                onChange={(e) => setLastName(e.target.value)}
                required
              />
              <FloatingField
                id="pd-role"
                label="Role"
                value={role}
                disabled={readOnly}
                maxLength={EVENT_LIMITS.role}
                onChange={(e) => setRole(e.target.value)}
                required
              />
              <FloatingField
                id="pd-email"
                label="Email"
                type="email"
                value={email}
                disabled={readOnly}
                maxLength={320}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          )}
          {tracks.length > 0 && (
            <fieldset className="grid gap-1.5">
              <legend className="mb-1.5 flex w-full items-center justify-between text-sm font-medium">
                Tracks
                {picked !== null && canEdit && (
                  <button
                    type="button"
                    className="text-xs font-normal text-muted-foreground underline underline-offset-2"
                    onClick={() => setPicked(null)}
                  >
                    Go back to the rules
                  </button>
                )}
              </legend>
              {tracks.map((t) => (
                <label key={t.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    disabled={readOnly}
                    checked={shownTracks.includes(t.id)}
                    onChange={(e) => setPicked(e.target.checked ? [...shownTracks, t.id] : shownTracks.filter((x) => x !== t.id))}
                    className="size-3.5 accent-brand"
                  />
                  {t.name}
                </label>
              ))}
            </fieldset>
          )}
          {hotel && (
            <fieldset className="grid gap-1.5">
              <legend className="mb-1.5 flex w-full items-center justify-between text-sm font-medium">
                Hotel
                {canEdit && (p.hotelSet || hotelTouched) && (
                  <button
                    type="button"
                    className="text-xs font-normal text-muted-foreground underline underline-offset-2"
                    onClick={() => {
                      setArrival(p.hotelSet ? "" : (p.hotelArrival ?? ""));
                      setDeparture(p.hotelSet ? "" : (p.hotelDeparture ?? ""));
                      setHotelTouched(p.hotelSet);
                    }}
                  >
                    {p.hotelSet ? "Go back to what they picked" : "Undo"}
                  </button>
                )}
              </legend>
              {p.hotelWindow ? (
                <p className="text-xs text-muted-foreground">
                  May check in and out {formatDays(p.hotelWindow.from, p.hotelWindow.to).replace(" – ", " to ")}; you may set any days
                  within the hotel&apos;s {formatDays(hotel.from, hotel.to).replace(" – ", " to ")}.
                </p>
              ) : null}
              <div className="grid gap-3 sm:grid-cols-2">
                <FloatingField
                  id="pd-arrival"
                  label="Check-in"
                  type="date"
                  value={arrival}
                  disabled={readOnly}
                  min={hotel.from}
                  max={shiftDay(hotel.to, -1)}
                  onChange={(e) => {
                    setArrival(e.target.value);
                    if (departure && e.target.value && departure <= e.target.value) setDeparture("");
                    setHotelTouched(true);
                  }}
                  className="datetime-field tabular-nums"
                />
                <FloatingField
                  id="pd-departure"
                  label="Check-out"
                  type="date"
                  value={departure}
                  disabled={readOnly}
                  min={arrival ? shiftDay(arrival, 1) : shiftDay(hotel.from, 1)}
                  max={hotel.to}
                  onChange={(e) => {
                    setDeparture(e.target.value);
                    setHotelTouched(true);
                  }}
                  className="datetime-field tabular-nums"
                />
              </div>
            </fieldset>
          )}
          <FloatingTextarea
            id="pd-notes"
            label="Notes"
            value={notes}
            disabled={readOnly}
            maxLength={EVENT_LIMITS.notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          {canEdit && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={excluded} onChange={(e) => setExcluded(e.target.checked)} className="size-4 accent-brand" />
              Take them off the roster; the rules will not put them back
            </label>
          )}
        </DialogBody>

        {error && (
          <p role="alert" className="px-6 text-sm text-destructive">
            {error}
          </p>
        )}

        <DialogFooter>
          {canEdit && p.source === "added" && (
            <Button
              type="button"
              variant="ghost"
              disabled={pending !== null}
              className="mr-auto text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
              onClick={remove}
            >
              {pending === "delete" ? <Loader2 className="animate-spin" /> : <Trash2 />}
              Remove
            </Button>
          )}
          <Button type="button" variant="ghost" disabled={pending !== null} onClick={onClose}>
            {canEdit ? "Cancel" : "Close"}
          </Button>
          {canEdit && (
            <Button type="submit" variant="brand" disabled={pending !== null}>
              {pending === "save" && <Loader2 className="animate-spin" />}
              Save
            </Button>
          )}
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

export function Labeled({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
    </div>
  );
}
