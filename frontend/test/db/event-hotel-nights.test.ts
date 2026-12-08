/**
 * An event's hotel, against a real database.
 *
 * Harness books a hotel for some tracks. Someone stays from the day before the
 * first of those tracks they attend to the day after the last, unless they say
 * they are local. Every night of the hotel is listed, even before anyone is on
 * the roster. Someone not yet answered needs a room every night they may stay;
 * someone coming needs one on the nights of the tracks they attend; someone
 * not coming, or local, needs none.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { employees } from "@/db/schema";
import { createEvent, eventInputSchema, eventTracksOf, updateEvent } from "@/lib/events/events";
import { addEmployee, addGuest, hotelNights, listRoster, updateRosterEntry } from "@/lib/events/roster";
import { rosterCsv } from "@/lib/events/roster-csv";
import { EVENT_ROSTER_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { myRsvp, saveAttendance, saveRsvp } from "@/lib/events/rsvp";
import { PERSONAS } from "../support/access";
import { testScope, type TestUser } from "../support/seed";

const scope = testScope("hotel");

let admin: TestUser;

before(async () => {
  await scope.setUp();
  admin = await scope.createUser("admin", PERSONAS.eventsAdmin);
});
after(() => scope.tearDown());

/** Day 1 is Dec 15; both tracks have a hotel, which runs from the night before to the night of the last day. */
async function eventWithHotel(name: string) {
  const input = eventInputSchema.parse({
    name,
    tracks: [
      { name: "Main", startDate: "2026-12-15", endDate: "2026-12-17", hotel: true },
      { name: "Partners", startDate: "2026-12-16", endDate: "2026-12-16", hotel: true },
    ],
  });
  const created = await createEvent(admin.id, input);
  assert.ok(created.ok, JSON.stringify(created));
  const tracks = await eventTracksOf(created.id);
  const id = (track: string) => tracks.find((t) => t.name === track)!.id;
  return { eventId: created.id, main: id("Main"), partners: id("Partners") };
}

const guest = (n: number) => ({ firstName: "Guest", lastName: String(n), role: "Partner" });

describe("hotel nights", () => {
  test("every night from the day before the first hotel track to the night of the last day is listed, with no rooms before anyone is on the roster", async () => {
    const { eventId } = await eventWithHotel("hotel Empty");
    assert.deepEqual(await hotelNights(eventId), [
      { night: 0, rooms: 0, confirmed: 0 },
      { night: 1, rooms: 0, confirmed: 0 },
      { night: 2, rooms: 0, confirmed: 0 },
      { night: 3, rooms: 0, confirmed: 0 },
    ]);
  });

  test("everyone on the roster needs a room each night they may stay until they answer: a day before their first track to a day after their last", async () => {
    const { eventId, main, partners } = await eventWithHotel("hotel Everyone");
    assert.ok((await addGuest(eventId, admin.id, guest(1), [main, partners])).ok);
    assert.ok((await addGuest(eventId, admin.id, guest(2), [partners])).ok);
    assert.ok((await addGuest(eventId, admin.id, guest(3), [])).ok);
    assert.deepEqual(
      (await hotelNights(eventId)).map((n) => n.rooms),
      // Guest 1 may stay every night, guest 2 (Dec 16 only) the nights of Dec 15 and 16, guest 3 (no track) needs none.
      [1, 2, 2, 1],
    );
  });

  test("an event with no hotel track has no nights, and a track without one needs no rooms", async () => {
    const { eventId, main } = await eventWithHotel("hotel Dropped");
    const tracks = (await eventTracksOf(eventId)).map((t) => ({
      id: t.id,
      name: t.name,
      startDate: t.startDate,
      endDate: t.endDate,
      hotel: t.id === main,
      spaces: { required: [], optional: [], ignored: [] },
    }));
    assert.ok((await updateEvent(eventId, admin.id, { tracks }, true)).ok);
    assert.ok((await addGuest(eventId, admin.id, guest(1), [tracks.find((t) => t.id !== main)!.id])).ok);
    assert.deepEqual(
      (await hotelNights(eventId)).map((n) => n.rooms),
      [0, 0, 0, 0],
    );
    const none = tracks.map((t) => ({ ...t, hotel: false }));
    assert.ok((await updateEvent(eventId, admin.id, { tracks: none }, true)).ok);
    assert.deepEqual(await hotelNights(eventId), []);
  });
});

describe("hotel dates on the RSVP", () => {
  let eventId: string;
  let main: string;
  let partners: string;
  let ana: string;
  let ben: string;
  let cal: string;

  before(async () => {
    const made = await eventWithHotel("hotel Picks");
    eventId = made.eventId;
    main = made.main;
    partners = made.partners;
    ana = await scope.createEmployee("ana");
    ben = await scope.createEmployee("ben");
    cal = await scope.createEmployee("cal");
    assert.ok((await addEmployee(eventId, admin.id, ana, [made.partners])).ok);
    assert.ok((await addEmployee(eventId, admin.id, ben, [made.main, made.partners])).ok);
    assert.ok((await addEmployee(eventId, admin.id, cal, [made.main])).ok);
  });

  test("shows each person the tracks they are on, with their dates and whether Harness books a hotel for them, and none attended yet", async () => {
    const mine = (await myRsvp(eventId, ben))!;
    assert.deepEqual(
      mine.tracks.map((t) => [t.name, t.startDate, t.endDate, t.hotel]),
      [
        ["Main", "2026-12-15", "2026-12-17", true],
        ["Partners", "2026-12-16", "2026-12-16", true],
      ],
    );
    assert.deepEqual(
      (await myRsvp(eventId, ana))!.tracks.map((t) => [t.name, t.startDate, t.endDate]),
      [["Partners", "2026-12-16", "2026-12-16"]],
    );
    assert.equal(mine.hotel, true);
    assert.deepEqual([mine.trackIds, mine.local, mine.attending], [[], false, null]);
  });

  test("refuses a track the person is not on", async () => {
    assert.deepEqual(await saveRsvp(eventId, ana, { tracks: [main], answers: {} }), { ok: false, error: { problem: "unknown_track" } });
  });

  test("their days are the day before their first hotel track to the day after the last, for the tracks they attend", async () => {
    // Ben attends Partners only (Dec 16): the nights of Dec 15 and 16. Main is required of him, so he says why not.
    assert.deepEqual(await saveRsvp(eventId, ben, { tracks: [partners], answers: {} }), {
      ok: false,
      error: { problem: "reason_required" },
    });
    assert.deepEqual(await saveRsvp(eventId, ben, { tracks: [partners], answers: {}, declineReason: "Customer visit" }), { ok: true });
    let mine = (await myRsvp(eventId, ben))!;
    assert.deepEqual([mine.trackIds, mine.hotelArrival, mine.hotelDeparture], [[partners], "2026-12-15", "2026-12-17"]);
    // Both tracks: Dec 15 to 17, so the nights of Dec 14 to 17.
    assert.deepEqual(await saveRsvp(eventId, ben, { tracks: [main, partners], answers: {} }), { ok: true });
    mine = (await myRsvp(eventId, ben))!;
    assert.deepEqual([mine.hotelArrival, mine.hotelDeparture], ["2026-12-14", "2026-12-18"]);
  });

  test("someone local, or attending no track, needs no room", async () => {
    assert.deepEqual(await saveRsvp(eventId, ben, { tracks: [main, partners], local: true, answers: {} }), { ok: true });
    const local = (await myRsvp(eventId, ben))!;
    assert.deepEqual([local.local, local.hotelArrival, local.hotelDeparture], [true, null, null]);
    // Added by hand, Ben is required, so attending nothing says why.
    assert.deepEqual(await saveRsvp(eventId, ben, { tracks: [], answers: {} }), { ok: false, error: { problem: "reason_required" } });
    assert.deepEqual(await saveRsvp(eventId, ben, { tracks: [], answers: {}, declineReason: "On leave" }), { ok: true });
    assert.deepEqual([(await myRsvp(eventId, ben))!.attending, (await myRsvp(eventId, ben))!.trackIds], [false, []]);
  });

  test("counts the nights of the tracks each attends, keeps them through another save, and drops them for none", async () => {
    assert.deepEqual(await saveRsvp(eventId, ana, { tracks: [partners], answers: {} }), { ok: true });
    // Ana: the nights of Dec 15 and 16. Ben, attending nothing: none. Cal, not answered: every night his track allows.
    assert.deepEqual(await hotelNights(eventId), [
      { night: 0, rooms: 1, confirmed: 0 },
      { night: 1, rooms: 2, confirmed: 1 },
      { night: 2, rooms: 2, confirmed: 1 },
      { night: 3, rooms: 1, confirmed: 0 },
    ]);

    assert.deepEqual(await saveAttendance(eventId, ana, { tracks: [partners] }), { ok: true });
    const mine = (await myRsvp(eventId, ana))!;
    assert.deepEqual([mine.hotelArrival, mine.hotelDeparture], ["2026-12-15", "2026-12-17"]);

    assert.deepEqual(await saveAttendance(eventId, ana, false, "On leave"), { ok: true });
    const declined = (await myRsvp(eventId, ana))!;
    assert.deepEqual([declined.hotelArrival, declined.hotelDeparture, declined.trackIds], [null, null, []]);
  });

  test("a track without a hotel adds no days", async () => {
    const input = eventInputSchema.parse({
      name: "hotel Mixed",
      tracks: [
        { name: "Remote", startDate: "2026-12-15", endDate: "2026-12-15" },
        { name: "Onsite", startDate: "2026-12-16", endDate: "2026-12-17", hotel: true },
      ],
    });
    const created = await createEvent(admin.id, input);
    assert.ok(created.ok, JSON.stringify(created));
    const [remote, onsite] = await eventTracksOf(created.id);
    const dee = await scope.createEmployee("dee");
    assert.ok((await addEmployee(created.id, admin.id, dee, [remote!.id, onsite!.id])).ok);
    assert.deepEqual(await saveRsvp(created.id, dee, { tracks: [remote!.id], answers: {}, declineReason: "Remote only" }), { ok: true });
    assert.equal((await myRsvp(created.id, dee))!.hotelArrival, null);
    assert.deepEqual(await saveRsvp(created.id, dee, { tracks: [remote!.id, onsite!.id], answers: {} }), { ok: true });
    const mine = (await myRsvp(created.id, dee))!;
    assert.deepEqual([mine.hotelArrival, mine.hotelDeparture], ["2026-12-15", "2026-12-18"]);
  });
});

describe("hotel dates for someone international", () => {
  test("open two days before the first track for someone more time zones from the event than it allows, one for anyone else", async () => {
    const input = eventInputSchema.parse({
      name: "hotel International",
      location: "America/Chicago",
      earlyArrival: true,
      earlyArrivalZones: 3,
      tracks: [{ name: "Main", startDate: "2026-12-15", endDate: "2026-12-16", hotel: true }],
    });
    const created = await createEvent(admin.id, input);
    assert.ok(created.ok, JSON.stringify(created));
    const main = (await eventTracksOf(created.id))[0]!.id;
    const near = await scope.createEmployee("near");
    const far = await scope.createEmployee("far");
    const unknown = await scope.createEmployee("unknown");
    await db.update(employees).set({ timezone: "America/Chicago" }).where(eq(employees.email, near));
    await db.update(employees).set({ timezone: "Europe/London" }).where(eq(employees.email, far));
    for (const email of [near, far, unknown]) assert.ok((await addEmployee(created.id, admin.id, email, [main])).ok);

    const page = await listRoster(created.id, parseListQuery({}, EVENT_ROSTER_LIST));
    const windows = new Map(page.rows.map((r) => [r.email, r.hotelWindow]));
    assert.deepEqual(windows.get(near), { from: "2026-12-14", to: "2026-12-17" });
    assert.deepEqual(windows.get(far), { from: "2026-12-13", to: "2026-12-17" });
    assert.deepEqual(windows.get(unknown), { from: "2026-12-14", to: "2026-12-17" });

    assert.deepEqual(await saveRsvp(created.id, far, { tracks: [main], answers: {} }), { ok: true });
    const mine = (await myRsvp(created.id, far))!;
    assert.deepEqual([mine.hotelArrival, mine.hotelDeparture], ["2026-12-13", "2026-12-17"]);

    // Nights of Dec 13 to 16. The international one holds every night; the other two, not yet answered,
    // need every night they may stay: the 14th to the 16th.
    assert.deepEqual(
      (await hotelNights(created.id)).map((n) => n.rooms),
      [1, 3, 3, 3],
    );
  });
});

describe("hotel dates on the roster", () => {
  test("shows each person's window and their days, and an organizer may set the days by hand", async () => {
    const { eventId, main, partners } = await eventWithHotel("hotel Roster");
    const ana = await scope.createEmployee("rosana");
    const ben = await scope.createEmployee("rosben");
    assert.ok((await addEmployee(eventId, admin.id, ana, [partners])).ok);
    assert.ok((await addEmployee(eventId, admin.id, ben, [main])).ok);
    assert.deepEqual(await saveRsvp(eventId, ana, { attending: true, answers: {} }), { ok: true });

    const listed = async () => {
      const page = await listRoster(eventId, parseListQuery({}, EVENT_ROSTER_LIST));
      return new Map(page.rows.map((r) => [r.email, r]));
    };
    let rows = await listed();
    const anaRow = rows.get(ana)!;
    // Ana's one day is Dec 16: the day before to the day after.
    assert.deepEqual(anaRow.hotelWindow, { from: "2026-12-15", to: "2026-12-17" });
    assert.deepEqual([anaRow.hotelArrival, anaRow.hotelDeparture, anaRow.hotelSet], ["2026-12-15", "2026-12-17", false]);
    const benRow = rows.get(ben)!;
    assert.deepEqual([benRow.hotelArrival, benRow.hotelDeparture, benRow.hotelSet], [null, null, false]);

    // Any days are allowed by hand, earlier than her window or later.
    assert.deepEqual(await updateRosterEntry(eventId, anaRow.id, { hotelArrival: "2026-12-14", hotelDeparture: "2026-12-16" }), {
      ok: true,
    });
    rows = await listed();
    assert.deepEqual(
      [rows.get(ana)!.hotelArrival, rows.get(ana)!.hotelDeparture, rows.get(ana)!.hotelSet],
      ["2026-12-14", "2026-12-16", true],
    );
    assert.deepEqual((await myRsvp(eventId, ana))!.hotelSet, { arrival: "2026-12-14", departure: "2026-12-16" });
    // Ana's nights by hand are Dec 14 and 15, one confirmed each; Ben, unanswered, may stay every night his track allows.
    assert.deepEqual(
      (await hotelNights(eventId)).map((n) => [n.rooms, n.confirmed]),
      [
        [2, 1],
        [2, 1],
        [1, 0],
        [1, 0],
      ],
    );

    const refused = { ok: false, error: "hotel_dates" };
    assert.deepEqual(await updateRosterEntry(eventId, anaRow.id, { hotelArrival: "2026-12-15", hotelDeparture: "2026-12-15" }), refused);
    assert.deepEqual(await updateRosterEntry(eventId, anaRow.id, { hotelArrival: "2026-12-15", hotelDeparture: null }), refused);
    assert.deepEqual(await updateRosterEntry(eventId, anaRow.id, { hotelArrival: "2026-12-15", hotelDeparture: "2027-06-01" }), refused);

    assert.deepEqual(await updateRosterEntry(eventId, anaRow.id, { hotelArrival: null, hotelDeparture: null }), { ok: true });
    const back = (await listed()).get(ana)!;
    assert.deepEqual([back.hotelArrival, back.hotelDeparture, back.hotelSet], ["2026-12-15", "2026-12-17", false]);
  });
});

describe("the roster as a CSV", () => {
  test("holds everyone the filter matches, with their hotel days, and makes formulas into text", async () => {
    const { eventId, main } = await eventWithHotel("hotel Csv");
    const ana = await scope.createEmployee("csvana");
    assert.ok((await addEmployee(eventId, admin.id, ana, [main])).ok);
    assert.ok((await addGuest(eventId, admin.id, { firstName: "=Evil", lastName: "Guest", role: "Partner, VIP" }, [main])).ok);
    assert.deepEqual(await saveRsvp(eventId, ana, { attending: true, answers: {} }), {
      ok: true,
    });
    const made = (await rosterCsv(eventId, new URLSearchParams(), "in", null))!;
    const lines = made.csv.trimEnd().split("\r\n");
    assert.equal(lines.length, 3);
    assert.match(lines[0]!, /^First name,Last name,Email,Guest,Role,/);
    const anaLine = lines.find((l) => l.includes(ana))!;
    assert.ok(anaLine.includes("Coming") && anaLine.includes("2026-12-14,2026-12-18,No"), anaLine);
    const guestLine = lines.find((l) => l.includes("Evil"))!;
    assert.ok(guestLine.startsWith("'=Evil,Guest,"), guestLine);
    assert.ok(guestLine.includes('"Partner, VIP"'), guestLine);
    assert.equal((await rosterCsv(eventId, new URLSearchParams(), "excluded", null))!.csv.trimEnd().split("\r\n").length, 1);
  });
});

describe("the roster changed today", () => {
  test("lists only those whose entry changed since midnight today", async () => {
    const { eventId, main } = await eventWithHotel("hotel Today");
    const ana = await scope.createEmployee("todayana");
    const ben = await scope.createEmployee("todayben");
    assert.ok((await addEmployee(eventId, admin.id, ana, [main])).ok);
    assert.ok((await addEmployee(eventId, admin.id, ben, [main])).ok);
    const query = parseListQuery({}, EVENT_ROSTER_LIST);
    assert.equal((await listRoster(eventId, query, "in", null, true)).rows.length, 2);
    // Ben's entry last changed a week ago.
    await db.execute(sql`update event_roster set updated_at = now() - interval '7 days' where event_id = ${eventId} and email = ${ben}`);
    assert.deepEqual(
      (await listRoster(eventId, query, "in", null, true)).rows.map((r) => r.email),
      [ana],
    );
    assert.equal((await listRoster(eventId, query, "in", null, false)).rows.length, 2);
    assert.equal((await rosterCsv(eventId, new URLSearchParams(), "in", null, true))!.csv.trimEnd().split("\r\n").length, 2);
  });
});

describe("hotel dates for someone international", () => {
  test("open two days before the first track for someone more time zones from the event than it allows, one for anyone else", async () => {
    const input = eventInputSchema.parse({
      name: "hotel International",
      location: "America/Chicago",
      earlyArrival: true,
      earlyArrivalZones: 3,
      hotelFrom: "2026-12-12",
      hotelTo: "2026-12-17",
      tracks: [{ name: "Main", startDate: "2026-12-15", endDate: "2026-12-16" }],
    });
    const created = await createEvent(admin.id, input);
    assert.ok(created.ok, JSON.stringify(created));
    const main = (await eventTracksOf(created.id))[0]!.id;
    const near = await scope.createEmployee("near");
    const far = await scope.createEmployee("far");
    const unknown = await scope.createEmployee("unknown");
    await db.update(employees).set({ timezone: "America/Chicago" }).where(eq(employees.email, near));
    await db.update(employees).set({ timezone: "Europe/London" }).where(eq(employees.email, far));
    for (const email of [near, far, unknown]) assert.ok((await addEmployee(created.id, admin.id, email, [main])).ok);

    assert.deepEqual((await myRsvp(created.id, near))!.hotel, { from: "2026-12-14", to: "2026-12-17" });
    assert.deepEqual((await myRsvp(created.id, far))!.hotel, { from: "2026-12-13", to: "2026-12-17" });
    assert.deepEqual((await myRsvp(created.id, unknown))!.hotel, { from: "2026-12-14", to: "2026-12-17" });

    const tooEarly = (email: string) =>
      saveRsvp(created.id, email, { attending: true, answers: {}, hotelArrival: "2026-12-13", hotelDeparture: "2026-12-15" });
    assert.deepEqual(await tooEarly(near), { ok: false, error: { problem: "hotel_dates" } });
    assert.deepEqual(await tooEarly(far), { ok: true });

    // Nights of Dec 12 to 16. The international one picked the nights of the 13th and 14th; the other two, not
    // yet answered, need every night they may stay: the 14th to the 16th.
    assert.deepEqual(
      (await hotelNights(created.id)).map((n) => n.rooms),
      [0, 1, 3, 2, 2],
    );
  });
});

describe("hotel dates on the roster", () => {
  test("shows each person's window and what they picked, and an organizer may set the days by hand", async () => {
    const { eventId, main, partners } = await eventWithHotel("hotel Roster");
    const ana = await scope.createEmployee("rosana");
    const ben = await scope.createEmployee("rosben");
    assert.ok((await addEmployee(eventId, admin.id, ana, [partners])).ok);
    assert.ok((await addEmployee(eventId, admin.id, ben, [main])).ok);
    assert.deepEqual(
      await saveRsvp(eventId, ana, { attending: true, answers: {}, hotelArrival: "2026-12-15", hotelDeparture: "2026-12-16" }),
      {
        ok: true,
      },
    );

    const listed = async () => {
      const page = await listRoster(eventId, parseListQuery({}, EVENT_ROSTER_LIST));
      return new Map(page.rows.map((r) => [r.email, r]));
    };
    let rows = await listed();
    const anaRow = rows.get(ana)!;
    // Ana's one day is Dec 16: the day before to the day after, within the hotel.
    assert.deepEqual(anaRow.hotelWindow, { from: "2026-12-15", to: "2026-12-17" });
    assert.deepEqual([anaRow.hotelArrival, anaRow.hotelDeparture, anaRow.hotelSet], ["2026-12-15", "2026-12-16", false]);
    const benRow = rows.get(ben)!;
    assert.deepEqual([benRow.hotelArrival, benRow.hotelDeparture, benRow.hotelSet], [null, null, false]);

    // Outside her window but inside the hotel is allowed by hand.
    assert.deepEqual(await updateRosterEntry(eventId, anaRow.id, { hotelArrival: "2026-12-14", hotelDeparture: "2026-12-16" }), {
      ok: true,
    });
    rows = await listed();
    assert.deepEqual(
      [rows.get(ana)!.hotelArrival, rows.get(ana)!.hotelDeparture, rows.get(ana)!.hotelSet],
      ["2026-12-14", "2026-12-16", true],
    );
    assert.deepEqual((await myRsvp(eventId, ana))!.hotelSet, { arrival: "2026-12-14", departure: "2026-12-16" });
    // Ana's nights by hand are Dec 14 and 15, one confirmed each; Ben, unanswered, may stay every night his track allows.
    assert.deepEqual(
      (await hotelNights(eventId)).map((n) => [n.rooms, n.confirmed]),
      [
        [2, 1],
        [2, 1],
        [1, 0],
      ],
    );

    const refused = { ok: false, error: "hotel_dates" };
    assert.deepEqual(await updateRosterEntry(eventId, anaRow.id, { hotelArrival: "2026-12-13", hotelDeparture: "2026-12-15" }), refused);
    assert.deepEqual(await updateRosterEntry(eventId, anaRow.id, { hotelArrival: "2026-12-15", hotelDeparture: "2026-12-15" }), refused);
    assert.deepEqual(await updateRosterEntry(eventId, anaRow.id, { hotelArrival: "2026-12-15", hotelDeparture: null }), refused);

    assert.deepEqual(await updateRosterEntry(eventId, anaRow.id, { hotelArrival: null, hotelDeparture: null }), { ok: true });
    const back = (await listed()).get(ana)!;
    assert.deepEqual([back.hotelArrival, back.hotelDeparture, back.hotelSet], ["2026-12-15", "2026-12-16", false]);
  });
});

describe("the roster as a CSV", () => {
  test("holds everyone the filter matches, with their hotel days, and makes formulas into text", async () => {
    const { eventId, main } = await eventWithHotel("hotel Csv");
    const ana = await scope.createEmployee("csvana");
    assert.ok((await addEmployee(eventId, admin.id, ana, [main])).ok);
    assert.ok((await addGuest(eventId, admin.id, { firstName: "=Evil", lastName: "Guest", role: "Partner, VIP" }, [main])).ok);
    assert.deepEqual(
      await saveRsvp(eventId, ana, { attending: true, answers: {}, hotelArrival: "2026-12-14", hotelDeparture: "2026-12-16" }),
      {
        ok: true,
      },
    );
    const made = (await rosterCsv(eventId, new URLSearchParams(), "in", null))!;
    const lines = made.csv.trimEnd().split("\r\n");
    assert.equal(lines.length, 3);
    assert.match(lines[0]!, /^Name,Email,Guest,Role,/);
    const anaLine = lines.find((l) => l.includes(ana))!;
    assert.ok(anaLine.includes("Coming") && anaLine.includes("2026-12-14,2026-12-16,No"), anaLine);
    const guestLine = lines.find((l) => l.includes("Evil"))!;
    assert.ok(guestLine.startsWith("'=Evil Guest") || guestLine.startsWith("\"'=Evil Guest"), guestLine);
    assert.ok(guestLine.includes('"Partner, VIP"'), guestLine);
    assert.equal((await rosterCsv(eventId, new URLSearchParams(), "excluded", null))!.csv.trimEnd().split("\r\n").length, 1);
  });
});

describe("the roster changed today", () => {
  test("lists only those whose entry changed since midnight today", async () => {
    const { eventId, main } = await eventWithHotel("hotel Today");
    const ana = await scope.createEmployee("todayana");
    const ben = await scope.createEmployee("todayben");
    assert.ok((await addEmployee(eventId, admin.id, ana, [main])).ok);
    assert.ok((await addEmployee(eventId, admin.id, ben, [main])).ok);
    const query = parseListQuery({}, EVENT_ROSTER_LIST);
    assert.equal((await listRoster(eventId, query, "in", null, true)).rows.length, 2);
    // Ben's entry last changed a week ago.
    await db.execute(sql`update event_roster set updated_at = now() - interval '7 days' where event_id = ${eventId} and email = ${ben}`);
    assert.deepEqual(
      (await listRoster(eventId, query, "in", null, true)).rows.map((r) => r.email),
      [ana],
    );
    assert.equal((await listRoster(eventId, query, "in", null, false)).rows.length, 2);
    assert.equal((await rosterCsv(eventId, new URLSearchParams(), "in", null, true))!.csv.trimEnd().split("\r\n").length, 2);
  });
});
