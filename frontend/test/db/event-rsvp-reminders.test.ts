/**
 * An event's Daily RSVP Reminders, against a real database: the switch only
 * goes on with the event's Slack and goes off with it, and the reminders go to
 * everyone on the roster, required or optional, who has not RSVP'd, and to
 * no one who has. The run itself is dry here (no Slack is connected, and if a
 * token is found it is not used).
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { eventRoster } from "@/db/schema";
import { createEvent, eventInputSchema } from "@/lib/events/events";
import { addEmployee } from "@/lib/events/roster";
import { rsvpOutstanding, rsvpReminderText } from "@/lib/events/rsvp-reminders";
import { saveRsvp, setRsvpOpen } from "@/lib/events/rsvp";
import { eventSlackSettings, saveEventSlackSettings } from "@/lib/events/slack";
import { PERSONAS } from "../support/access";
import { testScope, type TestUser } from "../support/seed";

const scope = testScope("evremind");

let admin: TestUser;
let eventId: string;
let ana: string;
let ben: string;
let cam: string;

before(async () => {
  await scope.setUp();
  admin = await scope.createUser("admin", PERSONAS.eventsAdmin);
  const created = await createEvent(
    admin.id,
    eventInputSchema.parse({ name: "evremind Summit", tracks: [{ name: "Main", startDate: "2027-06-07", endDate: "2027-06-07" }] }),
  );
  assert.ok(created.ok, JSON.stringify(created));
  eventId = created.id;
  ana = await scope.createEmployee("ana");
  ben = await scope.createEmployee("ben");
  cam = await scope.createEmployee("cam");
  for (const email of [ana, ben, cam]) assert.ok((await addEmployee(eventId, admin.id, email)).ok);
  await db.update(eventRoster).set({ attendance: "optional" }).where(eq(eventRoster.email, cam));
});
after(() => scope.tearDown());

describe("Daily RSVP Reminders", () => {
  test("are off, and cannot be turned on while Slack is off", async () => {
    assert.equal((await eventSlackSettings(eventId))!.rsvpReminders, false);
    assert.equal(await saveEventSlackSettings(eventId, { rsvpReminders: true }), "off");
    assert.equal((await eventSlackSettings(eventId))!.rsvpReminders, false);
  });

  test("turn on with Slack, and off with it", async () => {
    assert.equal(await saveEventSlackSettings(eventId, { enabled: true }), "saved");
    assert.equal(await saveEventSlackSettings(eventId, { rsvpReminders: true }), "saved");
    assert.equal((await eventSlackSettings(eventId))!.rsvpReminders, true);
    assert.equal(await saveEventSlackSettings(eventId, { enabled: false }), "saved");
    const settings = (await eventSlackSettings(eventId))!;
    assert.deepEqual([settings.enabled, settings.rsvpReminders], [false, false]);
    // Turning Slack on again does not bring them back.
    assert.equal(await saveEventSlackSettings(eventId, { enabled: true }), "saved");
    assert.equal((await eventSlackSettings(eventId))!.rsvpReminders, false);
  });

  test("go to everyone on the roster who has not RSVP'd, required or optional", async () => {
    assert.deepEqual((await rsvpOutstanding(eventId)).map((p) => p.email).sort(), [ana, ben, cam].sort());
    await setRsvpOpen(eventId, true);
    assert.deepEqual(await saveRsvp(eventId, ana, { attending: true, answers: {} }), { ok: true });
    assert.deepEqual(await saveRsvp(eventId, cam, { attending: false, answers: {} }), { ok: true });
    assert.deepEqual(
      (await rsvpOutstanding(eventId)).map((p) => p.email),
      [ben],
    );
  });

  test("say whose RSVP it is and link to it", () => {
    const text = rsvpReminderText("Ben Jones", "Kickoff", "https://app.example/rsvp/abc");
    assert.match(text, /^Hi Ben, a reminder: you have not RSVP'd to Kickoff yet\./);
    assert.match(text, /<https:\/\/app\.example\/rsvp\/abc\|Click to complete your RSVP>/);
    assert.match(rsvpReminderText("", "Kickoff", "x"), /^A reminder:/);
  });
});
