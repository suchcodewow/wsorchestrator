/**
 * "Yes, I will attend", on an event's RSVP and on the bootcamp registration
 * form, against a real database.
 *
 * Either is saved the moment it is pressed, before the form below it is
 * answered: an event's as an RSVP row that is coming, keeping the answers
 * last saved; a bootcamp's as a registration for the next class, which is
 * what counts someone as having RSVP'd. An event's RSVP asks the dietary
 * checklist the bootcamp forms ask, and RSVP responses tally it.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

import { db } from "@/db";
import { bootcampRegistrations, bootcamps, events } from "@/db/schema";
import { addAttendee, removeAttendee } from "@/lib/cohorts/additions";
import { createEvent, eventInputSchema, eventTracksOf } from "@/lib/events/events";
import { addEmployee } from "@/lib/events/roster";
import { myRsvp, rsvpSummary, saveAttendance, saveRsvp, setRsvpOpen } from "@/lib/events/rsvp";
import { nextClassOf } from "@/lib/cohorts/registrations";
import { attendMyIntake, getMyIntake } from "@/lib/logistics/intake";
import { DIETARY_KEYS } from "@/lib/logistics/intake-values";
import { PERSONAS } from "../support/access";
import { testScope, type TestUser } from "../support/seed";

const scope = testScope("rsvpattend");

let admin: TestUser;

before(async () => {
  await scope.setUp();
  admin = await scope.createUser("admin", { ...PERSONAS.bothAdmins, events: "administrator" });
});
after(() => scope.tearDown());

describe("an event's RSVP", () => {
  let eventId: string;
  let ana: string;
  let ben: string;

  before(async () => {
    const created = await createEvent(
      admin.id,
      eventInputSchema.parse({ name: "rsvpattend Summit", tracks: [{ name: "Main", startDate: "2027-06-07", endDate: "2027-06-07" }] }),
    );
    assert.ok(created.ok, JSON.stringify(created));
    eventId = created.id;
    const main = (await eventTracksOf(eventId))[0]!.id;
    ana = await scope.createEmployee("ana");
    ben = await scope.createEmployee("ben");
    for (const email of [ana, ben]) assert.ok((await addEmployee(eventId, admin.id, email, [main])).ok);
    assert.deepEqual(await setRsvpOpen(eventId, true), { ok: true });
  });
  after(async () => {
    await db.delete(events).where(eq(events.id, eventId));
  });

  test("asks the dietary checklist first", async () => {
    const mine = (await myRsvp(eventId, ana))!;
    assert.equal(mine.form.questions[0]!.id, DIETARY_KEYS.restrictions);
    assert.equal(mine.attending, null);
  });

  test("saves Yes the moment it is pressed, with nothing answered yet", async () => {
    assert.deepEqual(await saveAttendance(eventId, ana, true), { ok: true });
    const mine = (await myRsvp(eventId, ana))!;
    assert.deepEqual([mine.attending, mine.answers], [true, {}]);
  });

  test("takes the dietary answers with the rest, and keeps them through another Yes", async () => {
    const dietary = {
      [DIETARY_KEYS.restrictions]: ["Peanuts", "Vegan", "Other"],
      [DIETARY_KEYS.critical]: ["Peanuts"],
      [DIETARY_KEYS.other]: "Lactose",
    };
    assert.deepEqual(await saveRsvp(eventId, ana, { attending: true, answers: dietary }), { ok: true });
    assert.deepEqual(await saveRsvp(eventId, ben, { attending: true, answers: { [DIETARY_KEYS.restrictions]: ["Vegan"] } }), { ok: true });
    assert.deepEqual(await saveAttendance(eventId, ana, true), { ok: true });
    assert.deepEqual((await myRsvp(eventId, ana))!.answers, dietary);
  });

  test("tallies the dietary needs of those coming, with the critical ones and what was written in", async () => {
    const summary = (await rsvpSummary(eventId, false))!;
    const tally = summary.questions.find((q) => q.id === DIETARY_KEYS.restrictions)!;
    assert.deepEqual(
      [tally.title, tally.answered, tally.options],
      [
        "Dietary needs",
        2,
        [
          { option: "Peanuts", count: 1, critical: 1 },
          { option: "Vegan", count: 2, critical: 0 },
          { option: "Other: Lactose", count: 1, critical: 0 },
        ],
      ],
    );
  });

  test("saves No as coming no longer, with nothing kept, and refuses once closed", async () => {
    // Added by hand, Ben is required, so a No says why.
    assert.deepEqual(await saveAttendance(eventId, ben, false), { ok: false, error: { problem: "reason_required" } });
    assert.deepEqual(await saveAttendance(eventId, ben, false, "Customer visit"), { ok: true });
    const mine = (await myRsvp(eventId, ben))!;
    assert.deepEqual([mine.attending, mine.answers], [false, {}]);
    await setRsvpOpen(eventId, false);
    assert.deepEqual(await saveAttendance(eventId, ben, true), { ok: false, error: { problem: "closed" } });
    const stranger = await scope.createEmployee("stranger");
    assert.deepEqual(await saveAttendance(eventId, stranger, true), { ok: false, error: { problem: "not_on_roster" } });
  });
});

describe("the bootcamp registration form's Yes, I will attend", () => {
  let carl: string;
  let madeBootcamp: string | null = null;

  before(async () => {
    carl = await scope.createEmployee("carl");
    assert.ok((await addAttendee(admin.id, { email: carl, stage: "bootcamp", track: "sales" })).ok);
    // A class to register for, if this database has none coming.
    if (!(await nextClassOf("bootcamp"))) {
      const [made] = await db
        .insert(bootcamps)
        .values({ startDate: "2099-03-01", btcDays: 2, status: "scheduled", createdBy: admin.id })
        .returning({ id: bootcamps.id });
      madeBootcamp = made!.id;
    }
  });
  after(async () => {
    await db.delete(bootcampRegistrations).where(eq(bootcampRegistrations.email, carl.toLowerCase()));
    await removeAttendee(carl);
    if (madeBootcamp) await db.delete(bootcamps).where(eq(bootcamps.id, madeBootcamp));
  });

  test("registers them for the next class there and then, with nothing saved to the form", async () => {
    const before = (await getMyIntake(carl))!;
    assert.deepEqual([before.registered, before.savedAt], [false, null]);
    assert.deepEqual(await attendMyIntake(carl), { ok: true, form: "bootcamp", registered: true });
    const after = (await getMyIntake(carl))!;
    assert.deepEqual([after.registered, after.savedAt], [true, null]);
  });

  test("is refused for someone not in the cohort", async () => {
    const stranger = await scope.createEmployee("outsider");
    assert.deepEqual(await attendMyIntake(stranger), { ok: false, error: "not_in_cohort" });
  });
});
