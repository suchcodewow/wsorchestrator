/**
 * Each person's history on an event's roster: what changed their place on it, when, by whom and why. Most of the
 * roster changes in sets (a refresh, a Leader Choice save, a HiBob sync), so rather than each statement saying what
 * it did, `withRosterHistory` reads everyone's place before and after the work and writes down what differs: put on
 * or dropped, taken off or put back, onto or off a track or between Required and Optional on one, a leader's choice,
 * hotel dates set by hand, notes and a guest's details. Leaving the company and coming back are written by
 * `markLeavers` itself, as HiBob's doing.
 *
 * Who did it is whoever the request is for (`audit-context.ts`); with nobody, HiBob or the system. Someone's RSVPs
 * are already kept one row each, so their history reads those beside its own rows rather than copying them.
 */

import "server-only";

import { sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import {
  EVENT_LIMITS,
  employees,
  eventLeaderChoices,
  eventRoster,
  eventRosterChanges,
  eventRosterTracks,
  eventRsvpResponses,
  eventTracks,
  users,
  type LeaderChoice,
  type RosterAttendance,
  type RosterChangeCause,
  type RosterSource,
} from "@/db/schema";
import { auditScope } from "@/lib/audit-context";
import { pageWindow, toPage, type Page } from "@/lib/paging";

/** One person's place on the roster, as far as their history follows it. */
type PersonState = {
  id: string;
  email: string | null;
  source: RosterSource;
  excluded: boolean;
  /** Whether HiBob has them as active; true for a guest. */
  active: boolean;
  tracks: Record<string, RosterAttendance>;
  notes: string;
  /** A guest's name, role and email, joined, to see whether any changed. */
  details: string;
  external: boolean;
  hotelFrom: string | null;
  hotelTo: string | null;
  rsvp: boolean | null;
  rsvpFrom: string | null;
  rsvpTo: string | null;
};

type ChoiceState = { choice: LeaderChoice; leader: string };

export type RosterSnapshot = {
  people: Map<string, PersonState>;
  /** By email, then track id. */
  choices: Map<string, Record<string, ChoiceState>>;
  /** The event's tracks by id, in the event's order. */
  trackNames: Map<string, string>;
};

/** Whose place a snapshot reads: one roster row, one email, or with null the whole roster. */
export type RosterScope = { rosterId: string } | { email: string } | null;

const SPACE: Record<RosterAttendance, string> = { required: "Required", optional: "Optional" };
const CHOICE: Record<LeaderChoice, string> = { required: "Required", optional: "Optional", no: "No" };

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const day = (iso: string) => DAY.format(new Date(`${iso}T00:00:00Z`));
const days = (from: string, to: string) => `${day(from)} to ${day(to)}`;

/** Everyone's place on the roster now, or the one person `scope` names. */
export async function snapshotRoster(eventId: string, scope: RosterScope): Promise<RosterSnapshot> {
  const who: SQL = !scope ? sql`true` : "rosterId" in scope ? sql`r.id = ${scope.rosterId}` : sql`r.email = ${scope.email}`;
  const choiceWho: SQL = !scope
    ? sql`true`
    : "rosterId" in scope
      ? sql`c.email = (select r.email from ${eventRoster} r where r.id = ${scope.rosterId})`
      : sql`c.email = ${scope.email}`;
  const [{ rows: people }, { rows: choices }, { rows: tracks }] = await Promise.all([
    db.execute<{
      id: string;
      email: string | null;
      source: RosterSource;
      excluded: boolean;
      active: boolean;
      tracks: Record<string, RosterAttendance>;
      notes: string;
      details: string;
      external: boolean;
      hotel_from: string | null;
      hotel_to: string | null;
      rsvp: boolean | null;
      rsvp_from: string | null;
      rsvp_to: string | null;
    }>(sql`
      select r.id, r.email, r.source, r.excluded, r.notes, r.external,
             r.external or exists (select 1 from ${employees} e where e.email = r.email and e.active) as active,
             concat_ws('|', r.first_name, r.last_name, r.role, r.email) as details,
             r.hotel_arrival_override::text as hotel_from, r.hotel_departure_override::text as hotel_to,
             coalesce((select jsonb_object_agg(rt.track_id::text, rt.attendance) from ${eventRosterTracks} rt where rt.roster_id = r.id),
                      '{}'::jsonb) as tracks,
             v.attending as rsvp, v.hotel_arrival::text as rsvp_from, v.hotel_departure::text as rsvp_to
        from ${eventRoster} r
        left join lateral (
          select v.attending, v.hotel_arrival, v.hotel_departure from ${eventRsvpResponses} v
           where v.event_id = r.event_id and v.email = r.email order by v.submitted_at desc limit 1
        ) v on true
       where r.event_id = ${eventId} and ${who}
       limit ${EVENT_LIMITS.roster}`),
    db.execute<{ email: string; track_id: string; choice: LeaderChoice; leader_email: string }>(sql`
      select c.email, c.track_id::text as track_id, c.choice, c.leader_email from ${eventLeaderChoices} c
       where c.event_id = ${eventId} and ${choiceWho}
       limit ${EVENT_LIMITS.roster * EVENT_LIMITS.tracks}`),
    db.execute<{ id: string; name: string }>(sql`
      select t.id::text as id, t.name from ${eventTracks} t where t.event_id = ${eventId}
       order by t.position, t.start_day, lower(t.name) limit ${EVENT_LIMITS.tracks}`),
  ]);
  const byEmail = new Map<string, Record<string, ChoiceState>>();
  for (const c of choices) byEmail.set(c.email, { ...byEmail.get(c.email), [c.track_id]: { choice: c.choice, leader: c.leader_email } });
  return {
    people: new Map(
      people.map((p) => [
        p.id,
        {
          id: p.id,
          email: p.email,
          source: p.source,
          excluded: p.excluded,
          active: p.active,
          tracks: p.tracks,
          notes: p.notes,
          details: p.details,
          external: p.external,
          hotelFrom: p.hotel_from,
          hotelTo: p.hotel_to,
          rsvp: p.rsvp,
          rsvpFrom: p.rsvp_from,
          rsvpTo: p.rsvp_to,
        },
      ]),
    ),
    choices: byEmail,
    trackNames: new Map(tracks.map((t) => [t.id, t.name])),
  };
}

/** A snapshot with nobody in it: the before of someone who was not on the roster. */
export const emptySnapshot = (trackNames = new Map<string, string>()): RosterSnapshot => ({
  people: new Map(),
  choices: new Map(),
  trackNames,
});

type Entry = {
  rosterId: string | null;
  email: string | null;
  summary: string;
  note: string;
  detail: Record<string, unknown>;
};

/** Writes down what differs between `before` and `after`, as `cause`, by whoever the request is for. */
export async function recordRosterDiff(
  eventId: string,
  cause: RosterChangeCause,
  before: RosterSnapshot,
  after: RosterSnapshot,
): Promise<number> {
  const actor = auditScope.getStore()?.actor ?? null;
  const names = new Map([...before.trackNames, ...after.trackNames]);
  const order = [...names.keys()];
  const trackName = (id: string) => names.get(id) ?? "a removed track";
  const sorted = (ids: string[]) => [...ids].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const trackList = (tracks: Record<string, RosterAttendance>) =>
    sorted(Object.keys(tracks))
      .map((t) => `${trackName(t)} (${SPACE[tracks[t]!]})`)
      .join(", ");

  // A leader's choices that changed, by email and track: what moved someone, when one did.
  const choiceChanges = new Map<string, Map<string, { was: ChoiceState | null; now: ChoiceState | null }>>();
  for (const email of new Set([...before.choices.keys(), ...after.choices.keys()])) {
    const was = before.choices.get(email) ?? {};
    const now = after.choices.get(email) ?? {};
    for (const t of new Set([...Object.keys(was), ...Object.keys(now)])) {
      if (was[t]?.choice === now[t]?.choice && was[t]?.leader === now[t]?.leader) continue;
      const forEmail = choiceChanges.get(email) ?? new Map();
      forEmail.set(t, { was: was[t] ?? null, now: now[t] ?? null });
      choiceChanges.set(email, forEmail);
    }
  }
  const leaderEmails = new Set<string>();
  for (const changes of choiceChanges.values())
    for (const c of changes.values()) for (const s of [c.was, c.now]) if (s) leaderEmails.add(s.leader);
  for (const choices of after.choices.values()) for (const c of Object.values(choices)) leaderEmails.add(c.leader);
  const actorEmail = actor?.email?.toLowerCase() ?? null;
  // Names of the leaders, of whoever saved, and of the people whose choice moved: the history says who used whose list.
  const leaderNames = await namesOf([...leaderEmails, ...(actorEmail ? [actorEmail] : []), ...choiceChanges.keys()]);
  const leaderName = (email: string) => leaderNames.get(email) ?? email;
  /** Who saved a leader's choice when it was not the leader (a delegate in their org, or event staff), else null. */
  const delegate = (leader: string): string | null =>
    cause === "leader" && actorEmail && actorEmail !== leader ? (leaderNames.get(actorEmail) ?? actor?.name ?? actorEmail) : null;
  /** The leader and the delegate behind someone's changed choice, if any, to say a roster change was theirs. */
  const choiceBehind = (email: string | null) => {
    const changed = email ? [...(choiceChanges.get(email)?.values() ?? [])].find((c) => c.now ?? c.was) : undefined;
    const leader = (changed?.now ?? changed?.was)?.leader;
    return leader ? { leader, by: delegate(leader) } : null;
  };

  /** Why a track changed for someone when nobody did it by hand: a leader's choice on it, or else the rules. */
  const why = (email: string | null, trackId: string): string => {
    if (cause === "hand") return "";
    const choice = email ? after.choices.get(email)?.[trackId] : undefined;
    const changed = email ? choiceChanges.get(email)?.get(trackId) : undefined;
    const by = changed?.now?.leader ?? changed?.was?.leader ?? choice?.leader;
    const who = changed && by ? delegate(by) : null;
    if (by && who) return ` by ${who} using ${leaderName(by)}'s list`;
    return by ? ` by ${leaderName(by)}'s leader choice` : " by the rules";
  };

  /** Where someone stood: their RSVP and hotel days, and with `withTracks` their tracks. */
  const stateNote = (p: PersonState, withTracks = false): string => {
    const parts: string[] = [];
    if (withTracks && Object.keys(p.tracks).length > 0) parts.push(`Was on ${trackList(p.tracks)}`);
    if (p.rsvp === true) parts.push("Had RSVP'd coming");
    if (p.rsvp === false) parts.push("Had RSVP'd not coming");
    const from = p.hotelFrom ?? (p.rsvp === false ? null : p.rsvpFrom);
    const to = p.hotelTo ?? (p.rsvp === false ? null : p.rsvpTo);
    if (from && to) parts.push(`hotel ${days(from, to)}${p.hotelFrom ? " (set by hand)" : ""}`);
    return parts.join("; ");
  };

  const entries: Entry[] = [];
  const idOf = new Map<string, string>();
  for (const id of new Set([...before.people.keys(), ...after.people.keys()])) {
    const b = before.people.get(id);
    const a = after.people.get(id);
    const p = (a ?? b)!;
    if (p.email) idOf.set(p.email, id);
    const add = (summary: string, note = "", detail: Record<string, unknown> = {}) =>
      entries.push({ rosterId: id, email: p.email, summary, note, detail });

    if (!b && a) {
      const how =
        cause === "hand"
          ? "Added to the roster by hand"
          : a.source === "leader"
            ? choiceBehind(a.email)?.by
              ? `Put on the roster by ${choiceBehind(a.email)!.by} using ${leaderName(choiceBehind(a.email)!.leader)}'s list`
              : "Put on the roster by a leader choice"
            : "Put on the roster by the rules";
      const tracks = trackList(a.tracks);
      // Someone a leader's choice put on the roster: that choice's own line already says so.
      if (cause === "leader" && a.source === "leader" && a.email && choiceChanges.has(a.email) && !stateNote({ ...a, tracks: {} }))
        continue;
      add(tracks ? `${how}: ${tracks}` : how, stateNote({ ...a, tracks: {} }), { kind: "added", tracks: a.tracks, source: a.source });
      continue;
    }
    if (b && !a) {
      const choseNo = b.email ? [...(choiceChanges.get(b.email)?.values() ?? [])].find((c) => c.now?.choice === "no") : undefined;
      const summary =
        cause === "hand"
          ? "Removed from the roster by hand"
          : !b.active
            ? "Dropped from the roster: no longer active in HiBob"
            : choseNo?.now
              ? delegate(choseNo.now.leader)
                ? `Dropped from the roster after ${delegate(choseNo.now.leader)} set them to No using ${leaderName(choseNo.now.leader)}'s list`
                : `Dropped from the roster after ${leaderName(choseNo.now.leader)}'s leader choice`
              : "Dropped from the roster: no track's rules include them any more";
      add(summary, stateNote(b, true), { kind: "dropped", tracks: b.tracks });
      continue;
    }
    if (!a || !b) continue;

    if (!b.excluded && a.excluded) add("Removed by hand", stateNote(b, true), { kind: "excluded", tracks: b.tracks });
    else if (b.excluded && !a.excluded) {
      const tracks = trackList(a.tracks);
      add(tracks ? `Put back on the roster: ${tracks}` : "Put back on the roster", "", { kind: "restored", tracks: a.tracks });
    } else if (!a.excluded) {
      for (const t of sorted([...new Set([...Object.keys(b.tracks), ...Object.keys(a.tracks)])])) {
        const was = b.tracks[t];
        const now = a.tracks[t];
        if (was === now) continue;
        if (!was) add(`Added to ${trackName(t)} as ${SPACE[now!]}${why(p.email, t)}`, "", { kind: "track_on", track: t, now });
        else if (!now)
          add(`Taken off ${trackName(t)} (was ${SPACE[was]})${why(p.email, t)}`, stateNote(b), { kind: "track_off", track: t, was });
        else add(`${trackName(t)}: ${SPACE[was]} to ${SPACE[now]}${why(p.email, t)}`, "", { kind: "track_type", track: t, was, now });
      }
    }

    if (b.hotelFrom !== a.hotelFrom || b.hotelTo !== a.hotelTo) {
      if (a.hotelFrom && a.hotelTo)
        add(
          `Hotel dates set by hand: ${days(a.hotelFrom, a.hotelTo)}`,
          b.hotelFrom && b.hotelTo ? `Were ${days(b.hotelFrom, b.hotelTo)}` : "",
          {
            kind: "hotel",
            from: a.hotelFrom,
            to: a.hotelTo,
          },
        );
      else
        add("Hotel dates back to what they picked", b.hotelFrom && b.hotelTo ? `Had been set to ${days(b.hotelFrom, b.hotelTo)}` : "", {
          kind: "hotel",
          from: null,
          to: null,
        });
    }
    if (b.notes !== a.notes) add(a.notes.trim() ? "Notes changed" : "Notes cleared", a.notes.trim().slice(0, 200), { kind: "notes" });
    if (a.external && b.details !== a.details) add("Details changed", "", { kind: "details" });
  }

  // A leader's choice comes before what it did to the roster, so their history reads it below the effect, newest first.
  const choiceEntries: Entry[] = [];
  for (const [email, changes] of choiceChanges)
    for (const t of sorted([...changes.keys()])) {
      const { was, now } = changes.get(t)!;
      const leader = (now ?? was)!.leader;
      const by = delegate(leader);
      const using = `using ${leaderName(leader)}'s list`;
      choiceEntries.push({
        rosterId: idOf.get(email) ?? null,
        email,
        summary: by
          ? now
            ? `${by} set ${leaderName(email)} to ${CHOICE[now.choice]} on ${trackName(t)} ${using}`
            : `${by} took back ${leaderName(email)}'s choice on ${trackName(t)} ${using}`
          : now
            ? `Leader choice on ${trackName(t)}: ${CHOICE[now.choice]}`
            : `Leader choice on ${trackName(t)} taken back`,
        note: was && now ? `Was ${CHOICE[was.choice]}` : "",
        detail: {
          kind: "leader_choice",
          track: t,
          was: was?.choice ?? null,
          now: now?.choice ?? null,
          leader,
          ...(by ? { by: actorEmail } : {}),
        },
      });
    }

  await insertEntries(eventId, cause, actor?.id ?? null, [...choiceEntries, ...entries]);
  return entries.length;
}

/** How many rows go in one insert. */
const INSERT_CHUNK = 1_000;

/** Writes `entries` in order: each a millisecond after the one before, so a history lists one save's lines as they happened. */
async function insertEntries(eventId: string, cause: RosterChangeCause, actorId: string | null, entries: Entry[]) {
  const start = Date.now();
  for (let i = 0; i < entries.length; i += INSERT_CHUNK)
    await db.insert(eventRosterChanges).values(
      entries.slice(i, i + INSERT_CHUNK).map((e, j) => ({
        eventId,
        at: new Date(start + i + j),
        rosterId: e.rosterId,
        email: e.email,
        actorId,
        cause,
        summary: e.summary,
        note: e.note,
        detail: e.detail,
      })),
    );
}

/** Employees' names by email, lowercased; an email nobody has is left out. */
async function namesOf(emails: string[]): Promise<Map<string, string>> {
  if (emails.length === 0) return new Map();
  const { rows } = await db.execute<{ email: string; full_name: string }>(sql`
    select distinct on (e.email) e.email, e.full_name from ${employees} e
     where e.email in (${sql.join(
       emails.map((m) => sql`${m}`),
       sql`, `,
     )}) and e.full_name <> ''
     order by e.email, e.active desc`);
  return new Map(rows.map((r) => [r.email, r.full_name]));
}

/**
 * Runs `work`, then writes down what it changed on the roster as `cause`: for everyone, or for the one person `scope`
 * names. A failure to write it is logged, since the work itself is done.
 */
export async function withRosterHistory<T>(
  eventId: string,
  cause: RosterChangeCause,
  scope: RosterScope,
  work: () => Promise<T>,
): Promise<T> {
  const before = await snapshotRoster(eventId, scope);
  const result = await work();
  try {
    await recordRosterDiff(eventId, cause, before, await snapshotRoster(eventId, scope));
  } catch (err) {
    console.error(`The roster history of event ${eventId} was not written`, err);
  }
  return result;
}

/** People marked as having left the company, or as back, by `markLeavers`: one line each in their history, as HiBob's. */
export async function recordLeavers(
  rows: { id: string; event_id: string; email: string | null; left: boolean; tracks: string | null; rsvp: boolean | null }[],
): Promise<void> {
  const byEvent = new Map<string, Entry[]>();
  for (const r of rows) {
    const note = r.left
      ? [r.tracks ? `Was on ${r.tracks}` : "", r.rsvp === true ? "Had RSVP'd coming" : r.rsvp === false ? "Had RSVP'd not coming" : ""]
          .filter(Boolean)
          .join("; ")
      : "";
    byEvent.set(r.event_id, [
      ...(byEvent.get(r.event_id) ?? []),
      {
        rosterId: r.id,
        email: r.email,
        summary: r.left ? "Removed: left the company (inactive in HiBob)" : "Back: active in HiBob again",
        note,
        detail: { kind: r.left ? "left" : "returned" },
      },
    ]);
  }
  for (const [eventId, entries] of byEvent) await insertEntries(eventId, "hibob", null, entries);
}

// ─── Reading it ─────────────────────────────────────────────────────────────

export type RosterChange = {
  id: string;
  at: string;
  /** What started it; `rsvp` for an RSVP they (or someone for them) saved. */
  cause: RosterChangeCause | "rsvp";
  summary: string;
  note: string;
  /** Whoever made it, by name: a person, or HiBob or the system. */
  by: string;
};

type RawChange = {
  id: string;
  at: Date | string;
  cause: RosterChangeCause | "rsvp";
  summary: string;
  note: string;
  by: string | null;
  rsvp: { attending: boolean; tracks: string[] | null; local: boolean; reason: string; from: string | null; to: string | null } | null;
};

/**
 * One person's history on the roster, newest first, a page at a time: the changes written down for them, by email
 * (or for a guest given none, by roster id), and each RSVP saved for them. Null when they are not on this roster.
 */
export async function listRosterHistory(eventId: string, rosterId: string, page: number): Promise<Page<RosterChange> | null> {
  const [person] = (
    await db.execute<{ id: string; email: string | null; name: string }>(sql`
      select r.id, r.email,
             coalesce((select nullif(e.full_name, '') from ${employees} e where e.email = r.email order by e.active desc limit 1),
                      nullif(trim(r.first_name || ' ' || r.last_name), ''), r.email, '') as name
        from ${eventRoster} r where r.event_id = ${eventId} and r.id = ${rosterId}`)
  ).rows;
  if (!person) return null;
  const { limit, offset } = pageWindow(page);
  const who = person.email ? sql`c.email = ${person.email}` : sql`c.roster_id = ${person.id}`;
  const { rows } = await db.execute<RawChange>(sql`
    select * from (
      select c.id::text as id, c.at, c.cause, c.summary, c.note, coalesce(nullif(u.name, ''), u.email) as by, null::jsonb as rsvp
        from ${eventRosterChanges} c left join ${users} u on u.id = c.actor_id
       where c.event_id = ${eventId} and ${who}
      union all
      select v.id::text, v.submitted_at, 'rsvp', '', '', coalesce(nullif(u.name, ''), u.email),
             jsonb_build_object('attending', v.attending, 'tracks', v.track_ids, 'local', v.local, 'reason', v.decline_reason,
                                'from', v.hotel_arrival::text, 'to', v.hotel_departure::text)
        from ${eventRsvpResponses} v left join ${users} u on u.id = v.saved_by
       where v.event_id = ${eventId} and v.email = ${person.email ?? null}
    ) h
     order by h.at desc, h.id
     limit ${limit} offset ${offset}`);
  const trackNames = new Map(
    (
      await db.execute<{ id: string; name: string }>(sql`
        select t.id::text as id, t.name from ${eventTracks} t where t.event_id = ${eventId} limit ${EVENT_LIMITS.tracks}`)
    ).rows.map((t) => [t.id, t.name]),
  );
  const changes = rows.map((r): RosterChange => {
    const at = new Date(r.at).toISOString();
    if (r.rsvp) {
      const v = r.rsvp;
      const tracks = v.tracks?.map((t) => trackNames.get(t) ?? "a removed track").join(", ");
      return {
        id: r.id,
        at,
        cause: "rsvp",
        summary: v.attending ? (tracks ? `RSVP'd coming to ${tracks}` : "RSVP'd coming") : "RSVP'd not coming",
        note: v.attending ? (v.local ? "Local: no hotel" : v.from && v.to ? `Hotel ${days(v.from, v.to)}` : "") : v.reason,
        by: r.by ?? (person.name || "Themself"),
      };
    }
    const by = r.by ?? (r.cause === "hibob" || r.cause === "sync" ? "HiBob" : "System");
    // The row already says who, so "Shawn Pearson: Shawn Pearson set…" drops the second name.
    const summary = [`${by} set `, `${by} took back `].some((p) => r.summary.startsWith(p)) ? r.summary.slice(by.length + 1) : r.summary;
    return { id: r.id, at, cause: r.cause, summary, note: r.note, by };
  });
  return toPage(changes, page);
}
