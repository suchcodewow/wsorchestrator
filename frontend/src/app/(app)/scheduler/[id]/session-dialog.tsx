"use client";

/**
 * Adding or changing one session: what it is, who it is taught to, who leads
 * it and who else teaches, and which rooms it takes. Anyone or any room
 * already busy at that time, here or on any other bootcamp or event, is shown
 * in red with what they are busy with, and can still be added. Attendees taught something else beside it on their class
 * or SE track are shown in red too, but it still saves, as a moved session
 * does. Its comments are on a tab of their own, and a breakout's assessment,
 * its groups and each instructor's room on a third. A viewer sees the same, without the
 * controls.
 */

import { useMemo, useState, type KeyboardEvent } from "react";
import { AlertTriangle, ChevronDown, Crown, Loader2, Presentation, Trash2 } from "lucide-react";
import { SessionLookFields, type SessionLook } from "@/components/session-look-fields";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { SCHEDULE_LIMITS, type ScheduleTrack, type SessionAudience } from "@/db/schema";
import type { RoomRow } from "@/lib/scheduler/facilities";
import type { GroupRow } from "@/lib/scheduler/groups";
import type { BreakoutAssessment, Instructor, SessionRow, StaffRow } from "@/lib/scheduler/schedule";
import { SESSION_STYLES } from "@/lib/scheduler/session-style";
import type { SessionTypeRow } from "@/lib/scheduler/session-types";
import {
  AUDIENCE_LABELS,
  GROUP_NAMES,
  KIND_LABELS,
  audienceClashes,
  busyDuring,
  defaultAudience,
  formatClock,
  formatLength,
  nextStart,
  roomAt,
  type Clash,
  type Placed,
} from "@/lib/scheduler/timeline";
import { cn } from "@/lib/utils";
import { formatDate } from "../../cohort-settings/format";
import { BreakoutGroups, keptGroups } from "./breakout-groups";
import { Comments } from "./comments";
import { dayOf, locate, type Days } from "./days";
import { dateOf, describeOn, scheduleDay, trackLabel, type ScheduleHost } from "./host";
import { confirmDialog, noticeDialog } from "@/components/ui/confirm";

export type SessionTarget =
  /** `start` is the unscheduled time it was added in; without one it goes after the last session of the day. */
  | {
      mode: "new";
      track: ScheduleTrack;
      day: number;
      start?: number;
      /** Beside the sessions it overlaps, from the + at a card's edge or unscheduled time beside one; the main line when left out. */
      lane?: number;
      /** How long it starts out: the card it is put beside, or the unscheduled time it fills. */
      minutes?: number;
    }
  | { mode: "edit"; session: SessionRow };

const ERRORS: Record<string, string> = {
  invalid: "Give it a name, and a length in whole quarter hours.",
  not_found: "That session was removed — reload the page.",
  no_day: "That track does not run on that day.",
  day_full: `That day already holds ${SCHEDULE_LIMITS.sessionsPerDay} sessions.`,
  past_midnight: "That would push the day past midnight.",
  no_room: "It would run into the next session — make it shorter.",
  no_leader: "Pick one leader.",
  unknown_room: "That room is not at this bootcamp's facility any more — reload the page.",
  shared_room: "Two instructors cannot share a breakout room.",
  unknown_type: "That session type was removed — pick another.",
  unknown_assessment: "That assessment was removed, or is for the other stage — pick another on Breakout Assignments.",
  forbidden: "Your role changed — reload the page.",
};

const GROUP_ERRORS: Record<string, string> = {
  not_breakout: "it is no longer a breakout",
  not_staff: "someone in them is no longer one of its instructors",
  not_attendee: "someone in them is no longer in the class",
  not_found: "the session was removed",
};

type Tab = "session" | "comments" | "groups";
const TAB_LABELS: Record<Tab, string> = { session: "Session", comments: "Comments", groups: "Breakout Assignments" };

const BLANK: SessionLook = { kind: "main", name: "", emoji: "", color: "slate", minutes: 60, description: "" };

const lookOf = (s: SessionLook): SessionLook => ({
  kind: s.kind,
  name: s.name,
  emoji: s.emoji,
  color: s.color,
  minutes: s.minutes,
  description: s.description,
});

export function SessionDialog({
  target,
  onClose,
  host,
  days,
  placed,
  rooms,
  hasFacility,
  instructors,
  assessments,
  types,
  canManage,
  viewerId,
  problems,
  flush,
  onChanged,
}: {
  target: SessionTarget | null;
  onClose: () => void;
  /** The schedule it is on; see `host.ts`. */
  host: ScheduleHost;
  days: Days;
  placed: Placed<SessionRow>[];
  rooms: RoomRow[];
  hasFacility: boolean;
  instructors: Instructor[];
  assessments: BreakoutAssessment[];
  types: SessionTypeRow[];
  canManage: boolean;
  viewerId: string;
  /** What the schedule page flags on this session; empty while its alerts are off. */
  problems: string[];
  /** Saves any rearranging still waiting, so this save lands on top of it. */
  flush: () => Promise<boolean>;
  onChanged: () => Promise<void>;
}) {
  const existing = target?.mode === "edit" ? target.session : null;
  const [look, setLook] = useState<SessionLook>(BLANK);
  const [typeId, setTypeId] = useState<string | null>(null);
  const [audience, setAudience] = useState<SessionAudience>("both");
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [assessmentId, setAssessmentId] = useState<string | null>(null);
  /** "No assessment" picked on purpose for a breakout. */
  const [noAssessment, setNoAssessment] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clashes, setClashes] = useState<Clash[]>([]);
  const [commented, setCommented] = useState(false);
  const [commentDelta, setCommentDelta] = useState(0);
  const [tab, setTab] = useState<Tab>("session");
  /** The breakout's groups as changed on their tab; null until they are. */
  const [groups, setGroups] = useState<GroupRow[] | null>(null);
  /** The breakout's slide while it is being made, and its link once it is. */
  const [slide, setSlide] = useState<{ making: boolean; url: string | null }>({ making: false, url: null });

  // Starts at null so a dialog opened on its first render, as a ?session= link
  // opens it, fills its fields too.
  const [was, setWas] = useState<SessionTarget | null>(null);
  if (target !== was) {
    setWas(target);
    if (target) {
      const s = target.mode === "edit" ? target.session : null;
      setLook(s ? lookOf(s) : target.mode === "new" && target.minutes ? { ...BLANK, minutes: target.minutes } : BLANK);
      setTypeId(s?.typeId ?? null);
      setAudience(
        s?.audience ?? (host.kind === "event" ? "both" : defaultAudience(target.mode === "new" ? target.track : target.session.track)),
      );
      setStaff(s?.staff ?? []);
      setRoomId(s?.roomId ?? null);
      setAssessmentId(s?.assessmentId ?? null);
      setNoAssessment(s?.noAssessment ?? false);
      setError(null);
      setClashes([]);
      setCommented(false);
      setCommentDelta(0);
      setTab("session");
      setGroups(null);
      setSlide({ making: false, url: null });
    }
  }

  // Where it is, or would go: when new, the time it was added in, or the end of its day.
  const where = useMemo(() => {
    if (!target) return null;
    if (target.mode === "new") {
      const list = days[target.track][target.day - 1] ?? [];
      const start = target.start ?? nextStart(list);
      return { track: target.track, day: target.day, start, room: roomAt(list, start, target.lane ?? 0) };
    }
    const at = locate(days, target.session.id);
    if (!at) return { track: target.session.track, day: target.session.day, start: target.session.start, room: target.session.minutes };
    const list = dayOf(days, at.key);
    const s = list[at.index]!;
    return { track: s.track, day: s.day, start: s.start, room: roomAt(list, s.start, s.lane, s.id) };
  }, [target, days]);
  // Never longer than the time free before the next session, so saving it pushes nothing.
  const minutes = where ? Math.min(look.minutes, where.room) : look.minutes;

  const busy = useMemo(
    () =>
      where
        ? busyDuring(placed, {
            day: scheduleDay(host, where.track, where.day),
            start: where.start,
            end: where.start + minutes,
            excludeId: existing?.id,
          })
        : { people: new Map<string, Clash[]>(), rooms: new Map<string, Clash[]>() },
    [placed, where, minutes, existing?.id, host],
  );

  const taughtBeside = useMemo(
    () =>
      where
        ? audienceClashes(
            placed,
            { track: where.track, kind: look.kind, audience },
            { day: scheduleDay(host, where.track, where.day), start: where.start, end: where.start + minutes, excludeId: existing?.id },
          )
        : [],
    [placed, where, look.kind, minutes, audience, existing?.id, host],
  );

  const before = useMemo(() => {
    const s = existing;
    return {
      rooms: new Set(s ? (s.kind === "main" ? [s.roomId] : s.kind === "breakout" ? s.staff.map((p) => p.roomId) : []) : []),
    };
  }, [existing]);

  if (!target || !where) return <Dialog open={false} />;

  const editable = canManage;
  const pool: PoolPerson[] = [
    ...instructors,
    // Someone kept on the session who is no longer an instructor of this bootcamp.
    ...staff
      .filter((p) => !instructors.some((i) => i.email === p.email))
      .map((p) => ({ email: p.email, fullName: p.fullName, role: "former" as const })),
  ];

  const toggle = (p: { email: string; fullName: string }) => {
    const on = staff.some((s) => s.email === p.email);
    if (on) {
      const rest = staff.filter((s) => s.email !== p.email);
      setStaff(rest.length > 0 && !rest.some((s) => s.leader) ? rest.map((s, i) => ({ ...s, leader: i === 0 })) : rest);
    } else {
      setStaff([...staff, { email: p.email, fullName: p.fullName, leader: staff.length === 0, roomId: null }]);
    }
  };
  const makeLeader = (email: string) => {
    const next = staff.map((s) => ({ ...s, leader: s.email === email }));
    setStaff([...next.filter((s) => s.leader), ...next.filter((s) => !s.leader)]);
  };
  const setStaffRooms = (picks: Record<string, string | null>) =>
    setStaff((now) => now.map((s) => (s.email in picks ? { ...s, roomId: picks[s.email]! } : s)));

  const roomName = (id: string) => rooms.find((r) => r.id === id)?.name ?? "A removed room";
  const end = where.start + minutes;

  const tabs: Tab[] = [
    "session",
    ...(existing && host.comments ? (["comments"] as const) : []),
    ...(look.kind === "breakout" ? (["groups"] as const) : []),
  ];
  const shown: Tab = tabs.includes(tab) ? tab : "session";
  const onTabKey = (e: KeyboardEvent) => {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!by) return;
    e.preventDefault();
    const next = tabs[(tabs.indexOf(shown) + by + tabs.length) % tabs.length]!;
    setTab(next);
    document.getElementById(`session-tab-${next}`)?.focus();
  };

  async function save() {
    if (!look.name.trim()) {
      setTab("session");
      return setError("Give it a name.");
    }
    setPending(true);
    setError(null);
    setClashes([]);
    try {
      await flush();
      const fields = {
        kind: look.kind,
        audience,
        name: look.name.trim(),
        emoji: look.emoji.trim(),
        color: look.color,
        minutes,
        description: look.description,
        typeId,
        roomId: look.kind === "main" ? roomId : null,
        assessmentId: look.kind === "breakout" ? assessmentId : null,
        noAssessment: look.kind === "breakout" && noAssessment,
        staff:
          look.kind === "unstructured"
            ? []
            : staff.map((s) => ({ email: s.email, leader: s.leader, roomId: look.kind === "breakout" ? s.roomId : null })),
      };
      const res = await fetch(existing ? `${host.api}/sessions/${existing.id}` : `${host.api}/sessions`, {
        method: existing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          existing
            ? fields
            : {
                track: where!.track,
                day: where!.day,
                start: where!.start,
                lane: target?.mode === "new" ? target.lane : undefined,
                ...fields,
              },
        ),
      });
      const out = await res.json().catch(() => null);
      if (!res.ok) {
        if (out?.error === "clash") {
          setClashes(out.clashes ?? []);
          return setError("Someone or a room you added is busy then.");
        }
        if (out?.error === "not_instructor") return setError(`${out.email} is not ${host.poolNoun}.`);
        return setError(ERRORS[out?.error ?? ""] ?? `Could not save (${res.status}).`);
      }
      const grouped = look.kind === "breakout" && groups ? await saveGroups(out.id, groups) : null;
      await onChanged();
      if (grouped) {
        // A new session is added either way; saving again would add it twice.
        if (!existing)
          await noticeDialog({
            title: `${look.name.trim()} was added, but not its groups`,
            description: `They could not be saved: ${grouped}. Open it to assign them again.`,
          });
        else return setError(`Saved the session, but not its groups: ${grouped}.`);
      }
      onClose();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setPending(false);
    }
  }

  /** Replaces the breakout's groups, leaving out any it can no longer keep; an error to show, or null. */
  async function saveGroups(sessionId: string, rows: GroupRow[]): Promise<string | null> {
    const res = await fetch(`${host.api}/sessions/${sessionId}/groups`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        groups: keptGroups(rows, staff, audience).map((g) => ({ email: g.email, instructorEmail: g.instructorEmail })),
      }),
    });
    if (res.ok) {
      setGroups(null);
      return null;
    }
    const out = await res.json().catch(() => null);
    return GROUP_ERRORS[out?.error ?? ""] ?? `the server said ${res.status}`;
  }

  /** Makes the breakout's slide in Google Slides from what is saved, after saving any rearranging still waiting. */
  async function showSlide() {
    if (!existing) return;
    setSlide({ making: true, url: null });
    setError(null);
    try {
      await flush();
      const res = await fetch(`${host.api}/sessions/${existing.id}/slide`, { method: "POST" });
      const body = (await res.json().catch(() => null)) as { url?: string; message?: string } | null;
      if (res.ok && body?.url) return setSlide({ making: false, url: body.url });
      setError(body?.message ?? `Could not make the slide (${res.status}).`);
    } catch {
      setError("Could not reach the server.");
    }
    setSlide({ making: false, url: null });
  }

  async function remove() {
    if (
      !existing ||
      !(await confirmDialog({
        title: `Remove ${existing.name}?`,
        description: "Its time becomes unscheduled.",
        confirmLabel: "Remove",
        destructive: true,
      }))
    )
      return;
    setPending(true);
    setError(null);
    try {
      await flush();
      const res = await fetch(`${host.api}/sessions/${existing.id}`, { method: "DELETE" });
      if (!res.ok && res.status !== 404) return setError(`Could not remove it (${res.status}).`);
      await onChanged();
      onClose();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setPending(false);
    }
  }

  const close = () => {
    if (pending) return;
    if (commented) void onChanged();
    onClose();
  };

  const placeLine = `${trackLabel(host, where.track)} · Day ${where.day}, ${formatDate(dateOf(host, where.track, where.day))} · ${formatClock(where.start)}–${formatClock(end)}`;

  return (
    <Dialog open onOpenChange={(next) => !next && close()}>
      <DialogContent className="max-h-[90vh] max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {look.emoji && <span aria-hidden>{look.emoji}</span>}
            {existing ? existing.name : "Add session"}
          </DialogTitle>
          <p className="text-sm text-muted-foreground tabular-nums">{placeLine}</p>
        </DialogHeader>

        {problems.length > 0 && (
          <ul className="space-y-1 rounded-lg border border-red-300/60 bg-red-50/60 px-3 py-2 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/20 dark:text-red-400">
            {problems.map((p) => (
              <li key={p} className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                {p}
              </li>
            ))}
          </ul>
        )}

        {tabs.length > 1 && (
          <div role="tablist" aria-label="Session" onKeyDown={onTabKey} className="-mt-1 flex gap-1 border-b">
            {tabs.map((t) => (
              <button
                key={t}
                id={`session-tab-${t}`}
                type="button"
                role="tab"
                aria-selected={shown === t}
                aria-controls={t === "session" && editable ? "session-form" : `session-panel-${t}`}
                tabIndex={shown === t ? 0 : -1}
                onClick={() => setTab(t)}
                className={cn(
                  "-mb-px border-b-2 px-3 py-2 text-sm transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  shown === t
                    ? "border-brand font-medium text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {TAB_LABELS[t]}
                {t === "comments" && existing && (
                  <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">
                    {Math.max(0, existing.comments + commentDelta)}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}

        <DialogBody>
          {editable ? (
            <form
              id="session-form"
              role="tabpanel"
              aria-labelledby="session-tab-session"
              hidden={shown !== "session"}
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
              className="grid gap-6"
            >
              {!existing && types.some((t) => host.kinds.includes(t.kind)) && (
                <div className="grid gap-1.5">
                  <span className="text-sm font-medium">Start from</span>
                  <div className="flex flex-wrap gap-1.5">
                    {types
                      .filter((t) => host.kinds.includes(t.kind))
                      .map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          aria-pressed={typeId === t.id}
                          onClick={() => {
                            setTypeId(t.id);
                            setLook(lookOf(t));
                          }}
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-md border border-l-4 px-2 py-1 text-sm transition-shadow",
                            SESSION_STYLES[t.color].card,
                            typeId === t.id && "ring-2 ring-brand/60",
                          )}
                        >
                          {t.emoji && <span aria-hidden>{t.emoji}</span>}
                          {t.name}
                          <span className="text-xs text-muted-foreground">{formatLength(t.minutes)}</span>
                        </button>
                      ))}
                  </div>
                </div>
              )}

              <SessionLookFields
                id="session"
                value={{ ...look, minutes }}
                maxMinutes={where.room}
                kinds={host.kinds}
                onChange={setLook}
                autoFocus={!existing}
                afterLength={
                  look.kind !== "unstructured" && (
                    <InstructorPicker host={host} pool={pool} staff={staff} busy={busy.people} onToggle={toggle} onLeader={makeLeader} />
                  )
                }
              />

              {look.kind !== "unstructured" && (
                <section className="grid gap-1.5">
                  <span id="session-audience" className="text-sm font-medium">
                    Who attends this session
                  </span>
                  <div role="radiogroup" aria-labelledby="session-audience" className="inline-flex w-fit rounded-lg border p-0.5">
                    {host.audiences.map(({ value: a, label }) => (
                      <button
                        key={a}
                        type="button"
                        role="radio"
                        aria-checked={audience === a}
                        onClick={() => setAudience(a as SessionAudience)}
                        className={cn(
                          "rounded-md px-3 py-1 text-sm transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                          audience === a ? "bg-brand/10 font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {taughtBeside.map((c, i) => (
                    <p key={i} className="text-xs text-red-700 dark:text-red-400">
                      {c.what.kind === "audience" && GROUP_NAMES[c.what.group]} are also in {describeOn(host, c)}
                    </p>
                  ))}
                </section>
              )}

              {look.kind === "main" && (
                <RoomPicker host={host} hasFacility={hasFacility} rooms={rooms} value={roomId} busy={busy.rooms} onChange={setRoomId} />
              )}
            </form>
          ) : (
            existing && (
              <div role="tabpanel" id="session-panel-session" aria-labelledby="session-tab-session" hidden={shown !== "session"}>
                <ReadOnly session={existing} roomName={roomName} host={host} />
              </div>
            )
          )}

          {existing && host.comments && (
            <div role="tabpanel" id="session-panel-comments" aria-labelledby="session-tab-comments" hidden={shown !== "comments"}>
              <Comments
                key={existing.id}
                api={host.api}
                sessionId={existing.id}
                canWrite={canManage}
                viewerId={viewerId}
                people={instructors}
                onChange={(delta) => {
                  setCommented(true);
                  setCommentDelta((d) => d + delta);
                }}
              />
            </div>
          )}

          {look.kind === "breakout" && (
            <div role="tabpanel" id="session-panel-groups" aria-labelledby="session-tab-groups" hidden={shown !== "groups"}>
              <BreakoutGroups
                key={existing?.id ?? "new"}
                api={host.api}
                sessionId={existing?.id ?? null}
                track={where.track}
                audience={audience}
                assessments={assessments}
                assessmentId={assessmentId}
                noAssessment={noAssessment || host.kind === "event"}
                scored={host.kind === "bootcamp"}
                onAssessment={(picked) => {
                  setNoAssessment(picked === "none");
                  setAssessmentId(picked === "none" ? null : picked);
                }}
                staff={staff}
                rooms={rooms}
                busyRooms={busy.rooms}
                beforeRooms={before.rooms}
                hasFacility={hasFacility}
                roomName={roomName}
                value={groups}
                onChange={setGroups}
                onRooms={setStaffRooms}
                editable={editable}
              />
            </div>
          )}
        </DialogBody>

        {editable && (
          <>
            {slide.url && (
              <p role="status" className="text-sm">
                Made the slide and shared it with you.{" "}
                <a href={slide.url} target="_blank" rel="noreferrer" className="font-medium underline">
                  Open in Google Slides
                </a>
              </p>
            )}

            {error && (
              <div role="alert" className="text-sm text-destructive">
                <p>{error}</p>
                {clashes.length > 0 && (
                  <ul className="mt-1 list-disc pl-5">
                    {clashes.map((c, i) => (
                      <li key={i}>
                        {c.what.kind === "person"
                          ? c.what.fullName
                          : c.what.kind === "room"
                            ? roomName(c.what.roomId)
                            : GROUP_NAMES[c.what.group]}
                        : {describeOn(host, c)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <DialogFooter className="sm:justify-between">
              <div className="flex flex-wrap gap-2">
                {existing && (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={pending}
                    onClick={remove}
                    className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 />
                    Remove
                  </Button>
                )}
                {existing && look.kind === "breakout" && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={pending || slide.making || groups !== null}
                    title={groups !== null ? "Save the changed groups first" : undefined}
                    onClick={showSlide}
                  >
                    {slide.making ? <Loader2 className="animate-spin" /> : <Presentation />}
                    Show breakout slide
                  </Button>
                )}
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="ghost" disabled={pending} onClick={close}>
                  Cancel
                </Button>
                <Button type="submit" form="session-form" variant="brand" disabled={pending}>
                  {pending && <Loader2 className="animate-spin" />}
                  {existing ? "Save" : "Add session"}
                </Button>
              </div>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

type PoolPerson = { email: string; fullName: string; role: Instructor["role"] | "former" };

const ROLE_LABELS: Record<PoolPerson["role"], string> = {
  administrator: "Admin",
  judge: "Additional Staff",
  former: "No longer an instructor",
};

/** A dropdown's button, drawn as an input, as `SessionLookFields` draws its own. */
const TRIGGER =
  "flex h-9 w-full items-center gap-2 rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none transition-colors hover:bg-accent/40 focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-input/30";

/**
 * Who teaches it, as one dropdown: anyone free first, then anyone busy, each
 * by first name. Click a row to add or drop someone; the leader's crown is
 * gold, and a grey crown beside anyone else added makes them the leader.
 * Someone busy then can still be added; anyone added who is busy is named
 * under it in red.
 */
function InstructorPicker({
  host,
  pool,
  staff,
  busy,
  onToggle,
  onLeader,
}: {
  host: ScheduleHost;
  pool: PoolPerson[];
  staff: StaffRow[];
  busy: Map<string, Clash[]>;
  onToggle: (p: PoolPerson) => void;
  onLeader: (email: string) => void;
}) {
  const [filter, setFilter] = useState("");
  const needle = filter.trim().toLowerCase();
  const isBusy = (p: PoolPerson) => (busy.get(p.email) ?? []).length > 0;
  const shown = pool
    .filter((p) => !needle || `${p.fullName} ${p.email}`.toLowerCase().includes(needle))
    .sort((a, b) => Number(isBusy(a)) - Number(isBusy(b)) || a.fullName.localeCompare(b.fullName));
  const leader = staff.find((s) => s.leader);
  const clashing = staff.filter((s) => (busy.get(s.email) ?? []).length > 0);
  // Held open while ticking, so several can be picked in one go.
  const keepOpen = (e: Event) => e.preventDefault();

  return (
    <div className="grid gap-1.5">
      <span id="session-instructors" className="text-sm font-medium">
        Instructors
      </span>
      <DropdownMenu onOpenChange={(open) => !open && setFilter("")}>
        <DropdownMenuTrigger aria-labelledby="session-instructors" disabled={pool.length === 0} className={TRIGGER}>
          {pool.length === 0 ? (
            <span className="text-muted-foreground">No administrators or Additional Staff yet</span>
          ) : staff.length === 0 ? (
            <span className="text-muted-foreground">No leader yet</span>
          ) : (
            <span className={cn("flex min-w-0 items-center gap-1.5", clashing.length > 0 && "text-red-700 dark:text-red-400")}>
              <Crown aria-label="Leader" className="size-3.5 shrink-0 text-amber-500" />
              <span className="truncate">
                {[leader, ...staff.filter((s) => !s.leader)]
                  .filter((s): s is StaffRow => Boolean(s))
                  .map((s) => s.fullName)
                  .join(", ")}
              </span>
            </span>
          )}
          <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-(--radix-dropdown-menu-trigger-width) min-w-72">
          {pool.length > 8 && (
            <>
              {/* Keys typed here are the search's, not the menu's: no typeahead, no arrow-key moves. */}
              <Input
                aria-label="Find an instructor"
                value={filter}
                placeholder="Find someone"
                onChange={(e) => setFilter(e.target.value)}
                onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}
                className="h-8"
              />
              <DropdownMenuSeparator />
            </>
          )}
          <div className="max-h-72 overflow-y-auto">
            {shown.length === 0 && <p className="px-2 py-1.5 text-sm text-muted-foreground">No one matches.</p>}
            {shown.map((p) => {
              const added = staff.find((s) => s.email === p.email);
              const theirs = busy.get(p.email) ?? [];
              return (
                <div key={p.email} className="flex items-start gap-1">
                  {added ? (
                    // Its own item, so the arrow keys reach it as well as a click.
                    <DropdownMenuItem
                      aria-label={added.leader ? `${p.fullName} leads it` : `Make ${p.fullName} the leader`}
                      onSelect={(e) => {
                        keepOpen(e);
                        if (!added.leader) onLeader(p.email);
                      }}
                      className="size-8 shrink-0 justify-center px-0"
                    >
                      <Crown className={cn("size-3.5", added.leader ? "fill-amber-400 text-amber-500" : "text-muted-foreground/50")} />
                    </DropdownMenuItem>
                  ) : (
                    <span aria-hidden className="size-8 shrink-0" />
                  )}
                  <DropdownMenuItem
                    role="menuitemcheckbox"
                    aria-checked={Boolean(added)}
                    onSelect={(e) => {
                      keepOpen(e);
                      onToggle(p);
                    }}
                    className="min-w-0 flex-1 items-start"
                  >
                    <span className="min-w-0">
                      <span className={cn("block truncate", theirs.length > 0 && "font-medium text-red-700 dark:text-red-400")}>
                        {p.fullName}
                        <span className="ml-1.5 text-xs font-normal text-muted-foreground">{ROLE_LABELS[p.role]}</span>
                      </span>
                      {theirs.map((c) => (
                        <span key={c.sessionId} className="block truncate text-xs text-red-700 dark:text-red-400">
                          Busy: {describeOn(host, c)}
                        </span>
                      ))}
                    </span>
                  </DropdownMenuItem>
                </div>
              );
            })}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
      {clashing.map((s) =>
        (busy.get(s.email) ?? []).map((c) => (
          <p key={`${s.email}-${c.sessionId}`} className="text-xs text-red-700 dark:text-red-400">
            {s.fullName} is also in {describeOn(host, c)}
          </p>
        )),
      )}
    </div>
  );
}

/**
 * A one-room session's room, as one dropdown drawn like the instructors':
 * free rooms first, then busy ones, each with what it holds. Picking one
 * replaces the last. A busy room cannot be picked unless the session already
 * had it, and a busy room it keeps is named under it in red.
 */
function RoomPicker({
  host,
  hasFacility,
  rooms,
  value,
  busy,
  onChange,
}: {
  host: ScheduleHost;
  hasFacility: boolean;
  rooms: RoomRow[];
  value: string | null;
  busy: Map<string, Clash[]>;
  onChange: (room: string | null) => void;
}) {
  const [filter, setFilter] = useState("");
  const needle = filter.trim().toLowerCase();
  const isBusy = (r: RoomRow) => (busy.get(r.id) ?? []).length > 0;
  const shown = rooms
    .filter((r) => !needle || r.name.toLowerCase().includes(needle))
    .sort((a, b) => Number(isBusy(a)) - Number(isBusy(b)) || a.name.localeCompare(b.name));
  const picked = rooms.find((r) => r.id === value);
  const clashes = value ? (busy.get(value) ?? []) : [];

  return (
    <div className="grid gap-1.5">
      <span id="session-room" className="text-sm font-medium">
        Room
      </span>
      <DropdownMenu onOpenChange={(open) => !open && setFilter("")}>
        <DropdownMenuTrigger aria-labelledby="session-room" disabled={!hasFacility || rooms.length === 0} className={TRIGGER}>
          {!hasFacility ? (
            <span className="truncate text-muted-foreground">
              Pick a facility for this bootcamp on the Scheduler to give sessions rooms
            </span>
          ) : rooms.length === 0 ? (
            <span className="truncate text-muted-foreground">This bootcamp&apos;s facility has no rooms yet</span>
          ) : picked ? (
            <span className={cn("flex min-w-0 items-baseline gap-1.5", clashes.length > 0 && "text-red-700 dark:text-red-400")}>
              <span className="truncate">{picked.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">Holds {picked.capacity}</span>
            </span>
          ) : value ? (
            <span className="truncate">A removed room</span>
          ) : (
            <span className="text-muted-foreground">No room</span>
          )}
          <ChevronDown className="ml-auto size-4 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-(--radix-dropdown-menu-trigger-width) min-w-72">
          {rooms.length > 8 && (
            <>
              {/* Keys typed here are the search's, not the menu's: no typeahead, no arrow-key moves. */}
              <Input
                aria-label="Find a room"
                value={filter}
                placeholder="Find a room"
                onChange={(e) => setFilter(e.target.value)}
                onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}
                className="h-8"
              />
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuRadioGroup value={value ?? ""} onValueChange={(v) => onChange(v || null)} className="max-h-72 overflow-y-auto">
            {!needle && (
              <DropdownMenuRadioItem value="">
                <span className="text-muted-foreground">No room</span>
              </DropdownMenuRadioItem>
            )}
            {shown.length === 0 && <p className="px-2 py-1.5 text-sm text-muted-foreground">No room matches.</p>}
            {shown.map((r) => {
              const theirs = busy.get(r.id) ?? [];
              return (
                <DropdownMenuRadioItem key={r.id} value={r.id} className="items-start">
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        "flex items-baseline justify-between gap-2",
                        theirs.length > 0 && "font-medium text-red-700 dark:text-red-400",
                      )}
                    >
                      <span className="truncate">{r.name}</span>
                      <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">Holds {r.capacity}</span>
                    </span>
                    {theirs.map((c) => (
                      <span key={c.sessionId} className="block truncate text-xs text-red-700 dark:text-red-400">
                        Busy: {describeOn(host, c)}
                      </span>
                    ))}
                  </span>
                </DropdownMenuRadioItem>
              );
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {picked &&
        clashes.map((c) => (
          <p key={c.sessionId} className="text-xs text-red-700 dark:text-red-400">
            {picked.name} is also in {describeOn(host, c)}
          </p>
        ))}
    </div>
  );
}

function ReadOnly({ session: s, roomName, host }: { session: SessionRow; roomName: (id: string) => string; host: ScheduleHost }) {
  const rooms =
    s.kind === "main"
      ? s.roomId
        ? [roomName(s.roomId)]
        : []
      : s.staff.flatMap((p) => (p.roomId ? [`${p.fullName}: ${roomName(p.roomId)}`] : []));
  return (
    <dl className="grid gap-3 text-sm sm:grid-cols-[8rem_1fr]">
      <dt className="text-muted-foreground">Kind</dt>
      <dd>{KIND_LABELS[s.kind]}</dd>
      <dt className="text-muted-foreground">Length</dt>
      <dd>{formatLength(s.minutes)}</dd>
      {s.kind !== "unstructured" && (
        <>
          <dt className="text-muted-foreground">Who attends</dt>
          <dd>{host.audiences.find((a) => a.value === s.audience)?.label ?? AUDIENCE_LABELS[s.audience]}</dd>
          <dt className="text-muted-foreground">Instructors</dt>
          <dd>{s.staff.length === 0 ? "No leader yet" : s.staff.map((p) => `${p.fullName}${p.leader ? " (leader)" : ""}`).join(", ")}</dd>
          <dt className="text-muted-foreground">Rooms</dt>
          <dd>{rooms.length === 0 ? "None" : rooms.join(", ")}</dd>
        </>
      )}
      {s.description && (
        <>
          <dt className="text-muted-foreground">Description</dt>
          <dd className="whitespace-pre-wrap">{s.description}</dd>
        </>
      )}
    </dl>
  );
}
