/**
 * Google Meetings against a real database, with the Revenue Enablement
 * calendar and Zoom played by a fake `fetch`: picking meetings, connecting an
 * account, and what Sync Now reads, invites and takes back. Nothing leaves the
 * machine.
 *
 * The sync works on the whole database: every picked meeting, the whole
 * Cohort tab and the active bootcamp. So the suite names its meetings with
 * `TEST_PREFIX`, asserts only on its own candidates, keeps the test group off,
 * and moves the active bootcamp's start date out of the way if it must, putting
 * it back afterwards. The connections and the live setting are one row each;
 * those already there are put back too. A live run also forgets any meeting
 * the old create-a-meeting flow left in the scratch database.
 */

import "../support/test-env";

import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { and, eq, inArray, like } from "drizzle-orm";

process.env.AUTH_SECRET ||= "google-meetings-test-secret-google-meetings";
process.env.AUTH_GOOGLE_ID = "test-client-id";
process.env.AUTH_GOOGLE_SECRET = "test-client-secret";

import { db } from "@/db";
import {
  bootcampRegistrations,
  bootcamps,
  EVALS_SETTINGS_KEYS,
  employees,
  evalsSettings,
  GOOGLE_CONNECTION_KEY,
  googleConnections,
  googleMeetings,
  intakeResponses,
  meetingInvites,
  meetingOccurrences,
  meetingSelections,
  meetingSyncRuns,
  ZOOM_CONNECTION_KEY,
  zoomConnections,
} from "@/db/schema";
import { register } from "@/lib/cohorts/registrations";
import {
  cancelTestMeetingInvites,
  REVENUE_ENABLEMENT_CALENDAR_ID,
  runMeetingSync,
  takeMeetingGuestsOff,
  upcomingMeetingNames,
} from "@/lib/evals/meeting-sync";
import {
  createMeetingSelection,
  googleConnectionStatus,
  listMeetingSelections,
  listMeetingSyncChanges,
  meetingStatusesFor,
  saveGoogleConnection,
  setAttendanceMark,
  getMeetingFacilitators,
  setMeetingFacilitators,
  setMeetingEmailInvites,
  setMeetingSyncLive,
  updateMeetingSelection,
  type GoogleConnection,
} from "@/lib/evals/google-meetings";
import { saveTestGroup } from "@/lib/cohorts/test-group";
import { MEETING_SELECTION_LIST, MEETING_SYNC_CHANGE_LIST } from "@/lib/list-specs";
import { sealSecret } from "@/lib/secret-box";
import { ZOOM_SCOPES } from "@/lib/zoom";
import { saveZoomConnection } from "@/lib/zoom-connection";
import { PERSONAS } from "../support/access";
import { TEST_EMAIL_DOMAIN, TEST_PREFIX } from "../support/db";
import { testScope, type TestUser } from "../support/seed";

const scope = testScope("gmeet");
const DAY = 24 * 60 * 60_000;
const today = new Date().toISOString().slice(0, 10);
const ORGANIZER = `${TEST_PREFIX}organizer@${TEST_EMAIL_DOMAIN}`;
const ZOOM_USER = `${TEST_PREFIX}zoomuser@${TEST_EMAIL_DOMAIN}`;
const NAME = `${TEST_PREFIX}Pitch Practice`;
const ZOOM_ID = "91234567890";

let admin: TestUser;
let saved: GoogleConnection | null = null;
let savedZoom: typeof zoomConnections.$inferSelect | null = null;
let savedSettings: (typeof evalsSettings.$inferSelect)[] = [];
/** The active bootcamp, and its start date before the suite moved it, if it did. */
let bootcamp: { id: string; startDate: string; movedFrom: string | null };

/* ------------------------------------------------------------------ */
/* The calendar and Zoom, played by a fake fetch                       */
/* ------------------------------------------------------------------ */

type Call = { method: string; url: URL; body: Record<string, unknown> | null };
type Guest = { email: string; responseStatus?: string };
type FakeEvent = {
  id: string;
  summary: string;
  status?: string;
  start: { dateTime?: string; date?: string };
  end: { dateTime?: string; date?: string };
  location?: string;
  description?: string;
  conferenceData?: { entryPoints?: { uri?: string }[] } | null;
  attendees?: Guest[];
};
type FakeZoomMeeting = { id: number; host_email: string; join_url: string; password: string; settings: { alternative_hosts: string } };

const fake = {
  calls: [] as Call[],
  events: new Map<string, FakeEvent>(),
  /** Past sessions of a Zoom meeting, by meeting id; their participants by session uuid. */
  instances: new Map<string, { uuid: string; start_time: string }[]>(),
  participants: new Map<string, { name?: string; user_email?: string }[]>(),
  /** The meetings the connected Zoom user hosts, by id. Any other meeting answers "No permission", as Zoom does for one someone else hosts. */
  zoomMeetings: new Map<string, FakeZoomMeeting>(),
  reset() {
    this.zoomMeetings.clear();
    this.calls = [];
    this.events.clear();
    this.instances.clear();
    this.participants.clear();
  },
  /** The calls that changed an event, as `METHOD eventId`. */
  writes() {
    return this.calls
      .filter((c) => c.url.host === "www.googleapis.com" && c.method !== "GET")
      .map((c) => `${c.method} ${decodeURIComponent(c.url.pathname.split("/").at(-1)!)}`);
  },
  guests(eventId: string) {
    return (this.events.get(eventId)?.attendees ?? []).map((a) => a.email.toLowerCase());
  },
};

const json = (body: unknown, status = 200) =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const realFetch = globalThis.fetch;

async function fakeFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  const method = init?.method ?? "GET";
  const body = typeof init?.body === "string" && init.body.startsWith("{") ? (JSON.parse(init.body) as Record<string, unknown>) : null;
  fake.calls.push({ method, url, body });
  const path = url.pathname;

  if (url.host === "oauth2.googleapis.com") return json({ access_token: "google-token" });
  if (url.host === "zoom.us") {
    return json({
      access_token: "zoom-access",
      refresh_token: "zoom-refresh",
      expires_in: 3600,
      scope:
        "meeting:read:list_past_instances meeting:read:list_past_participants meeting:delete:meeting meeting:write:meeting meeting:read:meeting meeting:update:meeting user:read:user",
    });
  }
  if (url.host === "api.zoom.us") {
    const instances = /^\/v2\/past_meetings\/([^/]+)\/instances$/.exec(path);
    if (instances) return json({ meetings: fake.instances.get(decodeURIComponent(instances[1]!)) ?? [] });
    const participants = /^\/v2\/past_meetings\/([^/]+)\/participants$/.exec(path);
    if (participants) return json({ participants: fake.participants.get(decodeURIComponent(decodeURIComponent(participants[1]!))) ?? [] });
    if (/^\/v2\/meetings\/[^/]+$/.test(path) && method === "DELETE") return new Response(null, { status: 204 });
    const hosted = /^\/v2\/meetings\/([^/]+)$/.exec(path);
    if (hosted && method === "GET") {
      const found = fake.zoomMeetings.get(hosted[1]!);
      return found ? json(found) : json({ code: 4711, message: "No permission" }, 400);
    }
    if (hosted && method === "PATCH") {
      const found = fake.zoomMeetings.get(hosted[1]!);
      if (!found) return json({ code: 3001, message: "Meeting does not exist" }, 404);
      found.settings.alternative_hosts = String((body as { settings: { alternative_hosts: string } }).settings.alternative_hosts);
      return new Response(null, { status: 204 });
    }
    if (path === "/v2/users/me/meetings" && method === "POST") {
      const id = 70_000_000_000 + fake.zoomMeetings.size + 1;
      const made: FakeZoomMeeting = {
        id,
        host_email: ZOOM_USER,
        join_url: `https://harness-io.zoom.us/j/${id}?pwd=made`,
        password: "123456",
        settings: { alternative_hosts: String((body as { settings?: { alternative_hosts?: string } }).settings?.alternative_hosts ?? "") },
      };
      fake.zoomMeetings.set(String(id), made);
      return json(made, 201);
    }
  }
  if (url.host === "www.googleapis.com") {
    const match = /^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/.exec(path);
    if (match && decodeURIComponent(match[1]!) !== REVENUE_ENABLEMENT_CALENDAR_ID) {
      // The old flow's own calendar: its invites are only ever cancelled.
      if (method === "DELETE") return new Response(null, { status: 204 });
    } else if (match && !match[2] && method === "GET") {
      const from = Date.parse(url.searchParams.get("timeMin")!);
      const to = Date.parse(url.searchParams.get("timeMax")!);
      const items = [...fake.events.values()].filter((e) => {
        const start = Date.parse(e.start.dateTime ?? e.start.date!);
        const end = Date.parse(e.end.dateTime ?? e.end.date!);
        return end > from && start < to;
      });
      return json({ timeZone: "UTC", items });
    } else if (match && match[2]) {
      const id = decodeURIComponent(match[2]);
      const current = fake.events.get(id);
      if (!current) return json({ error: { message: "Not Found", errors: [{ reason: "notFound" }] } }, 404);
      if (method === "GET") return json(current);
      if (method === "PATCH") {
        fake.events.set(id, { ...current, ...(body as Partial<FakeEvent>) });
        return json(fake.events.get(id));
      }
    }
  }
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return realFetch(input, init);
  throw new Error(`unexpected ${method} ${url.href}`);
}

/** An event on the calendar, `days` from now, an hour long, with a Zoom link. */
function event(id: string, days: number, summary = NAME, extra: Partial<FakeEvent> = {}): FakeEvent {
  const start = new Date(Date.now() + days * DAY);
  const made = {
    id,
    summary,
    status: "confirmed",
    start: { dateTime: start.toISOString() },
    end: { dateTime: new Date(start.getTime() + 60 * 60_000).toISOString() },
    location: `https://harness-io.zoom.us/j/${ZOOM_ID}?pwd=x`,
    attendees: [],
    ...extra,
  };
  fake.events.set(id, made);
  return made;
}

/* ------------------------------------------------------------------ */
/* Setup                                                               */
/* ------------------------------------------------------------------ */

async function candidate(key: string, track: "sales" | "engineer") {
  const email = `${TEST_PREFIX}${key}@${TEST_EMAIL_DOMAIN}`;
  await db.insert(employees).values({
    id: `${TEST_PREFIX}${key}`,
    email,
    fullName: `Attendee ${key}`,
    title: "Account Executive",
    track,
    orgDepth: 2,
    startDate: today,
    activeEffectiveDate: today,
    raw: {},
  });
  return email.toLowerCase();
}

async function connect({ zoom = true }: { zoom?: boolean } = {}) {
  const result = await saveGoogleConnection(admin.id, {
    email: ORGANIZER,
    refreshToken: sealSecret("refresh"),
    scope: "openid email https://www.googleapis.com/auth/calendar",
  });
  assert.ok(result.ok);
  if (zoom) {
    await saveZoomConnection(admin.id, {
      email: ZOOM_USER,
      tokens: {
        accessToken: "zoom-access",
        refreshToken: "zoom-refresh",
        expiresAt: new Date(Date.now() + 3_600_000),
        scope: "meeting:read:list_past_instances",
      },
    });
  }
}

async function pick(
  stage: "bootcamp" | "intermediate" = "bootcamp",
  track: "sales" | "engineer" | "both" = "sales",
  name = NAME,
  allOccurrences = false,
) {
  const made = await createMeetingSelection(admin.id, { name, stage, track, allOccurrences });
  assert.ok(made.ok);
  return made.meeting.id;
}

const sync = (preview = false) => runMeetingSync("manual", admin.id, Date.now() + 60_000, { preview });

async function sync_ok(preview = false) {
  const result = await sync(preview);
  assert.ok(result.ok, JSON.stringify(result));
  return result;
}

async function invitesOf(meetingId: string) {
  return db
    .select({
      eventId: meetingOccurrences.eventId,
      email: meetingInvites.email,
      role: meetingInvites.role,
      test: meetingInvites.test,
      attendance: meetingInvites.attendance,
    })
    .from(meetingInvites)
    .innerJoin(meetingOccurrences, eq(meetingOccurrences.id, meetingInvites.occurrenceId))
    .where(eq(meetingOccurrences.meetingId, meetingId));
}

/** The calendar events stored as a meeting's occurrences, soonest first. */
async function occurrenceEvents(meetingId: string) {
  const rows = await db
    .select({ eventId: meetingOccurrences.eventId })
    .from(meetingOccurrences)
    .where(eq(meetingOccurrences.meetingId, meetingId))
    .orderBy(meetingOccurrences.startsAt);
  return rows.map((r) => r.eventId);
}

/** An occurrence that is over, stored as an earlier sync would have, with `email` invited to it. */
async function pastOccurrence(meetingId: string, email: string, daysAgo = 2) {
  const startsAt = new Date(Date.now() - daysAgo * DAY);
  const [occ] = await db
    .insert(meetingOccurrences)
    .values({
      meetingId,
      eventId: `past${daysAgo}`,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 60 * 60_000),
      startDate: startsAt.toISOString().slice(0, 10),
      zoomMeetingId: ZOOM_ID,
    })
    .returning({ id: meetingOccurrences.id });
  await db.insert(meetingInvites).values({ occurrenceId: occ!.id, email, role: "member" });
  fake.instances.set(ZOOM_ID, [{ uuid: "/abc//def==", start_time: startsAt.toISOString() }]);
  return occ!.id;
}

let salesEmail: string;
let engineerEmail: string;

before(async () => {
  await scope.setUp();
  [saved] = await db.select().from(googleConnections).where(eq(googleConnections.key, GOOGLE_CONNECTION_KEY));
  [savedZoom] = await db.select().from(zoomConnections).where(eq(zoomConnections.key, ZOOM_CONNECTION_KEY));
  const keys = [
    EVALS_SETTINGS_KEYS.meetingSyncLive,
    EVALS_SETTINGS_KEYS.meetingFacilitators,
    EVALS_SETTINGS_KEYS.testGroupOn,
    EVALS_SETTINGS_KEYS.testGroupMembers,
    EVALS_SETTINGS_KEYS.testGroupSuffix,
  ];
  savedSettings = await db.select().from(evalsSettings).where(inArray(evalsSettings.key, keys));
  await db.delete(employees).where(like(employees.id, `${TEST_PREFIX}%`));
  admin = await scope.createUser("admin", PERSONAS.assessmentsAdmin);
  salesEmail = await candidate("gm_sales", "sales");
  engineerEmail = await candidate("gm_engineer", "engineer");

  // Occurrences up to 8 days out must fall before the bootcamp starts.
  const id = await scope.activeBootcamp(admin.id);
  const [row] = await db.select({ startDate: bootcamps.startDate }).from(bootcamps).where(eq(bootcamps.id, id));
  const wanted = new Date(Date.now() + 10 * DAY).toISOString().slice(0, 10);
  bootcamp = { id, startDate: wanted, movedFrom: null };
  if (row!.startDate < wanted) {
    bootcamp.movedFrom = row!.startDate;
    await db.update(bootcamps).set({ startDate: wanted }).where(eq(bootcamps.id, id));
  } else {
    bootcamp.startDate = row!.startDate;
  }
  globalThis.fetch = fakeFetch as typeof fetch;
  process.env.ZOOM_CLIENT_ID = "zoom-id";
  process.env.ZOOM_CLIENT_SECRET = "zoom-secret";
});

beforeEach(async () => {
  fake.reset();
  await db.delete(meetingSelections).where(like(meetingSelections.name, `${TEST_PREFIX}%`));
  await db.delete(meetingSyncRuns).where(eq(meetingSyncRuns.status, "running"));
  await db.delete(googleConnections).where(eq(googleConnections.key, GOOGLE_CONNECTION_KEY));
  await db.delete(zoomConnections).where(eq(zoomConnections.key, ZOOM_CONNECTION_KEY));
  await saveTestGroup(admin.id, { on: false });
  await setMeetingSyncLive(admin.id, true);
  await setMeetingFacilitators(admin.id, [{ email: admin.email, fullName: "Admin" }]);
});

after(async () => {
  globalThis.fetch = realFetch;
  await db.delete(meetingSelections).where(like(meetingSelections.name, `${TEST_PREFIX}%`));
  await db.delete(googleConnections).where(eq(googleConnections.key, GOOGLE_CONNECTION_KEY));
  if (saved) await db.insert(googleConnections).values(saved);
  await db.delete(zoomConnections).where(eq(zoomConnections.key, ZOOM_CONNECTION_KEY));
  if (savedZoom) await db.insert(zoomConnections).values(savedZoom);
  const keys = [
    EVALS_SETTINGS_KEYS.meetingSyncLive,
    EVALS_SETTINGS_KEYS.meetingFacilitators,
    EVALS_SETTINGS_KEYS.testGroupOn,
    EVALS_SETTINGS_KEYS.testGroupMembers,
    EVALS_SETTINGS_KEYS.testGroupSuffix,
  ];
  await db.delete(evalsSettings).where(inArray(evalsSettings.key, keys));
  if (savedSettings.length > 0) await db.insert(evalsSettings).values(savedSettings);
  if (bootcamp?.movedFrom) await db.update(bootcamps).set({ startDate: bootcamp.movedFrom }).where(eq(bootcamps.id, bootcamp.id));
  await db.delete(employees).where(like(employees.id, `${TEST_PREFIX}%`));
  await scope.tearDown();
});

/* ------------------------------------------------------------------ */

describe("picked meetings", () => {
  test("are listed by name, and a name already picked is refused whatever its case", async () => {
    await pick("intermediate", "engineer");
    assert.deepEqual(await createMeetingSelection(admin.id, { name: NAME.toUpperCase(), stage: "bootcamp", track: "sales" }), {
      ok: false,
      error: "duplicate",
    });
    const page = await listMeetingSelections({ ...MEETING_SELECTION_LIST, q: TEST_PREFIX, page: 1 });
    assert.deepEqual(
      page.rows.map((r) => [r.name, r.stage, r.track, r.syncedAt]),
      [[NAME, "intermediate", "engineer", null]],
    );
  });

  test("the picker lists each name on the calendar once, leaving out all-day and cancelled events", async () => {
    await connect();
    event("a1", 1);
    event("a2", 4, `  ${NAME.toLowerCase()} `);
    event("b1", 2, `${TEST_PREFIX}Cancelled`, { status: "cancelled" });
    event("c1", 3, `${TEST_PREFIX}All day`, { start: { date: today }, end: { date: today } });
    const result = await upcomingMeetingNames();
    assert.ok(result.ok);
    const ours = result.names.filter((n) => n.name.toLowerCase().startsWith(TEST_PREFIX));
    assert.deepEqual(
      ours.map((n) => [n.name, n.occurrences]),
      [[NAME, 2]],
    );
  });

  test("the picker is refused with no account connected", async () => {
    const result = await upcomingMeetingNames();
    assert.equal(result.ok ? null : result.error, "not_connected");
  });
});

describe("the connection", () => {
  test("never shows its token, and a different account is refused only while an old-flow invite is on its calendar", async () => {
    await connect();
    const status = await googleConnectionStatus();
    assert.equal(status?.email, ORGANIZER);
    assert.ok(!("refreshToken" in (status ?? {})));

    const other = { email: `other@${TEST_EMAIL_DOMAIN}`, refreshToken: sealSecret("r"), scope: "" };
    const [legacy] = await db
      .insert(googleMeetings)
      .values({
        title: `${TEST_PREFIX}Old`,
        startsAt: new Date(Date.now() + DAY),
        durationMinutes: 30,
        googleEventId: "old1",
        createdBy: admin.id,
      })
      .returning({ id: googleMeetings.id });
    assert.deepEqual(await saveGoogleConnection(admin.id, other), { ok: false, error: "different_account", current: ORGANIZER });
    await db.delete(googleMeetings).where(eq(googleMeetings.id, legacy!.id));
    assert.deepEqual(await saveGoogleConnection(admin.id, other), { ok: true, replaced: true });
  });
});

describe("Sync Now", () => {
  test("is refused with no account connected", async () => {
    const result = await sync();
    assert.equal(result.ok ? null : result.error, "not_connected");
  });

  test("a second sync while one runs is turned away", async () => {
    await connect();
    await db.insert(meetingSyncRuns).values({ triggeredBy: admin.id, dryRun: true });
    const result = await sync();
    assert.equal(result.ok ? null : result.error, "already_running");
  });

  test("a dry run logs whom it would invite, stores the occurrences it read, and changes no invite", async () => {
    await connect();
    const id = await pick();
    event("e1", 1);
    const result = await sync_ok(true);
    assert.equal(result.dryRun, true);
    assert.deepEqual(fake.writes(), []);
    assert.deepEqual(await invitesOf(id), []);
    assert.deepEqual(await occurrenceEvents(id), ["e1"]);
    const [row] = await db.select({ syncedAt: meetingSelections.syncedAt }).from(meetingSelections).where(eq(meetingSelections.id, id));
    assert.equal(row!.syncedAt, null);
    const changes = await listMeetingSyncChanges(result.runId, { ...MEETING_SYNC_CHANGE_LIST, q: salesEmail, page: 1 });
    assert.deepEqual(
      changes.rows.map((c) => [c.action, c.email]),
      [["invited", salesEmail]],
    );
  });

  test("after a dry run the Cohort tab lists every occurrence of a meeting that invites to all of them, and a live run invites to the same ones", async () => {
    await connect();
    const id = await pick("bootcamp", "sales", NAME, true);
    event("e1", 1);
    event("e2", 2);
    event("e3", 3);
    await sync_ok(true);
    const [status] = (await meetingStatusesFor([{ email: salesEmail, stage: "bootcamp", track: "sales" }])).get(salesEmail)!;
    assert.equal(status!.mark, "uninvited");
    assert.equal(status!.predicted, true);
    assert.deepEqual(
      status!.instances?.map((x) => x.mark),
      ["uninvited", "uninvited", "uninvited"],
    );
    assert.deepEqual(fake.writes(), []);

    await sync_ok();
    assert.deepEqual(await occurrenceEvents(id), ["e1", "e2", "e3"]);
    const mine = (await invitesOf(id)).filter((inv) => inv.email === salesEmail).map((inv) => inv.eventId);
    assert.deepEqual(mine.sort(), ["e1", "e2", "e3"]);
  });

  test("a dry run forgets an occurrence no longer on the calendar", async () => {
    await connect();
    const id = await pick();
    event("e1", 1);
    event("e2", 8);
    await sync_ok(true);
    fake.events.delete("e2");
    await sync_ok(true);
    assert.deepEqual(await occurrenceEvents(id), ["e1"]);
  });

  test("after a dry run, someone with no occurrence in their window has none left", async (t) => {
    await connect();
    const id = await pick();
    const [row] = await db
      .select({ btcDays: bootcamps.btcDays, intDays: bootcamps.intDays })
      .from(bootcamps)
      .where(eq(bootcamps.id, bootcamp.id));
    const lastDay = new Date(`${bootcamp.startDate}T00:00:00Z`).getTime() + (Math.max(row!.btcDays ?? 0, row!.intDays ?? 0, 1) - 1) * DAY;
    const afterDays = Math.ceil((lastDay - Date.now()) / DAY) + 2;
    if (afterDays > 55) return t.skip("the active bootcamp ends past the calendar's 60 days");
    event("e1", afterDays);
    await sync_ok(true);
    const statuses = (await meetingStatusesFor([{ email: salesEmail, stage: "bootcamp", track: "sales" }])).get(salesEmail)!;
    assert.equal(statuses.find((x) => x.meetingId === id)!.mark, "none_left");
  });

  test("invites whom the meeting is for to its next occurrence, with the facilitators, and sends nothing twice", async () => {
    await connect();
    const id = await pick();
    event("e1", 1);
    event("e2", 5);
    const first = await sync_ok();
    assert.equal(first.dryRun, false);

    const guests = fake.guests("e1");
    assert.ok(guests.includes(salesEmail), "the Bootcamp Sales candidate is invited");
    assert.ok(!guests.includes(engineerEmail), "an engineer is not");
    assert.ok(guests.includes(admin.email), "the facilitator is");
    assert.ok(!fake.guests("e2").includes(salesEmail), "to one occurrence only");
    const patch = fake.calls.find((c) => c.method === "PATCH")!;
    assert.equal(patch.url.searchParams.get("sendUpdates"), "none", "Google emails no one");
    assert.deepEqual(
      (await invitesOf(id))
        .filter((i) => i.email === salesEmail || i.email === admin.email)
        .map((i) => [i.eventId, i.email, i.role])
        .sort(),
      [
        ["e1", admin.email, "administrator"],
        ["e1", salesEmail, "member"],
      ].sort(),
    );

    fake.calls = [];
    await sync_ok();
    assert.deepEqual(fake.writes(), [], "an invite already right is left alone");
  });

  test("all meetings invites to every occurrence before the bootcamp, and one at a time takes the extras back", async () => {
    await connect();
    const id = await pick("bootcamp", "sales", NAME, true);
    event("e1", 1);
    event("e2", 5);
    await sync_ok();
    assert.ok(fake.guests("e1").includes(salesEmail) && fake.guests("e2").includes(salesEmail), "on both");
    assert.ok(fake.guests("e2").includes(admin.email), "with the facilitator on each");

    assert.ok((await updateMeetingSelection(id, { allOccurrences: false })).ok);
    await sync_ok();
    assert.ok(fake.guests("e1").includes(salesEmail), "keeps the first");
    assert.ok(!fake.guests("e2").includes(salesEmail), "and loses the rest");
  });

  test("an intermediate meeting invites a bootcamp candidate only once they RSVP, and only after the bootcamp", async (t) => {
    const [row] = await db
      .select({ btcDays: bootcamps.btcDays, intDays: bootcamps.intDays })
      .from(bootcamps)
      .where(eq(bootcamps.id, bootcamp.id));
    const lastDay = new Date(`${bootcamp.startDate}T00:00:00Z`).getTime() + (Math.max(row!.btcDays ?? 0, row!.intDays ?? 0, 1) - 1) * DAY;
    const afterDays = Math.ceil((lastDay - Date.now()) / DAY) + 2;
    if (afterDays > 55) return t.skip("the active bootcamp ends past the calendar's 60 days");
    await connect();
    const id = await pick("intermediate", "sales");
    event("e1", 1);
    event("e2", afterDays);
    try {
      await sync_ok();
      assert.ok(!fake.guests("e1").includes(salesEmail) && !fake.guests("e2").includes(salesEmail), "not before they RSVP");

      // Answers alone, as for an earlier class, are no RSVP to this one: it is registering for it.
      await db.insert(intakeResponses).values({ form: "bootcamp", email: salesEmail, answers: {} });
      await sync_ok();
      assert.ok(!fake.guests("e2").includes(salesEmail), "not on answers for no class in particular");

      assert.deepEqual(await register("bootcamp", salesEmail, false), { id: bootcamp.id, startDate: bootcamp.startDate });
      await sync_ok();
      assert.ok(!fake.guests("e1").includes(salesEmail), "not before the bootcamp");
      assert.ok(fake.guests("e2").includes(salesEmail), "but after it");
      const [status] = (await meetingStatusesFor([{ email: salesEmail, stage: "bootcamp", track: "sales" }])).get(salesEmail)!;
      assert.equal(status?.meetingId, id);
      assert.equal(status?.mark, "pending");
    } finally {
      await db.delete(intakeResponses).where(eq(intakeResponses.email, salesEmail));
      await db.delete(bootcampRegistrations).where(eq(bootcampRegistrations.email, salesEmail));
    }
  });

  test("a guest's reply is read back, and shows on the Cohort tab", async () => {
    await connect();
    const id = await pick();
    event("e1", 1);
    await sync_ok();
    let [status] = (await meetingStatusesFor([{ email: salesEmail, stage: "bootcamp", track: "sales" }])).get(salesEmail)!;
    assert.deepEqual([status!.meetingId, status!.mark], [id, "pending"]);

    fake.events.get("e1")!.attendees = fake.events
      .get("e1")!
      .attendees!.map((a) => (a.email === salesEmail ? { ...a, responseStatus: "accepted" } : a));
    await sync_ok();
    [status] = (await meetingStatusesFor([{ email: salesEmail, stage: "bootcamp", track: "sales" }])).get(salesEmail)!;
    assert.equal(status!.mark, "accepted");
  });

  test("someone who declines is invited to the next occurrence at once, and accepting after all undoes it", async () => {
    await connect();
    const id = await pick();
    event("e1", 1);
    const second = event("e2", 2);
    await sync_ok();
    const reply = (responseStatus: string) => {
      fake.events.get("e1")!.attendees = fake.events
        .get("e1")!
        .attendees!.map((a) => (a.email === salesEmail ? { ...a, responseStatus } : a));
    };
    const status = async () => (await meetingStatusesFor([{ email: salesEmail, stage: "bootcamp", track: "sales" }])).get(salesEmail)![0]!;
    const mine = async () =>
      (await invitesOf(id))
        .filter((inv) => inv.email === salesEmail)
        .map((inv) => inv.eventId)
        .sort();

    reply("declined");
    const preview = await sync_ok(true);
    assert.equal(preview.invited, 1, "a dry run reads the reply too");
    assert.ok(!fake.guests("e2").includes(salesEmail), "and changes nothing");
    assert.deepEqual(await mine(), ["e1"]);

    const result = await sync_ok();
    assert.ok(result.ok && result.runId);
    assert.ok(fake.guests("e2").includes(salesEmail), "invited to the next one");
    assert.ok(fake.guests("e1").includes(salesEmail), "and left on the one they declined");
    const changes = await listMeetingSyncChanges(result.runId, { ...MEETING_SYNC_CHANGE_LIST, q: salesEmail, page: 1 });
    assert.deepEqual(
      changes.rows.map((c) => [c.action, c.detail]),
      [["invited", "Declined an earlier one."]],
    );
    const moved = await status();
    assert.deepEqual([moved.mark, moved.startsAt?.toISOString()], ["pending", new Date(second.start!.dateTime!).toISOString()]);

    await sync_ok();
    assert.deepEqual(await mine(), ["e1", "e2"], "a later sync leaves it there");

    reply("accepted");
    await sync_ok();
    assert.deepEqual(await mine(), ["e1"]);
    assert.ok(!fake.guests("e2").includes(salesEmail), "the later invite was the spare one");
  });

  test("declining the last occurrence leaves them on it, and the Cohort tab says none are left", async () => {
    await connect();
    await pick();
    event("e1", 1);
    await sync_ok();
    fake.events.get("e1")!.attendees = fake.events
      .get("e1")!
      .attendees!.map((a) => (a.email === salesEmail ? { ...a, responseStatus: "declined" } : a));
    await sync_ok();
    assert.ok(fake.guests("e1").includes(salesEmail));
    const [status] = (await meetingStatusesFor([{ email: salesEmail, stage: "bootcamp", track: "sales" }])).get(salesEmail)!;
    assert.equal(status!.mark, "none_left");
  });

  test("the Cohort tab gives someone not yet invited the occurrence the next sync would pick, and flags one outside 9 to 5", async () => {
    await connect();
    const id = await pick();
    // 13:00 to 14:00 UTC two days out: before 9:00 in Chicago, mid-afternoon in London.
    const day = new Date(Date.now() + 2 * DAY).toISOString().slice(0, 10);
    const startsAt = `${day}T13:00:00.000Z`;
    event("e1", 2, NAME, { start: { dateTime: startsAt }, end: { dateTime: `${day}T14:00:00.000Z` } });
    event("e2", 5);
    await sync_ok();
    // As if they joined the cohort after this sync: on no invite yet.
    const [occ] = await db
      .select({ id: meetingOccurrences.id })
      .from(meetingOccurrences)
      .where(and(eq(meetingOccurrences.meetingId, id), eq(meetingOccurrences.eventId, "e1")));
    await db.delete(meetingInvites).where(and(eq(meetingInvites.occurrenceId, occ!.id), eq(meetingInvites.email, salesEmail)));
    const status = async () => (await meetingStatusesFor([{ email: salesEmail, stage: "bootcamp", track: "sales" }])).get(salesEmail)![0]!;
    try {
      await db.update(employees).set({ timezone: "America/Chicago" }).where(eq(employees.email, salesEmail));
      const chicago = await status();
      assert.deepEqual(
        [chicago.mark, chicago.predicted, chicago.startsAt?.toISOString(), chicago.timezone, chicago.outOfHours],
        ["uninvited", true, startsAt, "America/Chicago", true],
      );

      await db.update(employees).set({ timezone: "Europe/London" }).where(eq(employees.email, salesEmail));
      assert.equal((await status()).outOfHours, false);

      await db.update(employees).set({ timezone: null }).where(eq(employees.email, salesEmail));
      const none = await status();
      assert.deepEqual([none.predicted, none.outOfHours], [true, false]);

      await sync_ok();
      const invited = await status();
      assert.deepEqual(
        [invited.mark, invited.predicted, invited.startsAt?.toISOString()],
        ["pending", false, startsAt],
        "the sync invites them to the one predicted",
      );
    } finally {
      await db.update(employees).set({ timezone: null }).where(eq(employees.email, salesEmail));
    }
  });

  test("the Cohort tab lists every occurrence of a meeting that invites to all of them, with how each stands", async () => {
    await connect();
    const id = await pick("bootcamp", "sales", NAME, true);
    await pastOccurrence(id, salesEmail);
    fake.participants.set("/abc//def==", [{ name: "Someone Else", user_email: `else@${TEST_EMAIL_DOMAIN}` }]);
    event("e1", 2);
    event("e2", 5);
    await sync_ok();
    // As if the sync had not reached e2 for them yet: the next one adds it.
    const [occ] = await db
      .select({ id: meetingOccurrences.id })
      .from(meetingOccurrences)
      .where(and(eq(meetingOccurrences.meetingId, id), eq(meetingOccurrences.eventId, "e2")));
    await db.delete(meetingInvites).where(and(eq(meetingInvites.occurrenceId, occ!.id), eq(meetingInvites.email, salesEmail)));
    const [status] = (await meetingStatusesFor([{ email: salesEmail, stage: "bootcamp", track: "sales" }])).get(salesEmail)!;
    assert.equal(status!.mark, "pending");
    assert.deepEqual(
      status!.instances?.map((x) => x.mark),
      ["missed", "pending", "uninvited"],
    );
    const starts = status!.instances!.map((x) => x.startsAt.getTime());
    assert.deepEqual(
      starts,
      [...starts].sort((a, b) => a - b),
      "soonest first",
    );

    assert.ok((await updateMeetingSelection(id, { allOccurrences: false })).ok);
    const [single] = (await meetingStatusesFor([{ email: salesEmail, stage: "bootcamp", track: "sales" }])).get(salesEmail)!;
    assert.equal(single!.instances, null, "one at a time has no instances");
  });

  test("someone Zoom did not see join is counted missing and invited to the next occurrence", async () => {
    await connect();
    const id = await pick();
    await pastOccurrence(id, salesEmail);
    fake.participants.set("/abc//def==", [{ name: "Someone Else", user_email: `else@${TEST_EMAIL_DOMAIN}` }]);
    event("e1", 1);
    const result = await sync_ok();
    assert.ok(result.missed >= 1);

    const mine = (await invitesOf(id)).filter((i) => i.email === salesEmail);
    assert.deepEqual(mine.map((i) => [i.eventId, i.attendance]).sort(), [
      ["e1", null],
      ["past2", "missed"],
    ]);
    const changes = await listMeetingSyncChanges(result.runId, { ...MEETING_SYNC_CHANGE_LIST, q: salesEmail, page: 1 });
    assert.ok(changes.rows.some((c) => c.action === "invited" && c.detail === "Missed an earlier one."));
    // The past session's uuid starts with `/`, so Zoom wants it encoded twice.
    assert.ok(fake.calls.some((c) => c.url.pathname.includes("%252Fabc%252F%252Fdef%253D%253D")));
  });

  test("someone Zoom saw join, by their full name, is done and not invited again", async () => {
    await connect();
    const id = await pick();
    await pastOccurrence(id, salesEmail);
    fake.participants.set("/abc//def==", [{ name: "attendee  GM_SALES" }]);
    event("e1", 1);
    await sync_ok();
    assert.ok(!fake.guests("e1").includes(salesEmail));
    const [status] = (await meetingStatusesFor([{ email: salesEmail, stage: "bootcamp", track: "sales" }])).get(salesEmail)!;
    assert.deepEqual([status!.mark, status!.marked], ["attended", null]);
  });

  test("an administrator's mark overrides Zoom, and takes them off what is still to come", async () => {
    await connect();
    const id = await pick();
    event("e1", 1);
    await sync_ok();
    assert.ok(fake.guests("e1").includes(salesEmail));

    assert.ok((await setAttendanceMark(admin.id, id, { email: salesEmail, attended: true })).ok);
    await sync_ok();
    assert.ok(!fake.guests("e1").includes(salesEmail), "taken off the invite they no longer need");
    const [status] = (await meetingStatusesFor([{ email: salesEmail, stage: "bootcamp", track: "sales" }])).get(salesEmail)!;
    assert.deepEqual([status!.mark, status!.marked], ["attended", true]);
  });

  test("with no occurrence left before the bootcamp, no one is invited and the Cohort tab says so", async () => {
    await connect();
    const id = await pick();
    // On the bootcamp's first day: too late.
    const late = Math.ceil((Date.parse(`${bootcamp.startDate}T12:00:00Z`) - Date.now()) / DAY);
    event("late", late);
    const result = await sync_ok();
    assert.ok(result.noneLeft >= 1);
    assert.ok(!fake.guests("late").includes(salesEmail));
    const [status] = (await meetingStatusesFor([{ email: salesEmail, stage: "bootcamp", track: "sales" }])).get(salesEmail)!;
    assert.deepEqual([status!.meetingId, status!.mark], [id, "none_left"]);
  });

  test("a meeting that invites to every occurrence raises no alert with none left before the bootcamp", async () => {
    await connect();
    const id = await pick("bootcamp", "sales", NAME, true);
    // On the bootcamp's first day: too late.
    const late = Math.ceil((Date.parse(`${bootcamp.startDate}T12:00:00Z`) - Date.now()) / DAY);
    event("late", late);
    const result = await sync_ok();
    assert.ok(!fake.guests("late").includes(salesEmail));
    const problems = await listMeetingSyncChanges(result.runId, { ...MEETING_SYNC_CHANGE_LIST, q: salesEmail, page: 1 }, "problems");
    assert.deepEqual(problems.rows, []);
    const [status] = (await meetingStatusesFor([{ email: salesEmail, stage: "bootcamp", track: "sales" }])).get(salesEmail)!;
    assert.deepEqual([status!.meetingId, status!.mark], [id, "finished"]);
  });

  test("a guest added by hand stays when the meeting stops being for them", async () => {
    await connect();
    const id = await pick();
    event("e1", 1);
    await sync_ok();
    const byHand = `by.hand@${TEST_EMAIL_DOMAIN}`;
    fake.events.get("e1")!.attendees!.push({ email: byHand, responseStatus: "accepted" });

    assert.ok((await updateMeetingSelection(id, { track: "engineer" })).ok);
    await sync_ok();
    const guests = fake.guests("e1");
    assert.ok(guests.includes(engineerEmail));
    assert.ok(!guests.includes(salesEmail), "the sync takes off the Sales candidate it added");
    assert.ok(guests.includes(byHand), "but not someone added by hand");
  });

  test("the Cohort tab shows who the next sync takes off a meeting no longer for them, until it has", async () => {
    await connect();
    const id = await pick("bootcamp", "both");
    event("e1", 1);
    await sync_ok();
    assert.ok((await updateMeetingSelection(id, { track: "sales" })).ok);

    const status = async () =>
      (await meetingStatusesFor([{ email: engineerEmail, stage: "bootcamp", track: "engineer" }]))
        .get(engineerEmail)!
        .find((x) => x.meetingId === id);
    const leaving = await status();
    assert.equal(leaving?.mark, "leaving");
    assert.deepEqual([leaving?.leaving?.why, leaving?.leaving?.dryRun, leaving?.leaving?.occurrences.length], ["not_for_them", false, 1]);
    assert.equal(leaving?.startsAt?.getTime(), leaving?.leaving?.occurrences[0]?.startsAt.getTime());

    await setMeetingSyncLive(admin.id, false);
    assert.equal((await status())?.leaving?.dryRun, true, "a dry run only logs it");
    await setMeetingSyncLive(admin.id, true);

    await saveTestGroup(admin.id, { on: true, suffix: "test", members: [] });
    assert.equal(await status(), undefined, "no sync touches a real invite with the test group on");
    await saveTestGroup(admin.id, { on: false });

    await sync_ok();
    assert.ok(!fake.guests("e1").includes(engineerEmail));
    assert.equal(await status(), undefined);
  });

  test("the Cohort tab shows the next sync taking someone marked complete off, then that they attended", async () => {
    await connect();
    const id = await pick();
    event("e1", 1);
    await sync_ok();
    assert.ok((await setAttendanceMark(admin.id, id, { email: salesEmail, attended: true })).ok);

    const status = async () => (await meetingStatusesFor([{ email: salesEmail, stage: "bootcamp", track: "sales" }])).get(salesEmail)![0]!;
    const leaving = await status();
    assert.deepEqual([leaving.mark, leaving.marked, leaving.leaving?.why], ["leaving", true, "attended"]);

    await sync_ok();
    const done = await status();
    assert.deepEqual([done.mark, done.leaving], ["attended", null]);
  });

  test("the Cohort tab shows no removal for a guest the sync did not add, as it leaves them on the event", async () => {
    await connect();
    const id = await pick();
    event("e1", 1);
    fake.events.get("e1")!.attendees = [{ email: salesEmail, responseStatus: "accepted" }];
    await sync_ok();
    assert.ok((await setAttendanceMark(admin.id, id, { email: salesEmail, attended: true })).ok);

    const [status] = (await meetingStatusesFor([{ email: salesEmail, stage: "bootcamp", track: "sales" }])).get(salesEmail)!;
    assert.deepEqual([status!.mark, status!.leaving], ["attended", null]);
  });

  test("the Cohort tab marks each occurrence of a meeting that invites to all of them that the next sync takes someone off", async () => {
    await connect();
    const id = await pick("bootcamp", "sales", NAME, true);
    event("e1", 1);
    event("e2", 2);
    await sync_ok();
    assert.ok((await setAttendanceMark(admin.id, id, { email: salesEmail, attended: true })).ok);

    const [status] = (await meetingStatusesFor([{ email: salesEmail, stage: "bootcamp", track: "sales" }])).get(salesEmail)!;
    assert.equal(status!.mark, "leaving");
    assert.deepEqual(
      status!.instances?.map((x) => x.mark),
      ["leaving", "leaving"],
    );
    assert.equal(status!.leaving?.occurrences.length, 2);
  });

  test("the Cohort tab keeps the mark of the invite someone keeps when the next sync takes off only their extra one", async () => {
    await connect();
    const id = await pick("bootcamp", "sales", NAME, true);
    event("e1", 1);
    event("e2", 2);
    await sync_ok();
    assert.ok((await updateMeetingSelection(id, { allOccurrences: false })).ok);

    const [status] = (await meetingStatusesFor([{ email: salesEmail, stage: "bootcamp", track: "sales" }])).get(salesEmail)!;
    assert.equal(status!.mark, "pending");
    assert.deepEqual([status!.leaving?.why, status!.leaving?.occurrences.length], ["extra", 1]);
  });

  test("a facilitator is added to each occurrence, and taken off once removed, whatever their role", async () => {
    await connect();
    await pick();
    event("e1", 1);
    const picked = `${TEST_PREFIX}Picked@${TEST_EMAIL_DOMAIN}`;
    await setMeetingFacilitators(admin.id, [{ email: picked, fullName: "Picked" }]);
    await sync_ok();
    const guests = fake.guests("e1");
    assert.ok(guests.includes(picked.toLowerCase()), "someone with no role is added");
    assert.ok(!guests.includes(admin.email), "and the role alone adds nobody");

    await setMeetingFacilitators(admin.id, []);
    await sync_ok();
    assert.ok(!fake.guests("e1").includes(picked.toLowerCase()));
    assert.ok(fake.guests("e1").includes(salesEmail), "the cohort stays");
  });

  test("an occurrence in someone else's Zoom meeting is moved to the connected user's own, with the facilitators as its hosts", async () => {
    await connect();
    const id = await pick();
    event("e1", 1, NAME, {
      location: `https://harness-io.zoom.us/j/${ZOOM_ID}?pwd=x`,
      description: `<p>Agenda</p><p><br>──────────<br>Join: https://harness-io.zoom.us/j/${ZOOM_ID}?pwd=x<br>Meeting ID: 912 3456 7890<br>──────────</p>`,
      conferenceData: { entryPoints: [{ uri: `https://harness-io.zoom.us/j/${ZOOM_ID}?pwd=x` }] },
    });

    await sync_ok(true);
    assert.equal(fake.calls.filter((c) => c.method === "POST" && c.url.host === "api.zoom.us").length, 0, "a dry run makes no meeting");
    assert.equal(fake.events.get("e1")!.location, `https://harness-io.zoom.us/j/${ZOOM_ID}?pwd=x`, "and changes no event");

    await sync_ok();
    const made = [...fake.zoomMeetings.values()];
    assert.equal(made.length, 1);
    assert.equal(made[0]!.settings.alternative_hosts, admin.email, "every facilitator can start it");
    const moved = fake.events.get("e1")!;
    assert.equal(moved.location, made[0]!.join_url);
    assert.match(moved.description!, /^<p>Agenda<\/p><p>Join Zoom: /);
    assert.doesNotMatch(moved.description!, new RegExp(ZOOM_ID));
    assert.equal(moved.conferenceData, null, "its Zoom add-on's button no longer points at the old meeting");
    const move = fake.calls.filter((c) => c.method === "PATCH" && c.url.host === "www.googleapis.com").at(-1)!;
    assert.equal(move.url.searchParams.get("sendUpdates"), "none");
    assert.equal(move.url.searchParams.get("conferenceDataVersion"), "1");
    const [occ] = await db
      .select({ zoom: meetingOccurrences.zoomMeetingId })
      .from(meetingOccurrences)
      .where(eq(meetingOccurrences.meetingId, id));
    assert.equal(occ!.zoom, String(made[0]!.id));
    assert.ok(fake.guests("e1").includes(salesEmail), "the guests are untouched");

    fake.calls = [];
    await sync_ok();
    assert.equal(fake.zoomMeetings.size, 1, "a meeting the connected user hosts is kept");
    assert.deepEqual(fake.writes(), []);
  });

  test("every upcoming occurrence is moved to the connected user's Zoom, even one nobody is invited to yet", async () => {
    await connect();
    const id = await pick();
    const link = `https://harness-io.zoom.us/j/${ZOOM_ID}?pwd=x`;
    event("e1", 1, NAME, { location: link });
    event("e2", 8, NAME, { location: link });
    await sync_ok();

    const rows = await db
      .select({ eventId: meetingOccurrences.eventId, zoom: meetingOccurrences.zoomMeetingId })
      .from(meetingOccurrences)
      .where(eq(meetingOccurrences.meetingId, id));
    const members = (eventId: string) => fake.guests(eventId).includes(salesEmail);
    assert.ok(members("e1") && !members("e2"), "only the next occurrence has a cohort member");
    assert.equal(fake.zoomMeetings.size, 2, "each occurrence got its own meeting");
    for (const eventId of ["e1", "e2"]) {
      assert.ok(
        [...fake.zoomMeetings.values()].some((m) => m.join_url === fake.events.get(eventId)!.location),
        `${eventId} moved`,
      );
      assert.notEqual(rows.find((r) => r.eventId === eventId)!.zoom, ZOOM_ID);
    }
  });

  test("a facilitator added later becomes an alternative host of the meeting the sync made", async () => {
    await connect();
    await pick();
    event("e1", 1);
    await sync_ok();
    const added = `${TEST_PREFIX}Added@${TEST_EMAIL_DOMAIN}`.toLowerCase();
    await setMeetingFacilitators(admin.id, [
      { email: admin.email, fullName: "Admin" },
      { email: added, fullName: "Added" },
    ]);
    await sync_ok();
    assert.equal(fake.zoomMeetings.size, 1);
    assert.deepEqual([...fake.zoomMeetings.values()][0]!.settings.alternative_hosts.split(";").sort(), [admin.email, added].sort());
  });

  test("an event with no Zoom link is left as it is", async () => {
    await connect();
    await pick();
    event("e1", 1, NAME, { location: "Boston office" });
    await sync_ok();
    assert.equal(fake.zoomMeetings.size, 0);
    assert.equal(fake.events.get("e1")!.location, "Boston office");
  });

  test("a refusal about the token's scopes is no reason to make another meeting", async (t) => {
    await connect();
    await pick();
    event("e1", 1);
    const before = fake.zoomMeetings.size;
    const outer = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.host === "api.zoom.us" && url.pathname.startsWith("/v2/meetings/")) {
        return json({ code: 4711, message: "Invalid access token, does not contain scopes:[meeting:read:meeting]" }, 400);
      }
      return outer(input, init);
    }) as typeof fetch;
    t.after(() => {
      globalThis.fetch = outer;
    });
    await sync_ok();
    assert.equal(fake.zoomMeetings.size, before);
  });

  for (const [email, sendUpdates] of [
    [false, "none"],
    [true, "all"],
  ] as const) {
    test(`an invite change is ${email ? "emailed by Google once Email Invites is chosen" : "silent by default"}`, async (t) => {
      await connect();
      await pick("bootcamp", "both");
      event("e1", 1);
      t.after(() => setMeetingEmailInvites(admin.id, false));
      await setMeetingEmailInvites(admin.id, email);
      await sync_ok();
      const sent = fake.calls
        .filter((c) => c.method === "PATCH" && c.url.pathname.endsWith("/events/e1") && c.body && "attendees" in c.body)
        .map((c) => c.url.searchParams.get("sendUpdates"));
      assert.ok(sent.length > 0);
      assert.deepEqual([...new Set(sent)], [sendUpdates]);
    });
  }

  test("another host's meeting, which Zoom refuses with its User:Read answer, is replaced, and the new link is never emailed", async (t) => {
    await connect();
    await pick("bootcamp", "both");
    event("e1", 1);
    // As Zoom's consent screen leaves it: every scope the sync asks for.
    await saveZoomConnection(admin.id, {
      email: ZOOM_USER,
      tokens: {
        accessToken: "zoom-access",
        refreshToken: "zoom-refresh",
        expiresAt: new Date(Date.now() + 3_600_000),
        scope: ZOOM_SCOPES.join(" "),
      },
    });
    t.after(() => setMeetingEmailInvites(admin.id, false));
    await setMeetingEmailInvites(admin.id, true);
    const outer = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.host === "api.zoom.us" && (init?.method ?? "GET") === "GET" && url.pathname === `/v2/meetings/${ZOOM_ID}`) {
        return json({ code: 4711, message: "Invalid access token, does not contain permissions:[User:Read]." }, 400);
      }
      return outer(input, init);
    }) as typeof fetch;
    t.after(() => {
      globalThis.fetch = outer;
    });
    await sync_ok();
    assert.equal(fake.calls.filter((c) => c.method === "POST" && c.url.host === "api.zoom.us").length, 1, "a meeting of its own is made");
    assert.match(fake.events.get("e1")!.location ?? "", /\/j\/\d+\?pwd=made/, "and the invite's link is changed to it");
    const rewrites = fake.calls.filter(
      (c) => c.method === "PATCH" && c.url.pathname.endsWith("/events/e1") && c.body && !("attendees" in c.body),
    );
    assert.ok(rewrites.length > 0);
    assert.deepEqual(
      [...new Set(rewrites.map((c) => c.url.searchParams.get("sendUpdates")))],
      ["none"],
      "silent even with Email Invites on",
    );
    const invites = fake.calls.filter(
      (c) => c.method === "PATCH" && c.url.pathname.endsWith("/events/e1") && c.body && "attendees" in c.body,
    );
    assert.deepEqual(
      [...new Set(invites.map((c) => c.url.searchParams.get("sendUpdates")))],
      ["all"],
      "while invite changes still follow it",
    );
  });

  test("the facilitators are lowercased, listed once and in order", async () => {
    await setMeetingFacilitators(admin.id, [
      { email: "Zed@Harness.io", fullName: "Zed" },
      { email: "amy@harness.io", fullName: "Amy" },
      { email: "zed@harness.io", fullName: "Zed Again" },
    ]);
    assert.deepEqual(await getMeetingFacilitators(), [
      { email: "amy@harness.io", fullName: "Amy" },
      { email: "zed@harness.io", fullName: "Zed Again" },
    ]);
  });

  test("the test group stands in for the cohort, with no facilitators, and turning it off takes its invites back", async () => {
    await connect();
    const id = await pick("bootcamp", "both");
    event("e1", 1);
    const tester = `${TEST_PREFIX}tester@${TEST_EMAIL_DOMAIN}`;
    await saveTestGroup(admin.id, { on: true, suffix: "test", members: [{ email: tester, fullName: "Tester", stage: "both" }] });

    const result = await sync_ok();
    assert.equal(result.testGroup, true);
    const guests = fake.guests("e1");
    assert.ok(guests.includes(tester));
    assert.ok(!guests.includes(salesEmail) && !guests.includes(admin.email));
    assert.deepEqual(
      (await invitesOf(id)).map((i) => [i.email, i.test]),
      [[tester, true]],
    );

    const cancelled = await cancelTestMeetingInvites();
    assert.deepEqual(cancelled.failures, []);
    assert.ok(!fake.guests("e1").includes(tester));
    assert.deepEqual(await invitesOf(id), []);
  });

  test("reading the test group's attendance leaves the cohort's unread, to be read when the group is off", async () => {
    await connect();
    const id = await pick("bootcamp", "both");
    const tester = `${TEST_PREFIX}tester@${TEST_EMAIL_DOMAIN}`;
    const occurrenceId = await pastOccurrence(id, salesEmail);
    await db.insert(meetingInvites).values({ occurrenceId, email: tester, role: "member", test: true });
    fake.participants.set("/abc//def==", [{ name: "Tester", user_email: tester }]);
    await saveTestGroup(admin.id, { on: true, suffix: "test", members: [{ email: tester, fullName: "Tester", stage: "both" }] });

    await sync_ok();
    const attendance = async () => new Map((await invitesOf(id)).filter((i) => i.eventId === "past2").map((i) => [i.email, i.attendance]));
    const readAt = async () =>
      (
        await db.select({ at: meetingOccurrences.attendanceReadAt }).from(meetingOccurrences).where(eq(meetingOccurrences.id, occurrenceId))
      )[0]!.at;
    assert.equal((await attendance()).get(tester), "attended");
    assert.equal((await attendance()).get(salesEmail), null, "the cohort's invite is not the test group's to read");
    assert.equal(await readAt(), null, "so the occurrence is not marked read");

    await saveTestGroup(admin.id, { on: false });
    await sync_ok();
    assert.equal((await attendance()).get(salesEmail), "missed", "read from Zoom once the group is off");
    assert.notEqual(await readAt(), null);
  });

  test("attendance is credited from 15 minutes on, and a member Zoom does not list is missed only after six hours", async () => {
    await connect();
    const id = await pick("bootcamp", "both");
    const occurrenceId = await pastOccurrence(id, salesEmail);
    await db.insert(meetingInvites).values({ occurrenceId, email: engineerEmail, role: "member" });
    fake.participants.set("/abc//def==", [{ name: "Sales", user_email: salesEmail }]);
    const endAt = async (minutesAgo: number) => {
      const endsAt = new Date(Date.now() - minutesAgo * 60_000);
      await db
        .update(meetingOccurrences)
        .set({ startsAt: new Date(endsAt.getTime() - 60 * 60_000), endsAt })
        .where(eq(meetingOccurrences.id, occurrenceId));
      fake.instances.set(ZOOM_ID, [{ uuid: "/abc//def==", start_time: new Date(endsAt.getTime() - 60 * 60_000).toISOString() }]);
    };
    const state = async () => ({
      marks: new Map((await invitesOf(id)).filter((i) => i.eventId === "past2").map((i) => [i.email, i.attendance])),
      readAt: (
        await db.select({ at: meetingOccurrences.attendanceReadAt }).from(meetingOccurrences).where(eq(meetingOccurrences.id, occurrenceId))
      )[0]!.at,
    });

    await endAt(10);
    await sync_ok();
    assert.equal((await state()).marks.get(salesEmail), null, "too early to ask");

    await endAt(20);
    await sync_ok();
    let now = await state();
    assert.equal(now.marks.get(salesEmail), "attended", "credited as soon as Zoom lists them");
    assert.equal(now.marks.get(engineerEmail), null, "not listed yet, so not counted as missing");
    assert.equal(now.readAt, null);

    await endAt(7 * 60);
    await sync_ok();
    now = await state();
    assert.equal(now.marks.get(salesEmail), "attended");
    assert.equal(now.marks.get(engineerEmail), "missed", "still not listed after six hours");
    assert.notEqual(now.readAt, null);
  });

  test("deleting a meeting first takes back only the invites the sync sent", async () => {
    await connect();
    const id = await pick();
    event("e1", 1);
    await sync_ok();
    const byHand = `by.hand@${TEST_EMAIL_DOMAIN}`;
    fake.events.get("e1")!.attendees!.push({ email: byHand });

    const taken = await takeMeetingGuestsOff(id);
    assert.ok(taken.ok);
    assert.equal(taken.events, 1);
    assert.deepEqual(fake.guests("e1"), [byHand]);
  });

  test("a live run cancels the old create-a-meeting flow's upcoming invites, once", async () => {
    await connect();
    await db.update(googleConnections).set({ calendarId: "old-calendar" }).where(eq(googleConnections.key, GOOGLE_CONNECTION_KEY));
    await db.insert(googleMeetings).values({
      title: `${TEST_PREFIX}Old`,
      startsAt: new Date(Date.now() + DAY),
      durationMinutes: 30,
      googleEventId: "old1",
      zoomMeetingId: "555",
      createdBy: admin.id,
    });
    const result = await sync_ok();
    assert.ok(
      fake.calls.some(
        (c) => c.method === "DELETE" && c.url.pathname.endsWith("/events/old1") && c.url.searchParams.get("sendUpdates") === "none",
      ),
    );
    assert.ok(fake.calls.some((c) => c.method === "DELETE" && c.url.pathname === "/v2/meetings/555"));
    const changes = await listMeetingSyncChanges(result.runId, { ...MEETING_SYNC_CHANGE_LIST, q: `${TEST_PREFIX}Old`, page: 1 });
    assert.deepEqual(
      changes.rows.map((c) => c.action),
      ["cancelled"],
    );
    assert.deepEqual(
      await db
        .select()
        .from(googleMeetings)
        .where(and(like(googleMeetings.title, `${TEST_PREFIX}%`))),
      [],
    );
  });
});
