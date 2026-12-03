"use client";

/**
 * The form that schedules a bootcamp, or changes one already scheduled, with
 * its Additional Staff at View or Edit. The staff are saved with the bootcamp,
 * so Cancel leaves them as they were; only a Training administrator changes
 * them, and someone at Edit sees them read-only. Making it active while another is asks first, and on yes
 * marks that other one complete in the same save. A new bootcamp starts with
 * an empty schedule, or a copy of an earlier one's if one is picked.
 *
 * It holds a Bootcamp class, an Intermediate, or both, each with its own first
 * and last date, as an event's tracks have; each class's SE track comes with
 * it. The bootcamp runs from the earlier class's first date.
 */

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { Check, Copy, Loader2, X } from "lucide-react";
import { EmployeePicker } from "@/components/employee-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { BOOTCAMP_DEFAULTS, BOOTCAMP_LIMITS, BOOTCAMP_STATUSES, STAFF_LEVELS, type BootcampStatus, type StaffLevel } from "@/db/schema";
import { SPRING_SNAPPY, riseChild, staggerParent } from "@/lib/motion";
import type { ActiveBootcamp, BootcampRow } from "@/lib/scheduler/bootcamps";
import type { StaffPick } from "@/lib/scheduler/additional-staff";
import type { CopySource } from "@/lib/scheduler/schedule";
import { daysFrom, shiftDay } from "@/lib/events/track-dates";
import { classesFromDrafts, draftOf, type ClassDraft } from "@/lib/scheduler/bootcamp-classes";
import { cn } from "@/lib/utils";
import { formatDate } from "@/lib/format-values";

export const STATUS_LABELS: Record<BootcampStatus, string> = {
  scheduled: "Scheduled",
  active: "Active",
  complete: "Complete",
};

export const STATUS_BADGES: Record<BootcampStatus, "default" | "secondary" | "outline"> = {
  scheduled: "secondary",
  active: "default",
  complete: "outline",
};

const ERRORS: Record<string, string> = {
  invalid: "Check the dates and the Additional Staff.",
  not_found: "That bootcamp was removed — reload the page.",
  active_exists: "Another bootcamp is active now — reload the page.",
  unknown_facility: "That facility was removed — reload the page.",
  forbidden: "Your own role changed — reload the page.",
};

const SELECT_CLASS = cn(
  "h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm text-foreground shadow-xs outline-none",
  "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30",
);

/**
 * One class's row: whether the bootcamp holds it, and its first and last
 * dates. Moving the first date keeps the class's length; a new first date
 * gives it its usual length.
 */
function ClassRow({
  id,
  label,
  draft,
  fallbackDays,
  onChange,
}: {
  id: string;
  label: string;
  draft: ClassDraft;
  fallbackDays: number;
  onChange: (next: ClassDraft) => void;
}) {
  const moveStart = (start: string) => {
    if (!start) return onChange({ ...draft, start });
    const length = draft.start && draft.end ? daysFrom(draft.start, draft.end) : fallbackDays - 1;
    onChange({ ...draft, start, end: shiftDay(start, Math.max(length, 0)) });
  };
  return (
    <div className="grid grid-cols-[auto_1fr_auto_1fr] items-center gap-x-2.5 gap-y-1 px-4 py-2.5">
      <motion.button
        type="button"
        role="checkbox"
        aria-checked={draft.on}
        aria-label={`Include ${label}`}
        onClick={() => onChange({ ...draft, on: !draft.on })}
        whileTap={{ scale: 0.97 }}
        transition={SPRING_SNAPPY}
        className="flex w-28 cursor-pointer items-center gap-2.5 text-left text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <span
          className={cn(
            "flex size-4.5 shrink-0 items-center justify-center rounded-[5px] border transition-colors",
            draft.on ? "border-brand bg-brand text-brand-foreground" : "border-input",
          )}
        >
          {draft.on && <Check className="size-3" strokeWidth={3} />}
        </span>
        <span className="font-medium">{label}</span>
      </motion.button>
      <label className="sr-only" htmlFor={`${id}-start`}>
        {label} first date
      </label>
      <Input
        id={`${id}-start`}
        type="date"
        value={draft.start}
        disabled={!draft.on}
        onChange={(e) => moveStart(e.target.value)}
        className="min-w-0"
      />
      <span className={cn("text-sm text-muted-foreground", !draft.on && "opacity-50")}>to</span>
      <label className="sr-only" htmlFor={`${id}-end`}>
        {label} last date
      </label>
      <Input
        id={`${id}-end`}
        type="date"
        value={draft.end}
        min={draft.start || undefined}
        disabled={!draft.on}
        onChange={(e) => onChange({ ...draft, end: e.target.value })}
        className="min-w-0"
      />
      {draft.on && draft.start && draft.end && daysFrom(draft.start, draft.end) >= 0 && (
        <span className="col-start-2 col-end-5 text-xs text-muted-foreground tabular-nums">
          {daysFrom(draft.start, draft.end) + 1} {daysFrom(draft.start, draft.end) === 0 ? "day" : "days"}
        </span>
      )}
    </div>
  );
}

export function BootcampDialog({
  open,
  onOpenChange,
  editing,
  facilities,
  sources,
  onSaved,
  canManageStaff = true,
  onCopySchedule,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The bootcamp to change; null to schedule a new one. */
  editing: Pick<BootcampRow, "id" | "startDate" | "btcDays" | "intDays" | "btcStartDay" | "intStartDay" | "status" | "facilityId"> | null;
  facilities: { id: string; name: string }[];
  /** Earlier schedules a new bootcamp can start from, latest first. */
  sources: CopySource[];
  /** Runs after a change is saved, in place of refreshing the page. */
  onSaved?: () => void;
  /** Whether they may change who is on its Additional Staff: a Training administrator. Someone at Edit only sees it. */
  canManageStaff?: boolean;
  /** Opens the copy of an earlier schedule into this one's, on a bootcamp being changed; none when they may not. */
  onCopySchedule?: () => void;
}) {
  const router = useRouter();
  const [btc, setBtc] = useState<ClassDraft>({ on: true, start: "", end: "" });
  const [int, setInt] = useState<ClassDraft>({ on: true, start: "", end: "" });
  const [status, setStatus] = useState<BootcampStatus>("scheduled");
  const [facilityId, setFacilityId] = useState("");
  /** For a new bootcamp: the schedule to copy, or "" to start empty. */
  const [copyFrom, setCopyFrom] = useState("");
  /** Null while an edited bootcamp's Additional Staff load, or if they could not be. */
  const [staff, setStaff] = useState<StaffPick[] | null>([]);
  const [staffError, setStaffError] = useState<string | null>(null);
  /** The bootcamp active now, while asking whether to complete it. */
  const [confirming, setConfirming] = useState<ActiveBootcamp | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setBtc(draftOf(editing?.startDate, editing?.btcDays, editing?.btcStartDay, BOOTCAMP_DEFAULTS.btcDays));
      setInt(draftOf(editing?.startDate, editing?.intDays, editing?.intStartDay, BOOTCAMP_DEFAULTS.intDays));
      setStatus(editing?.status ?? "scheduled");
      setFacilityId(editing ? (editing.facilityId ?? "") : facilities.length === 1 ? facilities[0]!.id : "");
      setCopyFrom("");
      setStaff(editing ? null : []);
      setStaffError(null);
      setConfirming(null);
      setError(null);
    }
  }

  const editingId = editing?.id;
  useEffect(() => {
    if (!open || !editingId) return;
    const ctrl = new AbortController();
    (async () => {
      try {
        const res = await fetch(`/api/scheduler/bootcamps/${editingId}`, { signal: ctrl.signal });
        const body = res.ok ? await res.json() : null;
        if (body) setStaff(body.staff as StaffPick[]);
        else setStaffError(`Could not load its Additional Staff (${res.status}); saving leaves them as they are.`);
      } catch {
        if (!ctrl.signal.aborted) setStaffError("Could not load its Additional Staff; saving leaves them as they are.");
      }
    })();
    return () => ctrl.abort();
  }, [open, editingId]);

  async function addStaff(email: string, fullName?: string) {
    if (!staff) return false;
    if (staff.some((j) => j.email === email.toLowerCase())) {
      setError("That person is already on its Additional Staff.");
      return false;
    }
    setError(null);
    setStaff([...staff, { email: email.toLowerCase(), fullName: fullName ?? "", level: "view" }]);
    return true;
  }

  /** Saves the form; `completeActive` is the active bootcamp the user agreed to complete. */
  async function save(completeActive?: string) {
    const classes = classesFromDrafts(btc, int);
    if ("error" in classes) return setError(classes.error);

    setPending(true);
    setError(null);
    try {
      const res = await fetch(editing ? `/api/scheduler/bootcamps/${editing.id}` : "/api/scheduler/bootcamps", {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...classes,
          status,
          facilityId: facilityId || null,
          ...(staff && canManageStaff && { staff: staff.map((j) => ({ email: j.email, level: j.level ?? "view" })) }),
          ...(completeActive && { completeActive }),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        if (body?.error === "active_exists" && body.active) {
          setConfirming(body.active as ActiveBootcamp);
          return;
        }
        setConfirming(null);
        setError(
          body?.error === "not_employee"
            ? `${body.email ?? "Someone on its Additional Staff"} is not in the employee list. Remove them and pick from the list.`
            : (ERRORS[body?.error ?? ""] ?? `Could not save (${res.status}).`),
        );
        return;
      }
      setConfirming(null);
      if (!editing && copyFrom && body?.id) {
        // The bootcamp is made either way; if the copy fails its schedule page offers it again.
        await fetch(`/api/scheduler/bootcamps/${body.id}/schedule/copy`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ from: copyFrom }),
        }).catch(() => null);
        onOpenChange(false);
        router.push(`/scheduler/${body.id}`);
        return;
      }
      onOpenChange(false);
      if (onSaved) onSaved();
      else router.refresh();
    } catch {
      setConfirming(null);
      setError("Could not reach the server.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !pending && onOpenChange(next)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{editing ? `Bootcamp starting ${formatDate(editing.startDate)}` : "Schedule Next Bootcamp"}</DialogTitle>
          <DialogDescription className="leading-relaxed">
            The active bootcamp&apos;s start date is the BTC and INT date that releasing its scores on Reporting → Bootcamp writes to
            bootcamp history.
          </DialogDescription>
        </DialogHeader>

        <motion.form
          variants={staggerParent(0.04, 0.08)}
          initial="hidden"
          animate="show"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          className="contents"
        >
          <DialogBody className="grid gap-5">
            <motion.div variants={riseChild} className="divide-y overflow-hidden rounded-xl border">
              <ClassRow
                id="btc"
                label="Bootcamp"
                draft={btc}
                fallbackDays={BOOTCAMP_DEFAULTS.btcDays}
                onChange={(next) => {
                  setBtc(next);
                  // The intermediate starts with the Bootcamp class until it is given dates of its own.
                  if (next.start && int.on && !int.start)
                    setInt({ on: true, start: next.start, end: shiftDay(next.start, BOOTCAMP_DEFAULTS.intDays - 1) });
                }}
              />
              <ClassRow id="int" label="Intermediate" draft={int} fallbackDays={BOOTCAMP_DEFAULTS.intDays} onChange={setInt} />
            </motion.div>

            <motion.div variants={riseChild} className="grid gap-1.5">
              <span id="bc-status" className="text-sm font-medium">
                Status
              </span>
              <div role="radiogroup" aria-labelledby="bc-status" className="flex w-fit overflow-hidden rounded-md border">
                {BOOTCAMP_STATUSES.map((value) => (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={status === value}
                    className={cn(
                      "px-4 py-1.5 text-sm transition-colors",
                      status === value
                        ? "bg-secondary text-secondary-foreground"
                        : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                    )}
                    onClick={() => setStatus(value)}
                  >
                    {STATUS_LABELS[value]}
                  </button>
                ))}
              </div>
            </motion.div>

            <motion.div variants={riseChild} className={cn("grid gap-4", !editing && "sm:grid-cols-2")}>
              <div className="grid gap-1.5">
                <label htmlFor="bc-facility" className="text-sm font-medium">
                  Facility
                </label>
                <select id="bc-facility" value={facilityId} onChange={(e) => setFacilityId(e.target.value)} className={SELECT_CLASS}>
                  <option value="">{facilities.length === 0 ? "None set up yet" : "Not picked yet"}</option>
                  {facilities.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
                {editing && (editing.facilityId ?? "") !== facilityId && editing.facilityId && (
                  <p className="text-xs text-amber-700 dark:text-amber-400">Saving takes every room off its sessions.</p>
                )}
              </div>
              {!editing && (
                <div className="grid gap-1.5">
                  <label htmlFor="bc-copy" className="text-sm font-medium">
                    Start its schedule from
                  </label>
                  <select id="bc-copy" value={copyFrom} onChange={(e) => setCopyFrom(e.target.value)} className={SELECT_CLASS}>
                    <option value="">An empty schedule</option>
                    {sources.map((s) => (
                      <option key={s.id} value={s.id}>
                        {formatDate(s.startDate)} ({s.sessions} sessions)
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </motion.div>

            <motion.div variants={riseChild} className="grid gap-2">
              {canManageStaff ? (
                <EmployeePicker
                  id="bc-staff"
                  label="Additional Staff"
                  placeholder="Search employees by name"
                  busy={staff === null || staff.length >= BOOTCAMP_LIMITS.staff}
                  onAdd={addStaff}
                />
              ) : (
                <span className="text-sm font-medium">Additional Staff</span>
              )}
              {staffError ? (
                <p className="text-sm text-destructive">{staffError}</p>
              ) : staff === null ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="size-3.5 animate-spin" />
                  Loading staff…
                </p>
              ) : staff.length === 0 ? (
                <p className="text-sm text-muted-foreground">No Additional Staff.</p>
              ) : (
                <ul className="max-h-48 divide-y overflow-y-auto rounded-lg border">
                  {staff.map((j) => (
                    <li key={j.email} className="flex items-center gap-3 px-3 py-1.5 text-sm">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{j.fullName || j.email}</div>
                        {j.fullName && <div className="truncate text-xs text-muted-foreground">{j.email}</div>}
                      </div>
                      {canManageStaff ? (
                        <>
                          <LevelSwitch
                            name={j.fullName || j.email}
                            value={j.level ?? "view"}
                            onChange={(level) => setStaff(staff.map((other) => (other.email === j.email ? { ...other, level } : other)))}
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`Remove ${j.fullName || j.email}`}
                            className="size-7 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                            onClick={() => setStaff(staff.filter((other) => other.email !== j.email))}
                          >
                            <X className="size-3.5" />
                          </Button>
                        </>
                      ) : (
                        <span className="text-xs text-muted-foreground">{STAFF_LEVEL_LABELS[j.level ?? "view"]}</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </motion.div>
          </DialogBody>

          {error && (
            <motion.p initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} role="alert" className="text-sm text-destructive">
              {error}
            </motion.p>
          )}

          <DialogFooter>
            {editing && onCopySchedule && (
              <Button type="button" variant="outline" className="sm:mr-auto" disabled={pending} onClick={onCopySchedule}>
                <Copy />
                Copy a schedule
              </Button>
            )}
            <Button type="button" variant="ghost" disabled={pending} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="brand" disabled={pending || (staff === null && !staffError)}>
              {pending && !confirming && <Loader2 className="animate-spin" />}
              {editing ? "Save" : "Schedule"}
            </Button>
          </DialogFooter>
        </motion.form>

        <Dialog open={confirming !== null} onOpenChange={(next) => !next && !pending && setConfirming(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Bootcamp starting {confirming ? formatDate(confirming.startDate) : ""} is active</DialogTitle>
              <DialogDescription className="leading-relaxed">
                Only one bootcamp can be active. Mark that one complete and make this one active?
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="ghost" disabled={pending} onClick={() => setConfirming(null)}>
                Cancel
              </Button>
              <Button type="button" variant="brand" disabled={pending} onClick={() => confirming && save(confirming.id)}>
                {pending && <Loader2 className="animate-spin" />}
                Complete it and make this one active
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}

const STAFF_LEVEL_LABELS: Record<StaffLevel, string> = { view: "View", edit: "Edit" };

/** View or Edit for one of the staff, as a pair of buttons rather than a popup. */
function LevelSwitch({ name, value, onChange }: { name: string; value: StaffLevel; onChange: (level: StaffLevel) => void }) {
  return (
    <div role="radiogroup" aria-label={`What ${name} may do`} className="inline-flex shrink-0 rounded-md border p-0.5">
      {STAFF_LEVELS.map((level) => (
        <button
          key={level}
          type="button"
          role="radio"
          aria-checked={value === level}
          onClick={() => onChange(level)}
          className={cn(
            "rounded px-2 py-0.5 text-xs transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
            value === level ? "bg-brand/10 font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {STAFF_LEVEL_LABELS[level]}
        </button>
      ))}
    </div>
  );
}
