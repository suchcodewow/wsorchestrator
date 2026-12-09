/**
 * Keeping `employees.track` in step with the title lists,
 * the deferral window, the next bootcamp and the tracks administrators set
 * by hand. The sync sets every track as it stores the org; a change to any
 * of those afterwards resets the tracks it touches here, so none waits for
 * the next sync.
 */

import "server-only";

import { and, asc, eq, gte, inArray, isNotNull, or, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  bootcamps,
  cohortAdditions,
  employees,
  type CohortAdditionTrack,
  EVALS_TITLE_LISTS,
  evalsTitles,
  type EmployeeTrack,
  type EvalsTitleList,
} from "@/db/schema";
import { noteAudit } from "@/lib/audit-context";
import { getDeferralDays } from "@/lib/evals/settings";
import { cleanTitle, titleKey, trackFor, type DeferralRule, type TrackOverride } from "@/lib/evals/title-lists";
import { addTitles, titleListMap } from "@/lib/evals/titles";

/** The tracks people were added to the current cohort on by hand, by lowercased email; only these emails' when given. */
export async function addedTracks(emails?: readonly string[]): Promise<Map<string, { track: CohortAdditionTrack }>> {
  const rows = await db
    .select({ email: cohortAdditions.email, track: cohortAdditions.track })
    .from(cohortAdditions)
    .where(
      emails
        ? inArray(
            cohortAdditions.email,
            emails.map((x) => x.toLowerCase()),
          )
        : undefined,
    );
  return new Map(rows.map((r) => [r.email, { track: r.track }]));
}

/** The tracks administrators set by hand, by lowercased email; only these emails' when given. */
export async function trackOverrides(emails?: readonly string[]): Promise<Map<string, TrackOverride>> {
  const rows = await db
    .select({ email: employees.email, track: employees.trackOverride })
    .from(employees)
    .where(and(eq(employees.trackPinned, true), emails ? inArray(employees.email, [...emails]) : undefined));
  return new Map(rows.map((r) => [r.email, { track: r.track }]));
}

/**
 * The bootcamp that deferral counts back from: the active one, or else the
 * soonest scheduled one that has not started yet.
 */
export async function nextBootcampStart(): Promise<string | null> {
  return (await nextBootcamp())?.startDate ?? null;
}

/** The first day of a bootcamp's Bootcamp class, and of its intermediate, as SQL; each a later day when that class starts later. */
const btcStart = sql<string>`(${bootcamps.startDate} + ${bootcamps.btcStartDay} - 1)`;
const intStart = sql<string>`(${bootcamps.startDate} + ${bootcamps.intStartDay} - 1)`;

/**
 * `nextBootcampStart`, with how many days its Bootcamp class runs: the active
 * bootcamp's class if it holds one, else the soonest scheduled one not yet
 * started. `startDate` is the class's first day.
 */
export async function nextBootcamp(): Promise<{ id: string; startDate: string; btcDays: number } | null> {
  const [next] = await db
    .select({ id: bootcamps.id, startDate: sql<string>`to_char(${btcStart}, 'YYYY-MM-DD')`, btcDays: bootcamps.btcDays })
    .from(bootcamps)
    .where(
      and(
        isNotNull(bootcamps.btcDays),
        or(eq(bootcamps.status, "active"), and(eq(bootcamps.status, "scheduled"), gte(btcStart, sql`current_date`))),
      ),
    )
    .orderBy(sql`(${bootcamps.status} = 'active') desc`, asc(btcStart))
    .limit(1);
  return next && next.btcDays !== null ? { id: next.id, startDate: next.startDate, btcDays: next.btcDays } : null;
}

/**
 * The next intermediate class: the active bootcamp's if it holds one, else the
 * soonest scheduled one whose intermediate has not started yet. It runs from
 * `startDate`, its own first day, for `intDays` days, which can differ from `btcDays`.
 */
export async function nextIntermediate(): Promise<{ id: string; startDate: string; intDays: number } | null> {
  const [next] = await db
    .select({ id: bootcamps.id, startDate: sql<string>`to_char(${intStart}, 'YYYY-MM-DD')`, intDays: bootcamps.intDays })
    .from(bootcamps)
    .where(
      and(
        isNotNull(bootcamps.intDays),
        or(eq(bootcamps.status, "active"), and(eq(bootcamps.status, "scheduled"), gte(intStart, sql`current_date`))),
      ),
    )
    .orderBy(sql`(${bootcamps.status} = 'active') desc`, asc(intStart))
    .limit(1);
  return next && next.intDays !== null ? { id: next.id, startDate: next.startDate, intDays: next.intDays } : null;
}

/** The deferral window against the next bootcamp, or null when either is missing. */
export async function deferralRule(): Promise<DeferralRule | null> {
  const [days, bootcampStart] = await Promise.all([getDeferralDays(), nextBootcampStart()]);
  return bootcampStart && days > 0 ? { bootcampStart, days } : null;
}

const BATCH = 100;

/**
 * Resets the track of the people with these emails, from the lists, the
 * deferral rule, any track set by hand and any addition to the cohort, as they
 * all stand: org members, and anyone outside the org who was added to the
 * cohort or has a track left from being added. Returns how many tracks changed.
 */
export async function retrackEmployees(emails: readonly string[]): Promise<number> {
  const wanted = [...new Set(emails.map((e) => e.toLowerCase()))];
  let changed = 0;
  if (wanted.length === 0) return changed;
  const [lists, deferral] = await Promise.all([titleListMap(), deferralRule()]);
  for (let i = 0; i < wanted.length; i += BATCH) {
    const batch = wanted.slice(i, i + BATCH);
    const people = await db
      .select({
        id: employees.id,
        email: employees.email,
        title: employees.title,
        startDate: employees.startDate,
        track: employees.track,
        inOrg: sql<boolean>`${employees.orgDepth} is not null`,
      })
      .from(employees)
      .where(inArray(employees.email, batch));
    if (people.length === 0) continue;
    const [overrides, added] = await Promise.all([trackOverrides(batch), addedTracks(batch)]);
    for (const p of people) {
      // Outside the org only someone added to the cohort by hand has a track to keep.
      if (!p.inOrg && !added.has(p.email) && p.track === null) continue;
      const track = trackFor(
        {
          inOrg: p.inOrg,
          title: p.title,
          startDate: p.startDate,
          override: overrides.get(p.email),
          added: added.get(p.email),
        },
        lists,
        deferral,
      );
      if (track === p.track) continue;
      await db.update(employees).set({ track }).where(eq(employees.id, p.id));
      changed++;
    }
  }
  return changed;
}

/**
 * Resets every org member's track: for a change that can move anyone, such
 * as the deferral window or the next bootcamp.
 */
export async function retrackOrg(): Promise<number> {
  const [org, added] = await Promise.all([
    db.select({ email: employees.email }).from(employees).where(isNotNull(employees.orgDepth)),
    addedTracks(),
  ]);
  return retrackEmployees([...org.map((p) => p.email), ...added.keys()]);
}

/** What an administrator can set: any track, `undecided` to keep none, or `automatic` to let the rules decide again. */
export const TRACK_CHOICES = ["sales", "engineer", "undecided", "deferred", "ignored", "exempt", "automatic"] as const;
export type TrackChoice = (typeof TRACK_CHOICES)[number];

/** The title list a choice puts the person's title on, if it is one. */
const LIST_CHOICES: readonly TrackChoice[] = EVALS_TITLE_LISTS;
const isListChoice = (c: TrackChoice): c is EvalsTitleList => LIST_CHOICES.includes(c);

export type SetTrackResult = {
  email: string;
  /** The track they have now; null for undecided. */
  track: EmployeeTrack | null;
  /** Whether that track was set by hand, rather than by the rules. */
  overridden: boolean;
  /** The title a list choice put on that list, and the list it was on before; null when no list changed. */
  title: { title: string; list: EvalsTitleList; from: EvalsTitleList | null } | null;
  /** Org members whose track changed, this person included. */
  retracked: number;
};

/** Everyone in the org who holds this title, compared as the lists compare titles. */
async function holdersOf(title: string): Promise<string[]> {
  const rows = await db
    .select({ email: employees.email })
    .from(employees)
    .where(
      and(isNotNull(employees.orgDepth), sql`lower(btrim(regexp_replace(${employees.title}, '\\s+', ' ', 'g'))) = ${titleKey(title)}`),
    );
  return rows.map((r) => r.email);
}

/**
 * Puts `title` on `list`, moving it off another list if it is on one.
 * Returns the title as the list spells it and the list it was on before
 * (null if none), or undefined when it was on `list` already.
 */
async function placeTitle(
  actorId: string,
  title: string,
  list: EvalsTitleList,
): Promise<{ title: string; from: EvalsTitleList | null } | undefined> {
  const [row] = await db
    .select({ id: evalsTitles.id, title: evalsTitles.title, list: evalsTitles.list })
    .from(evalsTitles)
    .where(sql`lower(${evalsTitles.title}) = ${titleKey(title)}`);
  if (row?.list === list) return undefined;
  if (row) {
    await db.update(evalsTitles).set({ list }).where(eq(evalsTitles.id, row.id));
    return { title: row.title, from: row.list as EvalsTitleList };
  }
  await db.insert(evalsTitles).values({ list, title, createdBy: actorId }).onConflictDoNothing();
  return { title, from: null };
}

/** Pins `email` to `track` by hand, as the track menu does; `unpin` hands them back to the rules. */
export async function pin(email: string, track: EmployeeTrack | null) {
  await db.update(employees).set({ trackPinned: true, trackOverride: track }).where(eq(employees.email, email));
}

export async function unpin(email: string) {
  await db.update(employees).set({ trackPinned: false, trackOverride: null }).where(eq(employees.email, email));
}

/**
 * Hands everyone pinned to Deferred back to the rules, for when the active
 * bootcamp is complete: they sat that one out, so the next one is theirs
 * unless the rules defer them again. Returns their emails; retracking them is
 * the caller's.
 */
export async function unpinDeferred(tx: Pick<typeof db, "update"> = db): Promise<string[]> {
  const rows = await tx
    .update(employees)
    .set({ trackPinned: false, trackOverride: null })
    .where(and(eq(employees.trackPinned, true), eq(employees.trackOverride, "deferred")))
    .returning({ email: employees.email });
  return rows.map((r) => r.email).sort();
}

/**
 * Takes someone off Exempt and back to the rules, as `automatic` does, but for
 * anyone pinned to it, in the org or not. Returns false when they are not
 * exempt, so a double click or a stale page changes nothing.
 */
export async function removeExemption(email: string): Promise<{ ok: true; track: EmployeeTrack | null; fullName: string } | { ok: false }> {
  const lower = email.trim().toLowerCase();
  const [person] = await db
    .select({ fullName: employees.fullName })
    .from(employees)
    .where(and(eq(employees.email, lower), eq(employees.trackPinned, true), eq(employees.trackOverride, "exempt")));
  if (!person) return { ok: false };
  noteAudit({ target: lower, targetLabel: person.fullName });
  await unpin(lower);
  await retrackEmployees([lower]);
  const [now] = await db.select({ track: employees.track }).from(employees).where(eq(employees.email, lower));
  noteAudit({ detail: { from: "exempt", to: now?.track ?? "undecided" } });
  return { ok: true, track: now?.track ?? null, fullName: person.fullName };
}

/**
 * Sets one org member's track, or an added attendee's, whatever the rules say.
 *
 * Sales, Engineer and Ignored are title lists: picking one puts the person's
 * title on it, moving it off another list if need be, and retracks everyone
 * in the org who holds that title. The person themselves is pinned to the
 * choice only where the rules still give them something else, such as a late
 * start; anyone else with the title who was set by hand
 * keeps that. Undecided, Deferred and Exempt pin just this person, until
 * someone picks `automatic`. A pin lasts through every sync. Someone added to
 * the cohort by hand is in it for themselves, not their title, so every choice
 * pins just them, and `automatic` gives them back the track they were added on.
 * `personOnly` pins just this person to Sales or Engineer too, leaving their
 * title's list alone: a reply in Slack (`lib/cohorts/team-replies.ts`) is too
 * short a request to move everyone with the title. It never applies to
 * Ignored, which a reply sets as the Cohort tab does, on the title's list.
 */
export async function setTrack(
  actorId: string,
  email: string,
  choice: TrackChoice,
  { personOnly = false }: { personOnly?: boolean } = {},
): Promise<{ ok: true; result: SetTrackResult } | { ok: false; error: "not_found" }> {
  const lower = email.trim().toLowerCase();
  const [person] = await db
    .select({
      fullName: employees.fullName,
      title: employees.title,
      track: employees.track,
      added: sql<boolean>`exists (select 1 from ${cohortAdditions} ca where ca.email = ${lower})`,
    })
    .from(employees)
    .where(
      and(
        eq(employees.email, lower),
        or(isNotNull(employees.orgDepth), sql`exists (select 1 from ${cohortAdditions} ca where ca.email = ${lower})`),
      ),
    );
  if (!person) return { ok: false, error: "not_found" };
  noteAudit({ target: lower, targetLabel: person.fullName });

  const title = isListChoice(choice) ? cleanTitle(person.title) : "";
  let moved: SetTrackResult["title"] = null;
  let retracked: number;
  if (isListChoice(choice) && title && !person.added && !personOnly) {
    const holders = await holdersOf(title);
    if (!holders.includes(lower)) holders.push(lower);
    const tracksOf = async () =>
      new Map(
        (await db.select({ email: employees.email, track: employees.track }).from(employees).where(inArray(employees.email, holders))).map(
          (r) => [r.email, r.track],
        ),
      );
    const before = await tracksOf();
    await unpin(lower);
    const placed = await placeTitle(actorId, title, choice);
    if (placed) moved = { ...placed, list: choice };
    await retrackEmployees(holders);
    const [after] = await db.select({ track: employees.track }).from(employees).where(eq(employees.email, lower));
    if (after?.track !== choice) {
      await pin(lower, choice);
      await retrackEmployees([lower]);
    }
    const now = await tracksOf();
    retracked = holders.filter((e) => before.get(e) !== now.get(e)).length;
  } else if (choice === "automatic") {
    await unpin(lower);
    retracked = await retrackEmployees([lower]);
  } else {
    await pin(lower, choice === "undecided" ? null : choice);
    retracked = await retrackEmployees([lower]);
  }

  const [now] = await db
    .select({ track: employees.track, overridden: employees.trackPinned })
    .from(employees)
    .where(eq(employees.email, lower));
  const track = now?.track ?? null;
  const overridden = now?.overridden ?? false;
  noteAudit({
    detail: { choice, from: person.track ?? "undecided", to: track ?? "undecided", overridden, title: moved, retracked },
  });
  return { ok: true, result: { email: lower, track, overridden, title: moved, retracked } };
}

export type SortTitleError = "not_found" | "not_undecided" | "no_title";

export type SortTitleResult = {
  title: string;
  /** The list the title is on now: the one asked for, or the one it was already on. */
  list: EvalsTitleList;
  /** False when the title was already on a list, which then decided. */
  added: boolean;
  /** Org members whose track changed, this person included. */
  retracked: number;
};

/**
 * Sorts an undecided org member by their title: puts the title on `list`,
 * then resets the track of everyone in the org who holds it, so they all
 * move at once rather than at the next sync.
 */
export async function sortUndecidedTitle(
  actorId: string,
  email: string,
  list: EvalsTitleList,
): Promise<{ ok: true; result: SortTitleResult } | { ok: false; error: SortTitleError }> {
  const [person] = await db
    .select({ fullName: employees.fullName, title: employees.title, track: employees.track })
    .from(employees)
    .where(and(isNotNull(employees.orgDepth), eq(employees.email, email.trim().toLowerCase())));
  if (!person) return { ok: false, error: "not_found" };
  noteAudit({ target: email, targetLabel: person.fullName });
  if (person.track !== null) return { ok: false, error: "not_undecided" };
  const title = cleanTitle(person.title);
  if (!title) return { ok: false, error: "no_title" };

  const { added, existing } = await addTitles(actorId, list, [title]);
  const onList = added.length > 0 ? list : (existing[0]?.list ?? list);

  const retracked = await retrackEmployees(await holdersOf(title));
  noteAudit({ detail: { title, list: onList, added: added.length > 0, retracked } });
  return { ok: true, result: { title, list: onList, added: added.length > 0, retracked } };
}
