/**
 * An event's hotel, against a real database.
 *
 * The hotel is the event's, from a first check-in to a last check-out, but each
 * person may stay only from the day before their first track to the day after
 * their last. Every night of it is listed, even before anyone is on the roster.
 * Someone not yet answered needs a room every night they may stay; someone
 * coming needs one on the nights they picked; someone not coming needs none.
 * Their RSVP shows the tracks they are on and the days they may pick.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

import { eq } from "drizzle-orm";
import { db } from "@/db";
import { employees } from "@/db/schema";
import { createEvent, eventInputSchema, eventTracksOf, updateEvent } from "@/lib/events/events";
import { addEmployee, addGuest, hotelNights, listRoster, updateRosterEntry } from "@/lib/events/roster";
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

/** Day 1 is Dec 15; the hotel checks in the night before and out on the last day. */
async function eventWithHotel(name: string) {
  const input = eventInputSchema.parse({
    name,
    hotelFrom: "2026-12-14",
    hotelTo: "2026-12-17",
    tracks: [
      { name: "Main", startDate: "2026-12-15", endDate: "2026-12-17" },
      { name: "Partners", startDate: "2026-12-16", endDate: "2026-12-16" },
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
  test("every night from the check-in to the one before the check-out is listed, with no rooms before anyone is on the roster", async () => {
    const { eventId } = await eventWithHotel("hotel Empty");
    assert.deepEqual(await hotelNights(eventId), [
      { night: 0, rooms: 0, confirmed: 0 },
      { night: 1, rooms: 0, confirmed: 0 },
      { night: 2, rooms: 0, confirmed: 0 },
    ]);
  });

  test("everyone on the roster needs a room each night they may stay until they answer: a day before their first track to a day after their last", async () => {
    const { eventId, main, partners } = await eventWithHotel("hotel Everyone");
    assert.ok((await addGuest(eventId, admin.id, guest(1), [main, partners])).ok);
    assert.ok((await addGuest(eventId, admin.id, guest(2), [partners])).ok);
    assert.ok((await addGuest(eventId, admin.id, guest(3), [])).ok);
    assert.deepEqual(
      (await hotelNights(eventId)).map((n) => n.rooms),
      // Guest 1 may stay every night, guest 2 (Dec 16 only) the nights of Dec 15 and 16, guest 3 (no track) every night.
      [2, 3, 3],
    );
  });

  test("an event without a hotel has no nights", async () => {
    const { eventId } = await eventWithHotel("hotel Dropped");
    assert.ok((await updateEvent(eventId, admin.id, { hotelFrom: null, hotelTo: null }, true)).ok);
    assert.deepEqual(await hotelNights(eventId), []);
  });
});

describe("hotel dates on the RSVP", () => {
  let eventId: string;
  let ana: string;
  let ben: string;
  let cal: string;

  before(async () => {
    const made = await eventWithHotel("hotel Picks");
    eventId = made.eventId;
    ana = await scope.createEmployee("ana");
    ben = await scope.createEmployee("ben");
    cal = await scope.createEmployee("cal");
    assert.ok((await addEmployee(eventId, admin.id, ana, [made.partners])).ok);
    assert.ok((await addEmployee(eventId, admin.id, ben, [made.main, made.partners])).ok);
    assert.ok((await addEmployee(eventId, admin.id, cal, [made.main])).ok);
  });

  test("shows each person the tracks they are on, with their dates, and the hotel's dates", async () => {
    const mine = (await myRsvp(eventId, ben))!;
    assert.deepEqual(mine.tracks, [
      { name: "Main", startDate: "2026-12-15", endDate: "2026-12-17" },
      { name: "Partners", startDate: "2026-12-16", endDate: "2026-12-16" },
    ]);
    assert.deepEqual((await myRsvp(eventId, ana))!.tracks, [{ name: "Partners", startDate: "2026-12-16", endDate: "2026-12-16" }]);
    // Ben's tracks run Dec 15 to 17: the day before to the day after, within the hotel.
    assert.deepEqual(mine.hotel, { from: "2026-12-14", to: "2026-12-17" });
    // Ana's one day is Dec 16, so she may stay the nights of Dec 15 and 16.
    assert.deepEqual((await myRsvp(eventId, ana))!.hotel, { from: "2026-12-15", to: "2026-12-17" });
  });

  test("refuses dates outside the person's window, half a pair, or a check-out before the check-in", async () => {
    const tryDates = (hotelArrival: string | null, hotelDeparture: string | null) =>
      saveRsvp(eventId, ana, { attending: true, answers: {}, hotelArrival, hotelDeparture });
    const refused = { ok: false, error: { problem: "hotel_dates" } };
    assert.deepEqual(await tryDates("2026-12-13", "2026-12-16"), refused);
    assert.deepEqual(await tryDates("2026-12-15", "2026-12-18"), refused);
    assert.deepEqual(await tryDates("2026-12-15", null), refused);
    assert.deepEqual(await tryDates("2026-12-16", "2026-12-15"), refused);
    // Inside the hotel, but before the day before Ana's only day.
    assert.deepEqual(await tryDates("2026-12-14", "2026-12-16"), refused);
  });

  test("counts the nights each picked, keeps them through another Yes, and drops them for a No", async () => {
    assert.deepEqual(
      await saveRsvp(eventId, ana, { attending: true, answers: {}, hotelArrival: "2026-12-15", hotelDeparture: "2026-12-16" }),
      { ok: true },
    );
    // Added by hand, Ben is required, so a No says why.
    assert.deepEqual(await saveRsvp(eventId, ben, { attending: false, answers: {}, declineReason: "On leave" }), { ok: true });
    // Ana: the night of Dec 15 alone. Ben: none. Cal, not answered: every night.
    assert.deepEqual(await hotelNights(eventId), [
      { night: 0, rooms: 1, confirmed: 0 },
      { night: 1, rooms: 2, confirmed: 1 },
      { night: 2, rooms: 1, confirmed: 0 },
    ]);

    assert.deepEqual(await saveAttendance(eventId, ana, true), { ok: true });
    const mine = (await myRsvp(eventId, ana))!;
    assert.deepEqual([mine.hotelArrival, mine.hotelDeparture], ["2026-12-15", "2026-12-16"]);

    assert.deepEqual(await saveAttendance(eventId, ana, false, "On leave"), { ok: true });
    const declined = (await myRsvp(eventId, ana))!;
    assert.deepEqual([declined.hotelArrival, declined.hotelDeparture], [null, null]);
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

    const refused = { ok: false, error: { problem: "hotel_dates" } };
    assert.deepEqual(await tryDates("2026-12-13", "2026-12-16"), refused);
    assert.deepEqual(await tryDates("2026-12-15", "2026-12-18"), refused);
    assert.deepEqual(await tryDates("2026-12-15", null), refused);
    assert.deepEqual(await tryDates("2026-12-16", "2026-12-15"), refused);
    // Inside the hotel, but before the day before Ana's only day.
    assert.deepEqual(await tryDates("2026-12-14", "2026-12-16"), refused);
  });

  test("counts the nights each picked, keeps them through another Yes, and drops them for a No", async () => {
    assert.deepEqual(
      await saveRsvp(eventId, ana, { attending: true, answers: {}, hotelArrival: "2026-12-15", hotelDeparture: "2026-12-16" }),
      { ok: true },
    );
    // Added by hand, Ben is required, so a No says why.
    assert.deepEqual(await saveRsvp(eventId, ben, { attending: false, answers: {}, declineReason: "On leave" }), { ok: true });
    // Ana: the night of Dec 15 alone. Ben: none. Cal, not answered: every night.
    assert.deepEqual(await hotelNights(eventId), [
      { night: 0, rooms: 1, confirmed: 0 },
      { night: 1, rooms: 2, confirmed: 1 },
      { night: 2, rooms: 1, confirmed: 0 },
    ]);

    assert.deepEqual(await saveAttendance(eventId, ana, true), { ok: true });
    const mine = (await myRsvp(eventId, ana))!;
    assert.deepEqual([mine.hotelArrival, mine.hotelDeparture], ["2026-12-15", "2026-12-16"]);

    assert.deepEqual(await saveAttendance(eventId, ana, false, "On leave"), { ok: true });
    const declined = (await myRsvp(eventId, ana))!;
    assert.deepEqual([declined.hotelArrival, declined.hotelDeparture], [null, null]);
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
    // Night 0 (Dec 14) and 1 (Dec 15) are Ana's by hand; Ben, unanswered, may stay every night his track allows.
    assert.deepEqual(
      (await hotelNights(eventId)).map((n) => [n.rooms, n.confirmed]),
      [
        [1, 1],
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
