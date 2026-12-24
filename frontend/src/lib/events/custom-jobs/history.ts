/**
 * The record a Custom job's run leaves: each change it made, with the Roster
 * entry as it was before and after, and undoing the latest run from it.
 * Slack messages are listed but cannot be taken back.
 */

import "server-only";

import { and, asc, desc, eq, isNull, ne } from "drizzle-orm";
import { db } from "@/db";
import { eventCustomJobChanges, eventCustomJobRuns, type EventCustomChangeKind } from "@/db/schema";
import { addGuest, getRosterEntry, removeRosterEntry, updateRosterEntry, type RosterRow } from "@/lib/events/roster";

/** What is kept of a Roster entry: enough to put it back, and to tell whether anyone changed it since. */
export type RosterSnap = {
  firstName: string;
  lastName: string;
  email: string | null;
  role: string;
  notes: string;
  attendance: "required" | "optional";
  excluded: boolean;
  external: boolean;
  source: string;
  tracks: string[];
  trackAttendance: Record<string, "required" | "optional">;
};

export function snapOf(row: RosterRow): RosterSnap {
  return {
    firstName: row.firstName,
    lastName: row.lastName,
    email: row.email,
    role: row.role,
    notes: row.notes,
    attendance: row.attendance,
    excluded: row.excluded,
    external: row.external,
    source: row.source,
    tracks: [...row.tracks].sort(),
    trackAttendance: row.trackAttendance,
  };
}

/** Whether two snapshots agree on everything a run can change. */
function same(a: RosterSnap, b: Record<string, unknown>): boolean {
  const x = b as Partial<RosterSnap>;
  return (
    a.firstName === x.firstName &&
    a.lastName === x.lastName &&
    a.email === x.email &&
    a.role === x.role &&
    a.notes === x.notes &&
    a.excluded === x.excluded &&
    JSON.stringify(a.tracks) === JSON.stringify([...(x.tracks ?? [])].sort())
  );
}

export type ChangeRow = {
  id: string;
  seq: number;
  kind: EventCustomChangeKind;
  applied: boolean;
  label: string;
  undone: boolean;
  undoNote: string | null;
};

/** A run's changes, in order. A run makes at most a few hundred; the cap keeps a page to one fetch. */
export async function listChanges(runId: string): Promise<ChangeRow[]> {
  return db
    .select({
      id: eventCustomJobChanges.id,
      seq: eventCustomJobChanges.seq,
      kind: eventCustomJobChanges.kind,
      applied: eventCustomJobChanges.applied,
      label: eventCustomJobChanges.label,
      undone: eventCustomJobChanges.undone,
      undoNote: eventCustomJobChanges.undoNote,
    })
    .from(eventCustomJobChanges)
    .where(eq(eventCustomJobChanges.runId, runId))
    .orderBy(asc(eventCustomJobChanges.seq))
    .limit(100);
}

/** The run Undo would take back: the latest one that changed the Roster and has not been undone. Null when none. */
export async function undoableRun(jobId: string): Promise<{ id: string } | null> {
  const [latest] = await db
    .select({ id: eventCustomJobRuns.id, undoneAt: eventCustomJobRuns.undoneAt })
    .from(eventCustomJobRuns)
    .where(and(eq(eventCustomJobRuns.jobId, jobId), ne(eventCustomJobRuns.trigger, "test"), ne(eventCustomJobRuns.status, "running")))
    .orderBy(desc(eventCustomJobRuns.startedAt))
    .limit(1);
  if (!latest || latest.undoneAt) return null;
  const [roster] = await db
    .select({ id: eventCustomJobChanges.id })
    .from(eventCustomJobChanges)
    .where(
      and(
        eq(eventCustomJobChanges.runId, latest.id),
        eq(eventCustomJobChanges.applied, true),
        eq(eventCustomJobChanges.undone, false),
        ne(eventCustomJobChanges.kind, "slack_post"),
      ),
    )
    .limit(1);
  return roster ? { id: latest.id } : null;
}

export type UndoResult = { ok: true; undone: number; skipped: number; summary: string } | { ok: false; error: "nothing_to_undo" };

/** Undoes the job's latest run, newest change first. A change someone has edited since is left as it is, and said so. */
export async function undoLatestRun(eventId: string, jobId: string, actor: { id: string }): Promise<UndoResult> {
  const run = await undoableRun(jobId);
  if (!run) return { ok: false, error: "nothing_to_undo" };
  const changes = await db
    .select()
    .from(eventCustomJobChanges)
    .where(and(eq(eventCustomJobChanges.runId, run.id), eq(eventCustomJobChanges.applied, true), isNull(eventCustomJobChanges.undoNote)))
    .orderBy(desc(eventCustomJobChanges.seq))
    .limit(1000);

  let undone = 0;
  let skipped = 0;
  const mark = (id: string, note: string | null, done: boolean) =>
    db.update(eventCustomJobChanges).set({ undone: done, undoNote: note }).where(eq(eventCustomJobChanges.id, id));

  for (const change of changes) {
    if (change.kind === "slack_post") {
      await mark(change.id, "A Slack message cannot be taken back.", false);
      skipped++;
      continue;
    }
    const before = change.before as RosterSnap | null;
    const after = change.after as RosterSnap | null;
    const entry = change.rosterId ? await getRosterEntry(eventId, change.rosterId) : null;
    let note: string | null = null;
    if (change.kind === "roster_add") {
      if (!entry) note = "Already gone from the Roster.";
      else if (!after || !same(snapOf(entry), after)) note = "Edited since the run, so left on the Roster.";
      else {
        const res = await removeRosterEntry(eventId, entry.id);
        if (!res.ok) note = `Could not be removed (${res.error}).`;
      }
    } else if (change.kind === "roster_update") {
      if (!entry || !before || !after) note = "No longer on the Roster.";
      else if (!same(snapOf(entry), after)) note = "Edited since the run, so left as it is.";
      else {
        const patch = {
          notes: before.notes,
          excluded: before.excluded,
          ...(entry.external ? { firstName: before.firstName, lastName: before.lastName, role: before.role, email: before.email } : {}),
        };
        const res = await updateRosterEntry(eventId, entry.id, patch);
        if (!res.ok) note = `Could not be restored (${res.error}).`;
      }
    } else if (change.kind === "roster_remove") {
      if (!before) note = "Nothing was kept to put back.";
      else {
        const res = await addGuest(
          eventId,
          null,
          { firstName: before.firstName, lastName: before.lastName, role: before.role, email: before.email, notes: before.notes },
          before.tracks,
          before.attendance,
          Object.keys(before.trackAttendance).length > 0 ? before.trackAttendance : undefined,
        );
        if (!res.ok)
          note =
            res.error === "exists"
              ? "Someone with that email is on the Roster again, so it was not put back."
              : `Could not be put back (${res.error}).`;
      }
    }
    await mark(change.id, note, note === null);
    if (note === null) undone++;
    else skipped++;
  }

  const summary =
    `Undid ${undone} change${undone === 1 ? "" : "s"}` +
    (skipped > 0 ? `; left ${skipped} as they were (see the run's changes for why)` : "") +
    ".";
  await db
    .update(eventCustomJobRuns)
    .set({ undoneAt: new Date(), undoneBy: actor.id, undoNote: summary })
    .where(eq(eventCustomJobRuns.id, run.id));
  return { ok: true, undone, skipped, summary };
}
