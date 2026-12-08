"use client";

/**
 * One person on the roster: each track as required, optional or no (with no track they are off the roster), notes,
 * why they cannot attend if they are required and declined, and a guest's own details.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { confirmDialog } from "@/components/ui/confirm";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FloatingField, FloatingTextarea } from "@/components/ui/floating-field";
import { EVENT_LIMITS, ROSTER_ATTENDANCE, type RosterAttendance } from "@/db/schema";
import { Select } from "@/components/ui/select";
import type { RosterRow } from "@/lib/events/roster";
import { hotelWindow, shiftDay } from "@/lib/events/track-dates";
import { SPACE_LABELS } from "../../roster-spaces-rows";

/** One track as someone has it. */
type Choice = RosterAttendance | "no";

/** A track as the dialog needs it: its days, and whether Harness books a hotel for it. */
type DialogTrack = { id: string; name: string; startDate: string; endDate: string; hotel: boolean };

const dayDiff = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

const ERRORS: Record<string, string> = {
  invalid: "Check the details: a guest needs a first name, a last name and a role.",
  unknown_track: "A track was removed; reload the page.",
  exists: "Someone else on the roster has that email.",
  hotel_dates: "Give both hotel dates, checking out after checking in, or neither.",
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
  tracks: DialogTrack[];
  hotel: boolean;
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
  tracks: DialogTrack[];
  hotel: boolean;
  canEdit: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  /** Each track as they have it: required, optional, or no. Someone taken off the roster has none. */
  const [choices, setChoices] = useState<Record<string, Choice>>(() =>
    Object.fromEntries(
      tracks.map((t) => [t.id, !p.excluded && p.tracks.includes(t.id) ? (p.trackAttendance[t.id] ?? p.attendance) : "no"]),
    ),
  );
  const [touched, setTouched] = useState(false);
  /** Asked to go back to what the rules give them, tracks and types both. */
  const [toRules, setToRules] = useState(false);
  const [notes, setNotes] = useState(p.notes);
  const [firstName, setFirstName] = useState(p.firstName);
  const [lastName, setLastName] = useState(p.lastName);
  const [role, setRole] = useState(p.role);
  const [email, setEmail] = useState(p.email ?? "");
  /** The days they check in and out as shown: what an organizer set, or else what they picked. Editing either sets both by hand. */
  const shownArrival = p.hotelArrival ?? p.hotelWindow?.from ?? "";
  const shownDeparture = p.hotelDeparture ?? p.hotelWindow?.to ?? "";
  const [arrival, setArrival] = useState(shownArrival);
  const [departure, setDeparture] = useState(shownDeparture);
  const [hotelTouched, setHotelTouched] = useState(false);
  /** The days they may check in and out for the tracks as they stand now: they follow each track added or taken off. */
  const earlyDays = (() => {
    const own = tracks.filter((t) => t.hotel && !p.excluded && p.tracks.includes(t.id));
    if (!p.hotelWindow || own.length === 0) return 1;
    return Math.max(1, dayDiff(p.hotelWindow.from, own.map((t) => t.startDate).sort()[0]!));
  })();
  const windowFor = (c: Record<string, Choice>) =>
    hotelWindow(
      tracks.filter((t) => t.hotel && c[t.id] !== "no"),
      earlyDays,
    );
  const liveWindow = windowFor(choices);
  const [pending, setPending] = useState<"save" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setPending("save");
    setError(null);
    const patch: Record<string, unknown> = { notes };
    if (toRules) Object.assign(patch, { excluded: false, tracks: null, attendance: null });
    else if (touched) {
      const on = tracks.filter((t) => choices[t.id] !== "no");
      // With no track they are off the roster, and the rules do not put them back.
      Object.assign(patch, {
        excluded: on.length === 0,
        tracks: on.map((t) => t.id),
        trackAttendance: Object.fromEntries(on.map((t) => [t.id, choices[t.id]])),
      });
    }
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
                {(p.tracksPinned || p.attendancePinned || touched) && !toRules && canEdit && p.source !== "added" && (
                  <button
                    type="button"
                    className="text-xs font-normal text-muted-foreground underline underline-offset-2"
                    onClick={() => setToRules(true)}
                  >
                    Go back to the rules
                  </button>
                )}
                {toRules && <span className="text-xs font-normal text-muted-foreground">Follows the rules once saved</span>}
              </legend>
              {tracks.map((t) => (
                <div key={t.id} className="flex items-center justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate">{t.name}</span>
                  <Select
                    aria-label={`${t.name}`}
                    value={choices[t.id]}
                    disabled={readOnly}
                    onChange={(e) => {
                      const next = { ...choices, [t.id]: e.target.value as Choice };
                      setChoices(next);
                      if (!p.hotelSet && !hotelTouched) {
                        // Unless an organizer set the days by hand, they move with the window: what sat on its edge follows it, and nothing stays outside.
                        const was = windowFor(choices);
                        const now = windowFor(next);
                        if (now) {
                          const follow = (day: string, edge: "from" | "to") =>
                            !day || day === was?.[edge] ? now[edge] : day < now.from ? now.from : day > now.to ? now.to : day;
                          setArrival(follow(arrival, "from"));
                          setDeparture(follow(departure, "to"));
                        }
                      }
                      setTouched(true);
                      setToRules(false);
                    }}
                    className="h-8 w-32 bg-transparent px-2"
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
          )}
          {hotel && (liveWindow || p.hotelSet) && (
            <fieldset className="grid gap-1.5">
              <legend className="mb-1.5 flex w-full items-center justify-between text-sm font-medium">
                Hotel
                {canEdit && (p.hotelSet || hotelTouched) && (
                  <button
                    type="button"
                    className="text-xs font-normal text-muted-foreground underline underline-offset-2"
                    onClick={() => {
                      setArrival(p.hotelSet ? (p.hotelWindow?.from ?? "") : shownArrival);
                      setDeparture(p.hotelSet ? (p.hotelWindow?.to ?? "") : shownDeparture);
                      setHotelTouched(p.hotelSet);
                    }}
                  >
                    {p.hotelSet ? "Go back to what they picked" : "Undo"}
                  </button>
                )}
              </legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <FloatingField
                  id="pd-arrival"
                  label="Allowed check-in"
                  type="date"
                  value={arrival}
                  disabled={readOnly}
                  max={liveWindow?.from}
                  onChange={(e) => {
                    setArrival(e.target.value);
                    if (departure && e.target.value && departure <= e.target.value) setDeparture("");
                    setHotelTouched(true);
                  }}
                  className="datetime-field tabular-nums"
                />
                <FloatingField
                  id="pd-departure"
                  label="Allowed check-out"
                  type="date"
                  value={departure}
                  disabled={readOnly}
                  min={liveWindow?.to ?? (arrival ? shiftDay(arrival, 1) : undefined)}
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
