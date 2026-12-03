/**
 * An event's surveys and superlatives, against a real database.
 *
 * A track-day's survey goes to everyone on the roster attending that track
 * who can sign in to answer: not the excluded, outside guests, or anyone who
 * has said they are not coming. It asks about the day's sessions on that
 * track, unstructured ones aside, and each person has one copy however often
 * it is sent. They fill it in at /intake, as a bootcamp's is, and its results
 * are read on the event, never on Training's Survey Results.
 *
 * The superlatives go to the whole roster, who vote among themselves.
 *
 * Here an event has two tracks: Main, Jun 7–8, which everyone attends, and
 * Partners, Jun 9, which only Ana does. It puts back the standing list of
 * superlatives it found.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";

import { db } from "@/db";
import { bootcamps, dailySurveys, eventRoster, eventRsvpResponses, superlativeLists, type Superlative } from "@/db/schema";
import { createEvent, eventInputSchema, eventTracksOf } from "@/lib/events/events";
import { addEmployee, addGuest } from "@/lib/events/roster";
import { eventSessionInputSchema } from "@/lib/events/schedule";
import { createSessionOn } from "@/lib/scheduler/schedules";
import { SURVEY_RESULT_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { listMyForms } from "@/lib/surveys/my-forms";
import {
  assignEventDaySurveys,
  eventSurveyDays,
  listEventSurveyResults,
  surveyEventOf,
  unassignEventDaySurveys,
} from "@/lib/surveys/event-surveys";
import {
  getMySuperlatives,
  getSuperlativeResult,
  listSuperlativeResults,
  saveMySuperlatives,
  saveSuperlativeList,
  sendSuperlativesTo,
  superlativeStatusOf,
  unassignSuperlativesOf,
} from "@/lib/surveys/superlatives";
import { assignDaySurveys, getMySurvey, getSurveyResult, listSurveyResults, saveMySurvey, surveyDays } from "@/lib/surveys/surveys";
import { PERSONAS } from "../support/access";
import { testScope, type TestUser } from "../support/seed";

const scope = testScope("evsurvey");

let admin: TestUser;
let eventId: string;
let main: string;
let partners: string;
let ana: string;
let ben: string;
let cy: string;
let dee: string;
let keynote: string;
let lunch: string;
let saved: { superlatives: Superlative[] } | null;

before(async () => {
  await scope.setUp();
  admin = await scope.createUser("admin", PERSONAS.eventsAdmin);
  const [list] = await db.select({ superlatives: superlativeLists.superlatives }).from(superlativeLists);
  saved = list ?? null;

  const created = await createEvent(
    admin.id,
    eventInputSchema.parse({
      name: "evsurvey Summit",
      tracks: [
        { name: "Main", startDate: "2027-06-07", endDate: "2027-06-08" },
        { name: "Partners", startDate: "2027-06-09", endDate: "2027-06-09" },
      ],
    }),
  );
  assert.ok(created.ok, JSON.stringify(created));
  eventId = created.id;
  const tracks = await eventTracksOf(eventId);
  main = tracks.find((t) => t.name === "Main")!.id;
  partners = tracks.find((t) => t.name === "Partners")!.id;

  ana = await scope.createEmployee("ana");
  ben = await scope.createEmployee("ben");
  cy = await scope.createEmployee("cy");
  dee = await scope.createEmployee("dee");
  for (const [email, tracks] of [
    [ana, [main, partners]],
    [ben, [main]],
    [cy, [main]],
    [dee, [main]],
  ] as const) {
    assert.ok((await addEmployee(eventId, admin.id, email, [...tracks])).ok);
  }
  // Cy is taken off; Dee says they are not coming; a guest cannot sign in to answer.
  await db
    .update(eventRoster)
    .set({ excluded: true })
    .where(and(eq(eventRoster.eventId, eventId), eq(eventRoster.email, cy)));
  await db.insert(eventRsvpResponses).values({ eventId, email: dee, attending: false });
  assert.ok(
    (await addGuest(eventId, admin.id, { firstName: "Gus", lastName: "Guest", role: "Partner", email: "gus@example.com" }, [main])).ok,
  );

  const session = async (track: string, day: number, start: number, name: string, kind: "main" | "unstructured" = "main") => {
    const made = await createSessionOn(
      admin.id,
      { kind: "event", id: eventId },
      eventSessionInputSchema.parse({ track, day, start, kind, name, minutes: 60, staff: [{ email: admin.email, leader: true }] }),
    );
    assert.ok(made.ok, JSON.stringify(made));
    return made.session.id;
  };
  lunch = await session(main, 1, 720, "Lunch", "unstructured");
  keynote = await session(main, 1, 540, "Keynote");
  await session(main, 2, 540, "Day two opener");
  await session(partners, 1, 540, "Partner briefing");
});

after(async () => {
  await db.delete(bootcamps).where(eq(bootcamps.createdBy, admin.id));
  await db.delete(superlativeLists);
  if (saved) await db.insert(superlativeLists).values({ id: "bootcamp", superlatives: saved.superlatives });
  await scope.tearDown();
});

/** `email`'s copies of the event's surveys, from their list of forms. */
async function myForms(email: string) {
  return (await listMyForms(email)).filter((f) => f.kind !== "registration");
}

describe("an event's daily survey", () => {
  let surveyId: string;

  test("goes to everyone on the track who can answer, asking about its sessions but the unstructured", async () => {
    const result = await assignEventDaySurveys(admin.id, eventId, main, 1);
    assert.ok(result.ok, JSON.stringify(result));
    assert.deepEqual(
      { created: result.value.created, sent: result.value.sent, sessions: result.value.sessions },
      { created: true, sent: 2, sessions: 1 },
    );
    surveyId = result.value.id;
    assert.deepEqual(await eventSurveyDays(eventId), [{ track: main, day: 1, assigned: 2, answered: 0 }]);
    for (const email of [cy, dee]) assert.deepEqual(await myForms(email), []);
  });

  test("is filled in at /intake, named for the event and the track, on the track's date", async () => {
    const [form] = await myForms(ben);
    assert.deepEqual(
      { title: form!.title, detail: form!.detail, href: form!.href.startsWith("/intake/surveys/") },
      { title: "Day 1 Survey", detail: "evsurvey Summit · Main · Monday, June 7 · 1 session", href: true },
    );
    const mine = (await getMySurvey(ben, form!.id))!;
    assert.deepEqual(
      [mine.stage, mine.audience, mine.context, mine.date, mine.sessions.map((s) => s.name)],
      [null, null, "evsurvey Summit · Main", "2027-06-07", ["Keynote"]],
    );
    assert.equal(mine.sessions[0]!.leader !== undefined, true);
    assert.ok(!mine.sessions.some((s) => s.id === lunch));

    const answered = await saveMySurvey(ben, form!.id, {
      sessions: { [keynote]: { rating: 4, feedback: "Clear" } },
      dayRating: 5,
      dayChange: "",
    });
    assert.ok(answered.ok, JSON.stringify(answered));
  });

  test("sent again, reaches no one twice", async () => {
    const again = await assignEventDaySurveys(admin.id, eventId, main, 1);
    assert.ok(again.ok);
    assert.deepEqual([again.value.created, again.value.sent], [false, 0]);
  });

  test("a later track-day is its own survey, on its own date", async () => {
    const result = await assignEventDaySurveys(admin.id, eventId, partners, 1);
    assert.ok(result.ok);
    assert.equal(result.value.sent, 1);
    const forms = await myForms(ana);
    assert.ok(forms.some((f) => f.detail === "evsurvey Summit · Partners · Wednesday, June 9 · 1 session"));
    assert.deepEqual(await myForms(ben).then((f) => f.length), 1);
  });

  test("refuses a day the track does not run, and a track of another event", async () => {
    assert.deepEqual(await assignEventDaySurveys(admin.id, eventId, partners, 2), { ok: false, error: "no_such_day" });
    assert.deepEqual(await assignEventDaySurveys(admin.id, eventId, "00000000-0000-4000-8000-000000000000", 1), {
      ok: false,
      error: "no_such_day",
    });
  });

  test("its results are read on the event, and kept off Training's Survey Results", async () => {
    const result = (await getSurveyResult(surveyId))!;
    assert.deepEqual(
      [result.eventId, result.bootcampId, result.title, result.group, result.date, result.responses, result.assigned, result.average],
      [eventId, null, "evsurvey Summit · Main, Day 1", "evsurvey Summit · Main", "2027-06-07", 1, 2, 5],
    );
    assert.deepEqual(
      result.sessions.map((s) => [s.name, s.average, s.ratings]),
      [["Keynote", 4, 1]],
    );
    assert.equal(await surveyEventOf("daily", surveyId), eventId);

    const { surveys } = await listEventSurveyResults(eventId);
    assert.deepEqual(
      surveys.map((s) => [s.trackName, s.day, s.date, s.responses, s.assigned]),
      [
        ["Main", 1, "2027-06-07", 1, 2],
        ["Partners", 1, "2027-06-09", 0, 1],
      ],
    );
    const training = await listSurveyResults(parseListQuery({ q: "" }, SURVEY_RESULT_LIST));
    assert.ok(!training.rows.some((r) => r.id === surveyId));
  });

  test("unassigned, is hidden from the roster and keeps its answers", async () => {
    assert.deepEqual(await unassignEventDaySurveys(eventId, main, 1), { ok: true, value: { unassigned: 1 } });
    assert.deepEqual(await myForms(ben), []);
    assert.equal((await getSurveyResult(surveyId))!.responses, 1);
    assert.deepEqual((await listEventSurveyResults(eventId)).surveys.find((s) => s.id === surveyId)?.unassigned, true);
    const back = await assignEventDaySurveys(admin.id, eventId, main, 1);
    assert.ok(back.ok);
    assert.equal(back.value.created, true);
    const [form] = await myForms(ben);
    assert.ok((await getMySurvey(ben, form!.id))!.answers);
  });

  test("is an event's, never a bootcamp's: the owner check refuses a stage on it", async () => {
    await assert.rejects(db.update(dailySurveys).set({ stage: "bootcamp", audience: "sales" }).where(eq(dailySurveys.id, surveyId)));
  });
});

describe("an event's superlatives", () => {
  const owner = () => ({ kind: "event", id: eventId }) as const;
  let first: string;

  before(async () => {
    const list = await saveSuperlativeList(admin.id, { superlatives: [{ title: "Best question" }] });
    first = list.superlatives[0]!.id;
  });

  test("go to the roster who can answer, to vote among themselves", async () => {
    const sent = await sendSuperlativesTo(admin.id, owner());
    assert.ok(sent.ok, JSON.stringify(sent));
    assert.deepEqual([sent.value.created, sent.value.sent, sent.value.superlatives], [true, 2, 1]);
    assert.deepEqual(await superlativeStatusOf(owner()), { assigned: 2, answered: 0 });

    const form = (await myForms(ana)).find((f) => f.kind === "superlatives")!;
    assert.deepEqual([form.title, form.detail], ["Event Superlatives", "evsurvey Summit · 1 superlative"]);
    const mine = (await getMySuperlatives(ana, form.id))!;
    assert.deepEqual([mine.title, mine.context, mine.ballot.map((b) => b.email)], ["Event Superlatives", "evsurvey Summit", [ben]]);
    const voted = await saveMySuperlatives(ana, form.id, { votes: { [first]: ben } });
    assert.ok(voted.ok, JSON.stringify(voted));
  });

  test("are counted on the event, and kept off Survey Results", async () => {
    const { superlatives } = await listEventSurveyResults(eventId);
    assert.ok(superlatives);
    assert.deepEqual([superlatives.responses, superlatives.assigned], [1, 2]);
    const result = (await getSuperlativeResult(superlatives.id))!;
    assert.deepEqual([result.eventId, result.bootcampId, result.title], [eventId, null, "evsurvey Summit Superlatives"]);
    assert.deepEqual(
      result.superlatives[0]!.standings.map((s) => [s.email, s.votes]),
      [[ben, 1]],
    );
    assert.ok(!(await listSuperlativeResults()).some((r) => r.id === superlatives.id));
  });

  test("unassigned, are hidden from the roster", async () => {
    assert.deepEqual(await unassignSuperlativesOf(owner()), { ok: true, value: { unassigned: 1 } });
    assert.equal(await superlativeStatusOf(owner()), null);
    assert.ok(!(await myForms(ana)).some((f) => f.kind === "superlatives"));
  });
});

describe("a bootcamp's daily survey, beside them", () => {
  test("keeps its stage and audience, and its name on Survey Results", async () => {
    const [camp] = await db
      .insert(bootcamps)
      .values({ startDate: "2027-11-02", btcDays: 3, status: "scheduled", createdBy: admin.id })
      .returning({ id: bootcamps.id });
    const sent = await assignDaySurveys(admin.id, camp!.id, "btc", 2);
    assert.ok(sent.ok, JSON.stringify(sent));
    assert.deepEqual(
      sent.value.map((v) => v.audience),
      ["sales", "engineer"],
    );
    assert.deepEqual(await surveyDays(camp!.id), [
      { stage: "bootcamp", day: 2, audiences: ["engineer", "sales"], assigned: 0, answered: 0 },
    ]);
    const result = (await getSurveyResult(sent.value[0]!.id))!;
    assert.deepEqual(
      [result.bootcampId, result.eventId, result.stage, result.audience, result.title, result.group, result.date],
      [camp!.id, null, "bootcamp", "sales", "November 2027 Bootcamp Sales, Day 2", "Bootcamp Sales", "2027-11-03"],
    );
    assert.equal(await surveyEventOf("daily", result.id), null);
  });
});
