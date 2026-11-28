"use client";

/** Adds a session to an event's track-day, or changes or removes one. Where it sits is changed on the board, by dragging. */

import { useState } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { AutoGrowTextarea } from "@/components/auto-grow-textarea";
import { QUESTION_SELECT } from "@/components/question-list-editor";
import { Button } from "@/components/ui/button";
import { confirmDialog } from "@/components/ui/confirm";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { EVENT_LIMITS, SCHEDULE_LIMITS, SESSION_COLORS, type SessionColor } from "@/db/schema";
import type { EventScheduleTrack } from "@/lib/events/schedule";
import { SESSION_EMOJI, SESSION_STYLES } from "@/lib/scheduler/session-style";
import { formatClock, formatLength } from "@/lib/scheduler/timeline";
import { cn } from "@/lib/utils";
import type { EventCard } from "./event-days";

export type EventSessionTarget =
  { mode: "new"; trackId: string; day: number; start: number; lane?: number; minutes?: number } | { mode: "edit"; session: EventCard };

const ERRORS: Record<string, string> = {
  invalid: "Give it a name and a length on the quarter hour.",
  no_day: "That day is past the track's last.",
  day_full: "That day has as many sessions as it can.",
  no_room: "It would push another session later; make room first.",
  past_midnight: "It would run past midnight.",
  unknown_room: "That room is not one of the event's facility's.",
  not_found: "Someone removed this session.",
};

export function EventSessionDialog({
  target,
  onClose,
  ...rest
}: {
  target: EventSessionTarget | null;
  onClose: () => void;
  eventId: string;
  tracks: EventScheduleTrack[];
  rooms: { id: string; name: string }[];
  canEdit: boolean;
  /** Saves any moves still waiting, before this changes the schedule. */
  flush: () => Promise<boolean>;
  onChanged: () => Promise<void>;
}) {
  return (
    <Dialog open={target !== null} onOpenChange={(next) => !next && onClose()}>
      {target && (
        <SessionForm
          key={target.mode === "edit" ? target.session.id : `${target.trackId}:${target.day}:${target.start}`}
          target={target}
          onClose={onClose}
          {...rest}
        />
      )}
    </Dialog>
  );
}

function SessionForm({
  target,
  onClose,
  eventId,
  tracks,
  rooms,
  canEdit,
  flush,
  onChanged,
}: {
  target: EventSessionTarget;
  onClose: () => void;
  eventId: string;
  tracks: EventScheduleTrack[];
  rooms: { id: string; name: string }[];
  canEdit: boolean;
  flush: () => Promise<boolean>;
  onChanged: () => Promise<void>;
}) {
  const s = target.mode === "edit" ? target.session : null;
  const [name, setName] = useState(s?.name ?? "");
  const [emoji, setEmoji] = useState(s?.emoji ?? "");
  const [color, setColor] = useState<SessionColor>(s?.color ?? "slate");
  const [minutes, setMinutes] = useState(s?.minutes ?? (target.mode === "new" ? (target.minutes ?? 60) : 60));
  const [roomId, setRoomId] = useState<string | null>(s?.roomId ?? null);
  const [presenter, setPresenter] = useState(s?.presenter ?? "");
  const [description, setDescription] = useState(s?.description ?? "");
  const [pending, setPending] = useState<"save" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const trackId = target.mode === "edit" ? (target.session.track as string) : target.trackId;
  const day = target.mode === "edit" ? target.session.day : target.day;
  const start = target.mode === "edit" ? target.session.start : target.start;
  const track = tracks.find((t) => t.id === trackId);

  async function save() {
    setPending("save");
    setError(null);
    try {
      if (!(await flush())) {
        setError("Moves on the board have not saved yet; try again.");
        return;
      }
      const look = { name, emoji, color, minutes, roomId, presenter, description };
      const res =
        target.mode === "edit"
          ? await fetch(`/api/events/${eventId}/sessions/${target.session.id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(look),
            })
          : await fetch(`/api/events/${eventId}/sessions`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ trackId, day, start, lane: target.lane ?? 0, ...look }),
            });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(ERRORS[body?.error ?? ""] ?? `Could not save (${res.status}).`);
        return;
      }
      await onChanged();
      onClose();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setPending(null);
    }
  }

  async function remove() {
    if (target.mode !== "edit") return;
    if (!(await confirmDialog({ title: `Remove ${target.session.name}?`, confirmLabel: "Remove", destructive: true }))) return;
    setPending("delete");
    setError(null);
    try {
      await flush();
      const res = await fetch(`/api/events/${eventId}/sessions/${target.session.id}`, { method: "DELETE" });
      if (!res.ok && res.status !== 404) {
        setError(`Could not remove it (${res.status}).`);
        return;
      }
      await onChanged();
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
        <DialogTitle>{s ? s.name : "New session"}</DialogTitle>
        <DialogDescription>
          {track?.name ?? "A removed track"}, day {track ? track.startDay + day - 1 : day}, {formatClock(start)} for {formatLength(minutes)}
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
          <div className="grid gap-1.5">
            <label htmlFor="es-name" className="text-sm font-medium">
              Name
            </label>
            <Input
              id="es-name"
              value={name}
              disabled={readOnly}
              maxLength={SCHEDULE_LIMITS.name}
              onChange={(e) => setName(e.target.value)}
              required
              autoFocus
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-[1fr_auto]">
            <div className="grid gap-1.5">
              <label htmlFor="es-presenter" className="text-sm font-medium">
                Presenter
              </label>
              <Input
                id="es-presenter"
                value={presenter}
                disabled={readOnly}
                maxLength={EVENT_LIMITS.presenter}
                onChange={(e) => setPresenter(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="es-minutes" className="text-sm font-medium">
                Minutes
              </label>
              <Input
                id="es-minutes"
                type="number"
                min={SCHEDULE_LIMITS.slot}
                max={600}
                step={SCHEDULE_LIMITS.slot}
                value={minutes}
                disabled={readOnly}
                onChange={(e) => setMinutes(Number(e.target.value) || SCHEDULE_LIMITS.slot)}
                className="w-28 tabular-nums"
              />
            </div>
          </div>
          {rooms.length > 0 && (
            <div className="grid gap-1.5">
              <label htmlFor="es-room" className="text-sm font-medium">
                Room
              </label>
              <select
                id="es-room"
                value={roomId ?? ""}
                disabled={readOnly}
                onChange={(e) => setRoomId(e.target.value || null)}
                className={QUESTION_SELECT}
              >
                <option value="">None</option>
                {rooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="grid gap-1.5">
            <span className="text-sm font-medium">Look</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {SESSION_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  disabled={readOnly}
                  aria-label={SESSION_STYLES[c].label}
                  aria-pressed={color === c}
                  onClick={() => setColor(c)}
                  className={cn(
                    "size-6 rounded-full ring-offset-2 ring-offset-background",
                    SESSION_STYLES[c].dot,
                    color === c && "ring-2 ring-ring",
                  )}
                />
              ))}
              <select
                aria-label="Emoji"
                value={emoji}
                disabled={readOnly}
                onChange={(e) => setEmoji(e.target.value)}
                className={cn(QUESTION_SELECT, "ml-2 w-20")}
              >
                <option value="">None</option>
                {SESSION_EMOJI.map((e) => (
                  <option key={e} value={e}>
                    {e}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid gap-1.5">
            <label htmlFor="es-description" className="text-sm font-medium">
              Description
            </label>
            <AutoGrowTextarea
              id="es-description"
              value={description}
              disabled={readOnly}
              maxLength={SCHEDULE_LIMITS.description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
        </DialogBody>

        {error && (
          <p role="alert" className="px-6 text-sm text-destructive">
            {error}
          </p>
        )}

        <DialogFooter>
          {s && canEdit && (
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
            <Button type="submit" variant="brand" disabled={pending !== null || !name.trim()}>
              {pending === "save" && <Loader2 className="animate-spin" />}
              {s ? "Save" : "Add session"}
            </Button>
          )}
        </DialogFooter>
      </form>
    </DialogContent>
  );
}
