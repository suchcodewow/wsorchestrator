/**
 * An event's hotel rooms, night by night, against a real database.
 *
 * Every night a track has a hotel is listed, even before anyone is on the
 * roster: an empty roster needs no rooms, which is not the same as no track
 * having a hotel. Someone counts once a night, however many tracks they are on.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

import { createEvent, eventInputSchema, eventTracksOf } from "@/lib/events/events";
import { addGuest, hotelNights } from "@/lib/events/roster";
import { PERSONAS } from "../support/access";
import { testScope } from "../support/seed";

const scope = testScope("hotel");

before(() => scope.setUp());
after(() => scope.tearDown());

async function eventWithHotel(actorId: string) {
  const input = eventInputSchema.parse({
    name: "Hotel nights",
    tracks: [
      { name: "Main", startDate: "2026-12-15", endDate: "2026-12-17", hotelFrom: "2026-12-14", hotelTo: "2026-12-16" },
      { name: "Partners", startDate: "2026-12-16", endDate: "2026-12-16", hotelFrom: "2026-12-15", hotelTo: "2026-12-15" },
      { name: "Day trip", startDate: "2026-12-15", endDate: "2026-12-15" },
    ],
  });
  const created = await createEvent(actorId, input);
  assert.ok(created.ok, JSON.stringify(created));
  const tracks = await eventTracksOf(created.id);
  const id = (name: string) => tracks.find((t) => t.name === name)!.id;
  return { eventId: created.id, main: id("Main"), partners: id("Partners"), dayTrip: id("Day trip") };
}

const guest = (n: number) => ({ firstName: "Guest", lastName: String(n), role: "Partner" });

describe("hotel nights", () => {
  test("every hotel night is listed with no rooms before anyone is on the roster", async () => {
    const admin = await scope.createUser("empty", PERSONAS.eventsAdmin);
    const { eventId } = await eventWithHotel(admin.id);
    assert.deepEqual(await hotelNights(eventId), [
      { night: 0, rooms: 0, confirmed: 0 },
      { night: 1, rooms: 0, confirmed: 0 },
      { night: 2, rooms: 0, confirmed: 0 },
    ]);
  });

  test("someone on two tracks with a hotel the same night needs one room, and a track without one needs none", async () => {
    const admin = await scope.createUser("counted", PERSONAS.eventsAdmin);
    const { eventId, main, partners, dayTrip } = await eventWithHotel(admin.id);
    assert.ok((await addGuest(eventId, admin.id, guest(1), [main, partners])).ok);
    assert.ok((await addGuest(eventId, admin.id, guest(2), [partners])).ok);
    assert.ok((await addGuest(eventId, admin.id, guest(3), [dayTrip])).ok);
    assert.deepEqual(await hotelNights(eventId), [
      { night: 0, rooms: 1, confirmed: 0 },
      { night: 1, rooms: 2, confirmed: 0 },
      { night: 2, rooms: 1, confirmed: 0 },
    ]);
  });
});
