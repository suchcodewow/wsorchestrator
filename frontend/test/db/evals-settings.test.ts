/**
 * eVals settings against a real database: the title lists' one-list-per-title
 * rule (a case-insensitive unique index), the HiBob sync that updates the
 * employee list and logs each run, and the tracks it and administrators set.
 *
 * HiBob itself is replaced by a stubbed `fetch`, and its credentials by
 * environment variables. A sync empties `employees`, so the table is saved
 * before and put back after — the scratch database may hold someone's sync.
 * Titles and employees this suite writes carry `TEST_PREFIX` or the test
 * email domain, sync runs are remembered by id, and cleanup deletes by those
 * alone.
 */

import "../support/test-env";

import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { eq, inArray, like } from "drizzle-orm";

process.env.AUTH_SECRET ||= "evals-settings-test-secret-evals-settings";

import { db } from "@/db";
import {
  additionalStaff,
  bootcampRegistrations,
  bootcamps,
  cohortAdditions,
  employees,
  EVALS_SETTINGS_KEYS,
  evalsAssessments,
  evalsSettings,
  evalsSlackContacts,
  evalsSubmissions,
  evalsTitles,
  hibobSyncRuns,
  intakeResponses,
  scheduleSessionGroups,
  scheduleSessions,
  scheduleSessionStaff,
} from "@/db/schema";
import { register } from "@/lib/cohorts/registrations";
import { chosenNameOnRecord, nameOnRecord, setChosenName } from "@/lib/evals/chosen-names";
import { hibobServiceUser, listHibobSyncRuns, syncHibobEmployees } from "@/lib/evals/hibob";
import { toEmployeeRow } from "@/lib/evals/hibob-record";
import { addAttendee, removeAttendee } from "@/lib/cohorts/additions";
import { currentCohortSummary, listCurrentCohort, type CandidateStage } from "@/lib/evals/current-cohort";
import { listOrganizationMembers, loadRoster } from "@/lib/evals/roster";
import {
  DEFAULT_CANDIDATE_CUTOFFS,
  DEFAULT_DEFERRAL_DAYS,
  getCandidateCutoffs,
  getDeferralDays,
  setCandidateCutoffs,
  setDeferralDays,
} from "@/lib/evals/settings";
import { addSlackContact, deleteSlackContact, listSlackContacts } from "@/lib/evals/slack-contacts";
import { addTitles, deleteTitle, listTitles, updateTitle } from "@/lib/evals/titles";
import { retrackOrg, setTrack, sortUndecidedTitle } from "@/lib/evals/tracks";
import { staffPicks } from "@/lib/scheduler/additional-staff";
import { resolveSlackUsers } from "@/lib/cohorts/slack-sync";
import type { SlackClient } from "@/lib/slack";
import { getSession } from "@/lib/scheduler/schedule";
import {
  BOOTCAMP_LIST,
  CURRENT_COHORT_LIST,
  HIBOB_SYNC_LIST,
  ORGANIZATION_LIST,
  SLACK_CONTACT_LIST,
  TITLE_LIST,
  type TitleSort,
} from "@/lib/list-specs";
import {
  activeBootcamp,
  bootcampInputSchema,
  createBootcamp,
  deleteBootcamp,
  getBootcamp,
  listBootcamps,
  updateBootcamp,
} from "@/lib/scheduler/bootcamps";
import type { ListQuery } from "@/lib/paging";
import { TEST_EMAIL_DOMAIN, TEST_PREFIX } from "../support/db";
import { PERSONAS } from "../support/access";
import { testScope, type TestUser } from "../support/seed";

const scope = testScope("evals");
const T = (title: string) => `${TEST_PREFIX}${title}`;

/** This file's titles, as the first page of a search for the prefix finds them. */
async function myTitles(list?: "sales" | "engineer" | "ignored", sort: Partial<ListQuery<TitleSort>> = {}) {
  return (await listTitles({ ...TITLE_LIST, q: TEST_PREFIX, page: 1, list, ...sort })).rows;
}
const email = (name: string) => `${name}@${TEST_EMAIL_DOMAIN}`;

let admin: TestUser;
let savedEmployees: (typeof employees.$inferSelect)[];
const realFetch = globalThis.fetch;
const realEnv = { id: process.env.HIBOB_SERVICE_USER_ID, token: process.env.HIBOB_TOKEN };
/** Every sync run this suite made, so cleanup touches no one else's. */
const runIds: string[] = [];

async function clearOwnRows() {
  await db.delete(evalsTitles).where(like(evalsTitles.title, `${TEST_PREFIX}%`));
  await db.delete(evalsSlackContacts).where(like(evalsSlackContacts.email, `%@${TEST_EMAIL_DOMAIN}`));
  await db.delete(cohortAdditions).where(like(cohortAdditions.email, `%@${TEST_EMAIL_DOMAIN}`));
  await db.delete(intakeResponses).where(like(intakeResponses.email, `%@${TEST_EMAIL_DOMAIN}`));
  await db.delete(bootcampRegistrations).where(like(bootcampRegistrations.email, `%@${TEST_EMAIL_DOMAIN}`));
  await db.delete(employees).where(like(employees.id, `${TEST_PREFIX}%`));
}

before(async () => {
  await scope.setUp();
  await clearOwnRows();
  admin = await scope.createUser("admin", PERSONAS.assessmentsAdmin);
  savedEmployees = await db.select().from(employees);
});

after(async () => {
  globalThis.fetch = realFetch;
  restoreEnv();
  await clearOwnRows();
  if (runIds.length > 0) await db.delete(hibobSyncRuns).where(inArray(hibobSyncRuns.id, runIds));
  await db.transaction(async (tx) => {
    await tx.delete(employees);
    for (let i = 0; i < savedEmployees.length; i += 500) {
      await tx.insert(employees).values(savedEmployees.slice(i, i + 500));
    }
  });
  await scope.tearDown();
});

function restoreEnv() {
  for (const [name, value] of [
    ["HIBOB_SERVICE_USER_ID", realEnv.id],
    ["HIBOB_TOKEN", realEnv.token],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

afterEach(() => {
  globalThis.fetch = realFetch;
  restoreEnv();
});

describe("title lists", () => {
  test("a title sits on one list, whatever its case", async () => {
    const first = await addTitles(admin.id, "sales", [T("Account Executive"), T("SDR")]);
    assert.deepEqual(first.added.sort(), [T("Account Executive"), T("SDR")]);

    const again = await addTitles(admin.id, "engineer", [T("account  EXECUTIVE"), T("Sales Engineer")]);
    assert.deepEqual(again.added, [T("Sales Engineer")]);
    assert.deepEqual(again.existing, [{ title: T("Account Executive"), list: "sales" }]);

    const mine = await myTitles();
    assert.deepEqual(
      mine.map((t) => [t.title, t.list, t.addedBy]),
      [
        [T("Account Executive"), "sales", "admin"],
        [T("Sales Engineer"), "engineer", "admin"],
        [T("SDR"), "sales", "admin"],
      ],
    );
  });

  test("a page holds one list's titles, sorted as asked", async () => {
    assert.deepEqual(
      (await myTitles("sales", { dir: "desc" })).map((t) => t.title),
      [T("SDR"), T("Account Executive")],
    );
    assert.deepEqual(
      (await myTitles("ignored")).map((t) => t.title),
      [],
    );
    const later = await listTitles({ ...TITLE_LIST, q: TEST_PREFIX, page: 2 });
    assert.deepEqual([later.rows.length, later.hasMore], [0, false]);
  });

  test("renaming onto another title is refused, naming its list; moving lists works", async () => {
    const titles = await myTitles();
    const sdr = titles.find((t) => t.title === T("SDR"))!;

    assert.deepEqual(await updateTitle(sdr.id, { title: T("sales engineer") }), {
      ok: false,
      error: "duplicate",
      list: "engineer",
    });
    assert.deepEqual(await updateTitle(sdr.id, { title: `  ${T("SDR")}  II `, list: "ignored" }), { ok: true });

    const moved = (await myTitles()).find((t) => t.id === sdr.id)!;
    assert.equal(moved.title, `${T("SDR")} II`);
    assert.equal(moved.list, "ignored");
  });

  test("a missing title is not found", async () => {
    const missing = "00000000-0000-4000-8000-000000000000";
    assert.deepEqual(await updateTitle(missing, { title: "x" }), { ok: false, error: "not_found" });
    assert.deepEqual(await deleteTitle(missing), { ok: false, error: "not_found" });
  });
});

describe("Additional Slack Contacts", () => {
  const mine = async () =>
    (await listSlackContacts({ ...SLACK_CONTACT_LIST, q: TEST_EMAIL_DOMAIN, page: 1 })).rows.map((c) => [c.email, c.fullName, c.addedBy]);

  test("only someone on the employee list can be added, and is named as it has them", async () => {
    await db.insert(employees).values([
      { id: `${TEST_PREFIX}slack`, email: email("s-pat"), fullName: "Pat Slack", raw: {} },
      { id: `${TEST_PREFIX}slack_left`, email: email("s-left"), fullName: "Lee Left", raw: {}, active: false },
      { id: `${TEST_PREFIX}slack_amy`, email: email("s-amy"), fullName: "Amy Slack", raw: {} },
    ]);

    const pat = await addSlackContact(admin.id, { email: `  ${email("S-Pat").toUpperCase()} ` });
    assert.ok(pat.ok);
    assert.deepEqual([pat.contact.email, pat.contact.fullName], [email("s-pat"), "Pat Slack"]);
    assert.ok((await addSlackContact(admin.id, { email: email("s-amy") })).ok);
    for (const outside of [email("s-outside"), email("s-left")]) {
      assert.deepEqual(await addSlackContact(admin.id, { email: outside }), { ok: false, error: "not_employee" });
    }

    assert.deepEqual(await mine(), [
      [email("s-amy"), "Amy Slack", "admin"],
      [email("s-pat"), "Pat Slack", "admin"],
    ]);
  });

  test("each email once, and nothing that isn't one", async () => {
    assert.deepEqual(await addSlackContact(admin.id, { email: email("s-pat") }), { ok: false, error: "duplicate" });
    assert.deepEqual(await addSlackContact(admin.id, { email: "Pat Slack" }), { ok: false, error: "invalid" });
  });

  test("removing one leaves the rest", async () => {
    const { rows } = await listSlackContacts({ ...SLACK_CONTACT_LIST, q: email("s-amy"), page: 1 });
    assert.deepEqual(await deleteSlackContact(rows[0]!.id), { ok: true, email: email("s-amy") });
    assert.deepEqual(await deleteSlackContact(rows[0]!.id), { ok: false, error: "not_found" });
    assert.deepEqual(await mine(), [[email("s-pat"), "Pat Slack", "admin"]]);
  });
});

describe("Slack lookups", () => {
  test("any employee is looked up, in the Organization or not, once, and the answer is kept on their row", async () => {
    await db.insert(employees).values([
      { id: `${TEST_PREFIX}sl_org`, email: email("sl-org"), fullName: "In Org", raw: {}, orgDepth: 1 },
      { id: `${TEST_PREFIX}sl_out`, email: email("sl-out"), fullName: "Out Of Org", raw: {} },
    ]);
    const asked: string[] = [];
    const slack: SlackClient = {
      async call<T>(_method: string, params: Record<string, string>) {
        asked.push(params.email!);
        return { user: { id: `U-${params.email}` } } as T;
      },
    };
    const everyone = [email("sl-org"), email("sl-out"), email("sl-nobody")];

    const first = await resolveSlackUsers(slack, everyone);
    assert.deepEqual(asked, [email("sl-org"), email("sl-out")], "someone no employee has is not asked about");
    assert.deepEqual(Object.fromEntries(first), {
      [email("sl-org")]: `U-${email("sl-org")}`,
      [email("sl-out")]: `U-${email("sl-out")}`,
      [email("sl-nobody")]: null,
    });
    const [stored] = await db
      .select()
      .from(employees)
      .where(eq(employees.id, `${TEST_PREFIX}sl_out`));
    assert.equal(stored!.slackUserId, `U-${email("sl-out")}`);

    assert.equal((await resolveSlackUsers(slack, everyone)).get(email("sl-out")), `U-${email("sl-out")}`);
    assert.equal(asked.length, 2, "a Slack id once found is not asked for again");
  });
});

describe("HiBob sync", () => {
  // A sync keeps whoever it no longer lists, as inactive, so each test starts from an empty list.
  // The whole table is put back in `after`.
  beforeEach(async () => {
    await db.delete(employees);
    // And the classes `giveClasses` gave, which live on submissions rather than employees.
    await db
      .delete(evalsSubmissions)
      .where(
        inArray(
          evalsSubmissions.assessmentId,
          db.select({ id: evalsAssessments.id }).from(evalsAssessments).where(eq(evalsAssessments.createdBy, admin.id)),
        ),
      );
  });

  const person = (id: string, name: string, manager: string, title = "", dates: Record<string, string | null> = {}) => ({
    id,
    email: email(name),
    fullName: name,
    work: {
      reportsTo: { email: manager && email(manager), displayName: manager },
      startDate: "2025-06-02",
      activeEffectiveDate: "2026-02-02",
      ...dates,
    },
    humanReadable: { work: { title } },
  });

  /** Runs `fn` with these settings saved, then puts back whatever was there. */
  async function withSettings(values: Partial<Record<keyof typeof EVALS_SETTINGS_KEYS, string>>, fn: () => Promise<void>) {
    const keys = Object.keys(values) as (keyof typeof EVALS_SETTINGS_KEYS)[];
    const saved = await db
      .select()
      .from(evalsSettings)
      .where(
        inArray(
          evalsSettings.key,
          keys.map((k) => EVALS_SETTINGS_KEYS[k]),
        ),
      );
    for (const k of keys) {
      const row = { key: EVALS_SETTINGS_KEYS[k], value: values[k]!, updatedBy: admin.id };
      await db.insert(evalsSettings).values(row).onConflictDoUpdate({ target: evalsSettings.key, set: row });
    }
    try {
      await fn();
    } finally {
      for (const k of keys) {
        const was = saved.find((r) => r.key === EVALS_SETTINGS_KEYS[k]);
        if (was) await db.update(evalsSettings).set(was).where(eq(evalsSettings.key, was.key));
        else await db.delete(evalsSettings).where(eq(evalsSettings.key, EVALS_SETTINGS_KEYS[k]));
      }
    }
  }

  /** The Google Sheet's cutoffs, whatever the scratch database has saved. */
  const SHEET_CUTOFFS = { startDateOnOrAfter: "2025-04-01", activeEffectiveDateAfter: "2026-01-01" };

  function configure() {
    process.env.HIBOB_SERVICE_USER_ID = "SERVICE-TEST";
    process.env.HIBOB_TOKEN = "test-token";
  }

  function stubHibob(status: number, people: unknown[] = []) {
    const calls: { authorization: string | null; body: unknown }[] = [];
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      calls.push({
        authorization: new Headers(init?.headers).get("authorization"),
        body: JSON.parse(String(init?.body)),
      });
      return new Response(JSON.stringify({ employees: people }), { status });
    }) as typeof fetch;
    return calls;
  }

  async function sync(trigger: "manual" | "schedule" = "manual") {
    const result = await syncHibobEmployees(trigger, trigger === "manual" ? admin.id : null);
    if (result.runId) runIds.push(result.runId);
    return result;
  }

  /** Has each person attend the classes held on these days, as releasing them would. */
  async function giveClasses(classes: { name: string; btcDate?: string; intDate?: string }[]) {
    for (const { name, btcDate, intDate } of classes) {
      if (btcDate) await scope.createAttendance(admin.id, email(name), "bootcamp", btcDate);
      if (intDate) await scope.createAttendance(admin.id, email(name), "intermediate", intDate);
    }
  }

  /**
   * Pins each person exempt, as the active bootcamp's Cohort tab's track menu does, on a row
   * of their own that the first sync to send them takes over.
   */
  async function pinExempt(names: string[]) {
    for (const name of names) {
      await db.insert(employees).values({
        id: `${TEST_PREFIX}${name}`,
        email: email(name),
        fullName: name,
        raw: {},
        active: false,
        trackPinned: true,
        trackOverride: "exempt",
      });
    }
  }

  async function run(id: string | null) {
    assert.ok(id);
    return (await listHibobSyncRuns({ ...HIBOB_SYNC_LIST, q: "", page: 1 })).rows.find((r) => r.id === id)!;
  }

  test("without credentials nothing is asked of HiBob, and the run says why", async () => {
    delete process.env.HIBOB_SERVICE_USER_ID;
    delete process.env.HIBOB_TOKEN;
    const calls = stubHibob(200);
    assert.equal(hibobServiceUser(), null);

    const result = await sync("schedule");
    assert.equal(!result.ok && result.error, "not_configured");
    assert.equal(calls.length, 0);
    const logged = await run(result.runId);
    assert.equal(logged.status, "failed");
    assert.equal(logged.trigger, "schedule");
    assert.match(logged.error ?? "", /hibob_userid and hibob_token/);
  });

  test("updates the employees in place, logs the count, and the roster walks up to the root", async () => {
    configure();
    const calls = stubHibob(200, [
      person("1", "root", "ceo"),
      person("2", "vp", "root", "Director"),
      person("3", "ae", "vp", `${T("Account Executive")}`),
      person("4", "outsider", "ceo", "Director"),
      { email: "no-id@x.com" },
    ]);
    const first = await sync();
    assert.ok(first.ok, JSON.stringify(first));
    assert.deepEqual([first.count, first.skipped], [4, 1]);
    // What fetchHibobToEmployees asked for: active people, labels alongside ids.
    assert.deepEqual(calls[0]!.body, { showInactive: false, humanReadable: "APPEND" });
    assert.equal(calls[0]!.authorization, `Basic ${Buffer.from("SERVICE-TEST:test-token").toString("base64")}`);

    stubHibob(200, [person("1", "root", ""), person("3", "ae", "root", T("Account Executive"))]);
    const second = await sync();
    assert.ok(second.ok);
    assert.equal(second.count, 2);
    // Those the sync no longer lists stay, as inactive.
    const kept = await db.select().from(employees);
    assert.deepEqual(kept.map((e) => [e.email.split("@")[0], e.active]).sort(), [
      ["ae", true],
      ["outsider", false],
      ["root", true],
      ["vp", false],
    ]);

    const logged = await run(second.runId);
    assert.equal(logged.status, "succeeded");
    assert.equal(logged.employeeCount, 2);
    assert.equal(logged.triggeredBy, "admin");
    assert.ok(logged.finishedAt);

    const roster = await loadRoster(email("root"));
    assert.equal(roster.rootFound, true);
    assert.deepEqual(
      roster.people.map((p) => [p.email, p.depth, p.list]),
      [[email("ae"), 1, "sales"]],
    );
  });

  test("a sync keeps a chosen name, a pinned track and a time zone, and fills an empty zone only", async () => {
    configure();
    await withSettings({ orgLeaderEmail: email("root"), ...SHEET_CUTOFFS, deferralDays: "0" }, async () => {
      stubHibob(200, [person("1", "root", ""), person("2", "keep", "root")]);
      assert.ok((await sync()).ok);
      await db
        .update(employees)
        .set({ chosenName: "Kay", fullName: "Kay", trackPinned: true, trackOverride: "engineer", timezone: "Europe/Paris" })
        .where(eq(employees.email, email("keep")));

      stubHibob(200, [person("1", "root", ""), person("2", "keep", "root")]);
      assert.ok((await sync()).ok);
      const [row] = await db
        .select()
        .from(employees)
        .where(eq(employees.email, email("keep")));
      assert.deepEqual(
        [row!.chosenName, row!.fullName, row!.trackPinned, row!.track, row!.timezone, row!.active],
        ["Kay", "Kay", true, "engineer", "Europe/Paris", true],
      );
    });
  });

  test("a preferred first name is kept apart from the official name, which a sync keeps too", async () => {
    configure();
    await withSettings({ orgLeaderEmail: email("root"), ...SHEET_CUTOFFS, deferralDays: "0" }, async () => {
      stubHibob(200, [person("1", "root", ""), person("2", "pat.rowe", "root")]);
      assert.ok((await sync()).ok);
      const read = async () =>
        (
          await db
            .select()
            .from(employees)
            .where(eq(employees.email, email("pat.rowe")))
        )[0]!;

      assert.equal(await setChosenName(email("pat.rowe"), "Patty"), true);
      let row = await read();
      assert.deepEqual([row.chosenName, row.fullName], ["Patty", "Patty Rowe"]);
      assert.equal(toEmployeeRow(row.raw)?.fullName, "Pat Rowe");
      assert.equal(await chosenNameOnRecord(email("PAT.rowe")), "Patty");
      assert.equal(await nameOnRecord(email("pat.rowe")), "Patty Rowe");

      stubHibob(200, [person("1", "root", ""), person("2", "pat.rowe", "root")]);
      assert.ok((await sync()).ok);
      row = await read();
      assert.deepEqual([row.chosenName, row.fullName], ["Patty", "Patty Rowe"]);

      // Giving the official first name back clears the preferred one.
      assert.equal(await setChosenName(email("pat.rowe"), "Pat"), true);
      row = await read();
      assert.deepEqual([row.chosenName, row.fullName], [null, "Pat Rowe"]);
      assert.equal(await chosenNameOnRecord(email("pat.rowe")), null);

      // Someone who is not an employee has nothing to rename.
      assert.equal(await setChosenName(email("nobody"), "Nob"), false);
      assert.equal(await chosenNameOnRecord(email("nobody")), null);
      assert.equal(await nameOnRecord(email("nobody")), null);
    });
  });

  test("a failed sync keeps the last one and records why", async () => {
    configure();
    stubHibob(200, [person("1", "root", ""), person("3", "ae", "root", T("Account Executive"))]);
    assert.ok((await sync()).ok);
    stubHibob(500);
    const failed = await sync();
    assert.equal(!failed.ok && failed.error, "bad_response");
    assert.equal((await db.select().from(employees)).length, 2);
    assert.match((await run(failed.runId)).error ?? "", /HiBob answered 500/);

    stubHibob(401);
    const rejected = await sync();
    assert.equal(!rejected.ok && rejected.error, "rejected");
  });

  test("one sync at a time, unless the running one was cut off long ago", async () => {
    configure();
    stubHibob(200, [person("1", "root", "")]);
    const [running] = await db.insert(hibobSyncRuns).values({ trigger: "schedule" }).returning({ id: hibobSyncRuns.id });
    runIds.push(running!.id);

    const refused = await sync();
    assert.deepEqual(refused, { ok: false, runId: null, error: "already_running" });

    await db
      .update(hibobSyncRuns)
      .set({ startedAt: new Date(Date.now() - 11 * 60_000) })
      .where(eq(hibobSyncRuns.id, running!.id));
    const after = await sync();
    assert.ok(after.ok, JSON.stringify(after));
    const cutOff = await run(running!.id);
    assert.equal(cutOff.status, "failed");
    assert.match(cutOff.error ?? "", /Did not finish/);
  });

  test("names come from emails, and judges, staff, groups and contacts read them from the employee list", async () => {
    configure();
    const judge = email("jo.judge");
    const trainer = await scope.createUser("trainer", PERSONAS.trainingAdmin, email("ann.trainer"));
    const [camp] = await db
      .insert(bootcamps)
      .values({ startDate: "2031-03-03", btcDays: 3, status: "scheduled", createdBy: admin.id })
      .returning({ id: bootcamps.id });
    try {
      await db.insert(additionalStaff).values([
        { bootcampId: camp!.id, email: judge },
        { bootcampId: camp!.id, email: trainer.email },
      ]);
      const [session] = await db
        .insert(scheduleSessions)
        .values({ bootcampId: camp!.id, track: "btc", day: 1, start: 540, minutes: 60, kind: "breakout", name: "Demo" })
        .returning({ id: scheduleSessions.id });
      await db.insert(scheduleSessionStaff).values([
        { sessionId: session!.id, email: judge, leader: true },
        { sessionId: session!.id, email: trainer.email },
      ]);
      await db.insert(scheduleSessionGroups).values({
        sessionId: session!.id,
        email: email("sam.attendee"),
        instructorEmail: judge,
      });
      await db.insert(evalsSlackContacts).values({ email: judge });

      stubHibob(200, [
        { id: `${TEST_PREFIX}jo`, email: judge, fullName: "Josephine Mary Judge" },
        { id: `${TEST_PREFIX}ann`, email: trainer.email, fullName: "Ann Elizabeth Trainer" },
        {
          id: `${TEST_PREFIX}sam`,
          email: email("sam.attendee"),
          fullName: "Samuel Peter Attendee",
          work: { reportsTo: { email: judge, displayName: "Josephine Mary Judge" } },
        },
      ]);
      const synced = await sync();
      assert.ok(synced.ok, JSON.stringify(synced));

      const stored = await db
        .select({ email: employees.email, fullName: employees.fullName, reportsToName: employees.reportsToName })
        .from(employees);
      assert.deepEqual(
        stored.find((e) => e.email === email("sam.attendee")),
        {
          email: email("sam.attendee"),
          fullName: "Sam Attendee",
          reportsToName: "Jo Judge",
        },
      );
      const judges = await staffPicks(camp!.id);
      assert.deepEqual(judges.map((j) => j.fullName).sort(), ["Ann Trainer", "Jo Judge"]);
      const staff = (await getSession(camp!.id, session!.id))!.staff;
      // Anyone with an account goes by its name; anyone else as the employee list has them.
      assert.deepEqual(Object.fromEntries(staff.map((s) => [s.email, s.fullName])), {
        [judge]: "Jo Judge",
        [trainer.email]: "trainer",
      });
      const [contact] = (await listSlackContacts({ ...SLACK_CONTACT_LIST, q: judge, page: 1 })).rows;
      assert.equal(contact!.fullName, "Jo Judge");
    } finally {
      await db.delete(bootcamps).where(eq(bootcamps.id, camp!.id));
    }
  });

  test("the sync gives each org member a track, exempt where pinned so, and automatic hands them back to the rules", async () => {
    configure();
    // The sync walks down from the configured leader; put it back after.
    const key = EVALS_SETTINGS_KEYS.orgLeaderEmail;
    const [saved] = await db.select().from(evalsSettings).where(eq(evalsSettings.key, key));
    await db
      .insert(evalsSettings)
      .values({ key, value: email("root"), updatedBy: admin.id })
      .onConflictDoUpdate({ target: evalsSettings.key, set: { value: email("root") } });
    try {
      await addTitles(admin.id, "sales", [T("Track AE")]);
      await addTitles(admin.id, "engineer", [T("Track SE")]);
      await pinExempt(["t-btc", "t-int"]);
      await giveClasses([{ name: "t-int", btcDate: "2026-03-01" }]);
      stubHibob(200, [
        person("1", "root", ""),
        person("2", "t-ae", "root", T("Track AE")),
        person("3", "t-btc", "root", T("Track AE")),
        person("4", "t-int", "root", T("Track SE")),
        person("5", "t-out", "elsewhere", T("Track AE")),
      ]);
      assert.ok((await sync()).ok);
      const tracks = async () =>
        Object.fromEntries(
          (await db.select({ email: employees.email, track: employees.track }).from(employees)).map((e) => [
            e.email.split("@")[0],
            e.track,
          ]),
        );
      assert.deepEqual(await tracks(), {
        root: null,
        "t-ae": "sales",
        "t-btc": "exempt",
        "t-int": "exempt",
        "t-out": null,
      });

      // Exempt lasts through the next sync, and goes only when someone picks automatic.
      assert.ok((await sync()).ok);
      assert.equal((await tracks())["t-btc"], "exempt");
      assert.ok((await setTrack(admin.id, email("t-btc"), "automatic")).ok);
      assert.ok((await setTrack(admin.id, email("t-int"), "automatic")).ok);
      assert.deepEqual(await tracks(), {
        root: null,
        "t-ae": "sales",
        "t-btc": "sales",
        "t-int": "engineer",
        "t-out": null,
      });
    } finally {
      if (saved) await db.update(evalsSettings).set(saved).where(eq(evalsSettings.key, key));
      else await db.delete(evalsSettings).where(eq(evalsSettings.key, key));
    }
  });

  test("the sync stores each org member's management chain, from their manager up to the leader", async () => {
    configure();
    await withSettings({ orgLeaderEmail: email("root") }, async () => {
      stubHibob(200, [
        person("1", "ceo", ""),
        person("2", "root", "ceo"),
        person("3", "m-vp", "root"),
        person("4", "m-mgr", "m-vp"),
        person("5", "m-ic", "m-mgr"),
        person("6", "m-out", "ceo"),
      ]);
      assert.ok((await sync()).ok);
      const chains = Object.fromEntries(
        (await db.select({ email: employees.email, chain: employees.managementChain }).from(employees)).map((e) => [
          e.email.split("@")[0],
          e.chain,
        ]),
      );
      assert.deepEqual(chains, {
        ceo: null,
        root: null,
        "m-vp": email("root"),
        "m-mgr": [email("m-vp"), email("root")].join(";"),
        "m-ic": [email("m-mgr"), email("m-vp"), email("root")].join(";"),
        "m-out": null,
      });

      const { rows } = await listOrganizationMembers({ ...ORGANIZATION_LIST, q: email("m-ic"), page: 1 });
      assert.deepEqual(
        rows.map((m) => m.managementChain),
        [[email("m-mgr"), email("m-vp"), email("root")].join(";")],
      );
    });
  });

  test("the Cohort tab lists candidates by stage, and sorting an undecided title retracks everyone with it", async () => {
    configure();
    await withSettings({ orgLeaderEmail: email("root"), ...SHEET_CUTOFFS }, async () => {
      await addTitles(admin.id, "sales", [T("Cand AE")]);
      await giveClasses([
        { name: "c-int", btcDate: "2026-03-01" },
        { name: "c-done", btcDate: "2026-03-01", intDate: "2026-04-01" },
      ]);
      stubHibob(200, [
        person("1", "root", ""),
        person("2", "c-ae", "root", T("Cand AE")),
        person("3", "c-int", "root", T("Cand AE")),
        person("4", "c-done", "root", T("Cand AE")),
        person("5", "c-new1", "root", T("Cand  Mystery")),
        person("6", "c-new2", "root", T("cand mystery")),
        person("7", "c-odd", "root", T("Cand Odd")),
        person("8", "c-late", "root", T("Cand Late")),
        person("9", "c-out", "elsewhere", T("Cand Odd")),
        person("10", "c-blank", "root", ""),
      ]);
      assert.ok((await sync()).ok);

      const stage = async (s: CandidateStage) =>
        (
          await listCurrentCohort({ stage: s, track: null }, { ...CURRENT_COHORT_LIST, q: "", page: 1, sort: "email", dir: "asc" })
        ).rows.map((m) => [m.email.split("@")[0], m.track, m.btcDate]);
      assert.deepEqual(await stage("bootcamp"), [
        ["c-ae", "sales", null],
        ["c-blank", "undecided", null],
        ["c-late", "undecided", null],
        ["c-new1", "undecided", null],
        ["c-new2", "undecided", null],
        ["c-odd", "undecided", null],
      ]);
      assert.deepEqual(await stage("intermediate"), [["c-int", "sales", "2026-03-01"]]);
      assert.deepEqual((await currentCohortSummary()).counts, {
        bootcamp: { sales: 1, engineer: 0, other: 0, undecided: 5, deferred: 0 },
        intermediate: { sales: 1, engineer: 0, other: 0, undecided: 0, deferred: 0 },
      });

      // Engineer: the title goes on the list, and both spellings of it move at once.
      const sorted = await sortUndecidedTitle(admin.id, email("c-new1"), "engineer");
      assert.deepEqual(sorted, {
        ok: true,
        result: { title: T("Cand Mystery"), list: "engineer", added: true, retracked: 2 },
      });
      assert.equal((await myTitles("engineer")).find((t) => t.title === T("Cand Mystery"))?.addedBy, "admin");
      assert.deepEqual(await sortUndecidedTitle(admin.id, email("c-new2"), "sales"), {
        ok: false,
        error: "not_undecided",
      });

      // A title someone listed since the sync stays on its list.
      await addTitles(admin.id, "sales", [T("Cand Late")]);
      const late = await sortUndecidedTitle(admin.id, email("c-late"), "engineer");
      assert.ok(late.ok);
      assert.deepEqual([late.result.list, late.result.added], ["sales", false]);

      // Ignored takes them off the Cohort tab. No one outside the org can be sorted.
      assert.ok((await sortUndecidedTitle(admin.id, email("c-odd"), "ignored")).ok);
      assert.deepEqual(await sortUndecidedTitle(admin.id, email("c-out"), "ignored"), {
        ok: false,
        error: "not_found",
      });
      assert.deepEqual(await sortUndecidedTitle(admin.id, email("c-blank"), "sales"), { ok: false, error: "no_title" });

      assert.deepEqual(await stage("bootcamp"), [
        ["c-ae", "sales", null],
        ["c-blank", "undecided", null],
        ["c-late", "sales", null],
        ["c-new1", "engineer", null],
        ["c-new2", "engineer", null],
      ]);
      assert.deepEqual((await currentCohortSummary()).counts, {
        bootcamp: { sales: 2, engineer: 2, other: 0, undecided: 1, deferred: 0 },
        intermediate: { sales: 1, engineer: 0, other: 0, undecided: 0, deferred: 0 },
      });

      // Someone added by hand is marked Added, and no one else is; one RSVP leaves the rest unanswered.
      assert.ok((await addAttendee(admin.id, { email: email("c-out"), stage: "bootcamp", track: "sales" })).ok);
      await db.insert(intakeResponses).values({ form: "bootcamp", email: email("c-ae"), answers: { attend: "Yes" } });
      await register("bootcamp", email("c-ae"), false);
      const listed = async (s: CandidateStage) =>
        (await listCurrentCohort({ stage: s, track: null }, { ...CURRENT_COHORT_LIST, q: "", page: 1, sort: "email", dir: "asc" })).rows;
      const outsider = async (s: CandidateStage) => {
        const m = (await listed(s)).find((r) => r.email === email("c-out"));
        return m && [m.track, m.overridden, m.added];
      };
      assert.deepEqual(
        (await listed("bootcamp")).filter((m) => m.added).map((m) => m.email.split("@")[0]),
        ["c-out"],
      );
      // Added on Sales, they are pinned there as the track menu pins anyone.
      assert.deepEqual(await outsider("bootcamp"), ["sales", true, true]);
      assert.deepEqual((await currentCohortSummary()).unanswered.bootcamp, {
        sales: 2,
        engineer: 2,
        other: 0,
        undecided: 1,
        deferred: 0,
      });

      // The track menu sets them like anyone else, moving no title's list, and the rules give back the track they were added on.
      const toEngineer = await setTrack(admin.id, email("c-out"), "engineer");
      assert.ok(toEngineer.ok);
      assert.deepEqual([toEngineer.result.track, toEngineer.result.overridden, toEngineer.result.title], ["engineer", true, null]);
      assert.equal(
        (await myTitles("engineer")).some((t) => t.title === T("Cand Odd")),
        false,
      );
      assert.ok((await setTrack(admin.id, email("c-out"), "automatic")).ok);
      assert.deepEqual(await outsider("bootcamp"), ["sales", false, true]);

      // Attending Bootcamp moves them on to Intermediate, as it does anyone; attending Intermediate takes them out.
      await giveClasses([{ name: "c-out", btcDate: "2026-03-01" }]);
      assert.deepEqual(await outsider("bootcamp"), undefined);
      assert.deepEqual(await outsider("intermediate"), ["sales", false, true]);
      await giveClasses([{ name: "c-out", intDate: "2026-04-01" }]);
      assert.deepEqual(await outsider("intermediate"), undefined);

      // Taken off, they lose any pin with the addition.
      assert.ok((await addAttendee(admin.id, { email: email("c-blank"), stage: "bootcamp", track: "engineer" })).ok);
      assert.deepEqual((await removeAttendee(email("c-blank"))).removed, true);
      const [blank] = await db
        .select()
        .from(employees)
        .where(eq(employees.email, email("c-blank")));
      assert.deepEqual([blank.track, blank.trackPinned], [null, false]);
    });
  });

  test("the candidate cutoffs leave out the long-hired and the long-placed, until turned off", async () => {
    configure();
    await withSettings({ orgLeaderEmail: email("root"), ...SHEET_CUTOFFS }, async () => {
      await addTitles(admin.id, "sales", [T("Cut AE")]);
      await giveClasses([{ name: "k-int-old", btcDate: "2026-03-01" }]);
      const ae = T("Cut AE");
      stubHibob(200, [
        person("1", "root", ""),
        person("2", "k-new", "root", ae),
        person("3", "k-cutoff-day", "root", ae, { startDate: "2025-04-01" }),
        person("4", "k-hired-old", "root", ae, { startDate: "2025-03-31" }),
        person("5", "k-no-start", "root", ae, { startDate: null }),
        person("6", "k-placed-old", "root", ae, { activeEffectiveDate: "2026-01-01" }),
        person("7", "k-no-effective", "root", ae, { activeEffectiveDate: null }),
        person("8", "k-int-old", "root", ae, { startDate: "2024-01-08" }),
      ]);
      assert.ok((await sync()).ok);

      const listed = async () => {
        const rows = [];
        for (const s of ["bootcamp", "intermediate"] as const) {
          const page = await listCurrentCohort(
            { stage: s, track: null },
            { ...CURRENT_COHORT_LIST, q: "", page: 1, sort: "email", dir: "asc" },
          );
          rows.push(...page.rows.map((m) => `${s}:${m.email.split("@")[0]}`));
        }
        return rows;
      };
      // A blank start date passes, as it did in the Sheet; a blank active effective date does not.
      assert.deepEqual(await listed(), ["bootcamp:k-cutoff-day", "bootcamp:k-new", "bootcamp:k-no-start"]);
      assert.deepEqual((await currentCohortSummary()).cutoffs, SHEET_CUTOFFS);
      assert.deepEqual((await currentCohortSummary()).counts.bootcamp, { sales: 3, engineer: 0, other: 0, undecided: 0, deferred: 0 });

      // Saved empty, each is off; the next read sees it, with no sync between.
      await setCandidateCutoffs(admin.id, { startDateOnOrAfter: null });
      assert.deepEqual(await getCandidateCutoffs(), { startDateOnOrAfter: null, activeEffectiveDateAfter: "2026-01-01" });
      assert.deepEqual(await listed(), [
        "bootcamp:k-cutoff-day",
        "bootcamp:k-hired-old",
        "bootcamp:k-new",
        "bootcamp:k-no-start",
        "intermediate:k-int-old",
      ]);
      await setCandidateCutoffs(admin.id, { activeEffectiveDateAfter: null });
      assert.equal((await currentCohortSummary()).counts.bootcamp.sales, 6);

      // A later day moves the line.
      await setCandidateCutoffs(admin.id, { startDateOnOrAfter: "2025-06-02", activeEffectiveDateAfter: "2026-02-01" });
      assert.deepEqual(await listed(), ["bootcamp:k-new", "bootcamp:k-no-start"]);
    });
  });

  test("ignored titles come first, then anyone who started too close to the next bootcamp is deferred", async (t) => {
    if (await activeBootcamp()) return t.skip("another bootcamp is already active in this database");
    configure();
    await withSettings({ orgLeaderEmail: email("root"), ...SHEET_CUTOFFS, deferralDays: "14" }, async () => {
      await addTitles(admin.id, "sales", [T("Def AE")]);
      await addTitles(admin.id, "ignored", [T("Def Ignored")]);
      await pinExempt(["d-exempt"]);
      const made = await createBootcamp(admin.id, { startDate: "2026-11-02", btcDays: 5, intDays: null, status: "active" });
      assert.ok(made.ok);
      try {
        const ae = T("Def AE");
        stubHibob(200, [
          person("1", "root", ""),
          person("2", "d-early", "root", ae, { startDate: "2026-10-01" }),
          person("3", "d-edge", "root", ae, { startDate: "2026-10-19" }),
          person("4", "d-close", "root", ae, { startDate: "2026-10-20" }),
          person("5", "d-after", "root", ae, { startDate: "2026-11-05" }),
          person("6", "d-ignored", "root", T("Def Ignored"), { startDate: "2026-10-25" }),
          person("7", "d-mystery", "root", T("Def Mystery"), { startDate: "2026-10-25" }),
          person("8", "d-no-start", "root", ae, { startDate: null }),
          person("9", "d-exempt", "root", ae, { startDate: "2026-10-25" }),
          person("10", "d-out", "elsewhere", ae, { startDate: "2026-10-25" }),
        ]);
        assert.ok((await sync()).ok);
        const tracks = async () =>
          Object.fromEntries(
            (await db.select({ email: employees.email, track: employees.track }).from(employees))
              .filter((e) => e.email !== email("root"))
              .map((e) => [e.email.split("@")[0], e.track]),
          );
        // Fourteen days before is in time; thirteen, or after it starts, is not.
        assert.deepEqual(await tracks(), {
          "d-early": "sales",
          "d-edge": "sales",
          "d-close": "deferred",
          "d-after": "deferred",
          "d-ignored": "ignored",
          "d-mystery": "deferred",
          "d-no-start": "sales",
          "d-exempt": "exempt",
          "d-out": null,
        });

        const listed = async (filter: Parameters<typeof listCurrentCohort>[0]) =>
          (await listCurrentCohort(filter, { ...CURRENT_COHORT_LIST, q: "", page: 1, sort: "email", dir: "asc" })).rows.map(
            (m) => m.email.split("@")[0],
          );
        assert.deepEqual(await listed({ stage: null, track: "deferred" }), ["d-after", "d-close", "d-mystery"]);
        assert.deepEqual(await listed({ stage: "bootcamp", track: "sales" }), ["d-early", "d-edge", "d-no-start"]);
        assert.deepEqual(await listed({ stage: "intermediate", track: "sales" }), []);
        // Without a track the deferred are left out, and Show Deferred puts them back among everyone else.
        assert.deepEqual(await listed({ stage: null, track: null }), ["d-early", "d-edge", "d-no-start"]);
        assert.deepEqual(await listed({ stage: null, track: null, deferred: true }), [
          "d-after",
          "d-close",
          "d-early",
          "d-edge",
          "d-mystery",
          "d-no-start",
        ]);
        // A track picked still narrows to it alone.
        assert.deepEqual(await listed({ stage: null, track: "sales", deferred: true }), ["d-early", "d-edge", "d-no-start"]);
        const summary = await currentCohortSummary();
        assert.deepEqual(summary.counts.bootcamp, { sales: 3, engineer: 0, other: 0, undecided: 0, deferred: 3 });
        assert.deepEqual(summary.deferral, { days: 14, bootcampStart: "2026-11-02" });

        // Moving the bootcamp later puts the 10-20 and 10-25 starters in time for it.
        assert.deepEqual(await updateBootcamp(admin.id, made.ok ? made.id : "", { startDate: "2026-11-10" }), { ok: true });
        assert.deepEqual(await listed({ stage: null, track: "deferred" }), ["d-after"]);
        assert.deepEqual(await listed({ stage: null, track: "undecided" }), ["d-mystery"]);

        // A window of 0 turns deferral off, and the undecided title is undecided again.
        await setDeferralDays(admin.id, 0);
        assert.equal(await getDeferralDays(), 0);
        await retrackOrg();
        assert.deepEqual(await listed({ stage: null, track: "deferred" }), []);
        assert.deepEqual(await listed({ stage: null, track: "sales" }), ["d-after", "d-close", "d-early", "d-edge", "d-no-start"]);
      } finally {
        if (made.ok) await deleteBootcamp(made.id);
      }
    });
  });

  test("a list track moves the person's whole title, and the rest pin one person until handed back", async () => {
    configure();
    await withSettings({ orgLeaderEmail: email("root"), ...SHEET_CUTOFFS, deferralDays: "0" }, async () => {
      await addTitles(admin.id, "sales", [T("Hand AE")]);
      await addTitles(admin.id, "ignored", [T("Hand Ignored")]);
      await pinExempt(["h-exempt"]);
      const people = [
        person("1", "root", ""),
        person("2", "h-ae", "root", T("Hand AE")),
        person("3", "h-ae2", "root", T("Hand AE")),
        person("4", "h-ignored", "root", T("Hand Ignored")),
        person("5", "h-mystery", "root", T("Hand Mystery")),
        person("6", "h-mystery2", "root", `  ${T("hand  mystery")} `),
        person("7", "h-exempt", "root", T("Hand Mystery")),
        person("8", "h-blank", "root", ""),
        person("9", "h-out", "elsewhere", T("Hand Mystery")),
      ];
      stubHibob(200, people);
      assert.ok((await sync()).ok);
      const tracks = async () =>
        Object.fromEntries(
          (await db.select({ email: employees.email, track: employees.track, pinned: employees.trackPinned }).from(employees))
            // Earlier tests' people stay in the table, no longer active, after a sync.
            .filter((e) => e.email.startsWith("h-"))
            .map((e) => [e.email.split("@")[0], `${e.track ?? "undecided"}${e.pinned ? " (pinned)" : ""}`]),
        );
      const listOf = async (title: string) =>
        (
          await db
            .select({ list: evalsTitles.list })
            .from(evalsTitles)
            .where(eq(evalsTitles.title, T(title)))
        )[0]?.list;

      // An undecided title goes on the list, and everyone holding it follows; a pinned exempt stays.
      assert.deepEqual(await setTrack(admin.id, email("h-mystery"), "sales"), {
        ok: true,
        result: {
          email: email("h-mystery"),
          track: "sales",
          overridden: false,
          title: { title: T("Hand Mystery"), list: "sales", from: null },
          retracked: 2,
        },
      });
      assert.equal(await listOf("Hand Mystery"), "sales");

      // A title already on another list moves.
      const moved = await setTrack(admin.id, email("H-Mystery2"), "engineer");
      assert.ok(moved.ok);
      assert.deepEqual(moved.result.title, { title: T("Hand Mystery"), list: "engineer", from: "sales" });
      assert.equal(moved.result.retracked, 2);
      assert.equal(await listOf("Hand Mystery"), "engineer");

      // Picking a list for someone pinned exempt unpins them, and their title moves with them.
      const exempt = await setTrack(admin.id, email("h-exempt"), "sales");
      assert.ok(exempt.ok);
      assert.deepEqual(
        [exempt.result.track, exempt.result.overridden, exempt.result.title?.from, exempt.result.retracked],
        ["sales", false, "engineer", 3],
      );

      // A title on the list already moves nothing, and hands a pinned person back to it.
      assert.ok((await setTrack(admin.id, email("h-ae"), "deferred")).ok);
      assert.deepEqual(await setTrack(admin.id, email("h-ae"), "sales"), {
        ok: true,
        result: { email: email("h-ae"), track: "sales", overridden: false, title: null, retracked: 1 },
      });

      // Undecided, deferred and exempt pin one person; so does a list for someone with no title.
      assert.ok((await setTrack(admin.id, email("h-ae2"), "undecided")).ok);
      const blank = await setTrack(admin.id, email("h-blank"), "engineer");
      assert.ok(blank.ok);
      assert.deepEqual([blank.result.track, blank.result.overridden, blank.result.title], ["engineer", true, null]);
      assert.ok((await setTrack(admin.id, email("h-ignored"), "sales")).ok);
      assert.equal(await listOf("Hand Ignored"), "sales");
      assert.deepEqual(await setTrack(admin.id, email("h-out"), "sales"), { ok: false, error: "not_found" });

      const expected = {
        "h-ae": "sales",
        "h-ae2": "undecided (pinned)",
        "h-ignored": "sales",
        "h-mystery": "sales",
        "h-mystery2": "sales",
        "h-exempt": "sales",
        "h-blank": "engineer (pinned)",
        "h-out": "undecided",
      };
      assert.deepEqual(await tracks(), expected);
      // Every pin and every title move outlasts the sync.
      stubHibob(200, people);
      assert.ok((await sync()).ok);
      assert.deepEqual(await tracks(), expected);

      assert.ok((await setTrack(admin.id, email("h-ae2"), "automatic")).ok);
      assert.ok((await setTrack(admin.id, email("h-exempt"), "exempt")).ok);
      assert.equal((await tracks())["h-exempt"], "exempt (pinned)");
      assert.ok((await setTrack(admin.id, email("h-exempt"), "automatic")).ok);
      const after = await tracks();
      assert.deepEqual([after["h-ae2"], after["h-exempt"]], ["sales", "sales"]);
    });
  });

  test("a never-saved deferral window is the Sheet's 14 days", async () => {
    await withSettings({ deferralDays: "" }, async () => {
      await db.delete(evalsSettings).where(eq(evalsSettings.key, EVALS_SETTINGS_KEYS.deferralDays));
      assert.equal(await getDeferralDays(), DEFAULT_DEFERRAL_DAYS);
    });
  });

  test("a never-saved cutoff takes the Sheet's day", async () => {
    await withSettings({ startDateOnOrAfter: "" }, async () => {
      await db.delete(evalsSettings).where(eq(evalsSettings.key, EVALS_SETTINGS_KEYS.startDateOnOrAfter));
      assert.equal((await getCandidateCutoffs()).startDateOnOrAfter, DEFAULT_CANDIDATE_CUTOFFS.startDateOnOrAfter);
    });
  });
});

describe("bootcamps", () => {
  const made: string[] = [];
  after(async () => {
    if (made.length > 0) await db.delete(bootcamps).where(inArray(bootcamps.id, made));
  });

  async function create(input: Parameters<typeof createBootcamp>[1]) {
    const result = await createBootcamp(admin.id, input);
    if (result.ok) made.push(result.id);
    return result;
  }

  test("only one is active at a time, and the refusal names it", async (t) => {
    if (await activeBootcamp()) return t.skip("another bootcamp is already active in this database");

    const first = await create({ startDate: "2031-03-03", btcDays: 4, intDays: 3, status: "scheduled" });
    const second = await create({ startDate: "2031-06-02", btcDays: 5, intDays: null, status: "active" });
    assert.ok(first.ok && second.ok);
    const active = { id: second.id, startDate: "2031-06-02", btcDays: 5, intDays: null, btcStartDay: 1, intStartDay: 1 };
    assert.deepEqual(await activeBootcamp(), active);

    assert.deepEqual(await create({ startDate: "2031-09-01", btcDays: 4, intDays: 3, status: "active" }), {
      ok: false,
      error: "active_exists",
      active,
    });
    assert.deepEqual(await updateBootcamp(admin.id, first.id, { status: "active" }), {
      ok: false,
      error: "active_exists",
      active,
    });

    assert.deepEqual(await updateBootcamp(admin.id, second.id, { status: "scheduled" }), { ok: true });
    assert.deepEqual(await updateBootcamp(admin.id, first.id, { status: "active", intDays: null }), { ok: true });
    assert.deepEqual(await activeBootcamp(), {
      id: first.id,
      startDate: "2031-03-03",
      btcDays: 4,
      intDays: null,
      btcStartDay: 1,
      intStartDay: 1,
    });

    const listed = (await listBootcamps({ ...BOOTCAMP_LIST, q: "", page: 1 })).rows.filter((b) => made.includes(b.id));
    assert.deepEqual(
      listed.map((b) => [b.startDate, b.status, b.createdBy]),
      [
        ["2031-06-02", "scheduled", "admin"],
        ["2031-03-03", "active", "admin"],
      ],
    );
    // Leave none active, for the next test.
    assert.deepEqual(await updateBootcamp(admin.id, first.id, { status: "scheduled" }), { ok: true });
  });

  test("making one active completes the active one only when the save names it", async (t) => {
    if (await activeBootcamp()) return t.skip("another bootcamp is already active in this database");

    const first = await create({ startDate: "2032-03-01", btcDays: 4, intDays: 3, status: "active" });
    const second = await create({ startDate: "2032-06-07", btcDays: 4, intDays: 3, status: "scheduled" });
    assert.ok(first.ok && second.ok);

    // Naming a bootcamp that is not the active one is still refused.
    const refused = await updateBootcamp(admin.id, second.id, { status: "active", completeActive: second.id });
    assert.equal(refused.ok ? null : refused.error, "active_exists");

    assert.deepEqual(await updateBootcamp(admin.id, second.id, { status: "active", completeActive: first.id }), {
      ok: true,
    });
    const third = await create({
      startDate: "2032-09-06",
      btcDays: 4,
      intDays: null,
      status: "active",
      completeActive: second.id,
    });
    assert.ok(third.ok);

    const status = new Map((await listBootcamps({ ...BOOTCAMP_LIST, q: "", page: 1 })).rows.map((b) => [b.id, b.status]));
    assert.deepEqual([status.get(first.id), status.get(second.id), status.get(third.id)], ["complete", "complete", "active"]);
    assert.deepEqual(await updateBootcamp(admin.id, third.id, { status: "complete" }), { ok: true });
    assert.equal(await activeBootcamp(), null);
  });

  test("completing the active bootcamp hands everyone pinned to Deferred back to the rules", async (t) => {
    if (await activeBootcamp()) return t.skip("another bootcamp is already active in this database");

    const pins = { "u-deferred": "deferred", "u-deferred2": "deferred", "u-exempt": "exempt" } as const;
    for (const [key, track] of Object.entries(pins)) {
      await db.insert(employees).values({
        id: `${TEST_PREFIX}${key}`,
        email: email(key),
        fullName: `Pinned ${key}`,
        raw: {},
        trackPinned: true,
        trackOverride: track,
      });
    }
    const pinned = async () =>
      Object.fromEntries(
        (
          await db
            .select({ email: employees.email, pinned: employees.trackPinned, override: employees.trackOverride })
            .from(employees)
            .where(like(employees.id, `${TEST_PREFIX}u-%`))
        ).map((r) => [r.email.split("@")[0], r.pinned ? r.override : "automatic"]),
      );

    const first = await create({ startDate: "2033-03-07", btcDays: 4, intDays: 3, status: "active" });
    assert.ok(first.ok);
    // Moving it back to Scheduled completes nothing.
    assert.deepEqual(await updateBootcamp(admin.id, first.id, { status: "scheduled" }), { ok: true });
    assert.deepEqual(await updateBootcamp(admin.id, first.id, { status: "active" }), { ok: true });
    assert.deepEqual(await pinned(), pins);

    assert.deepEqual(await updateBootcamp(admin.id, first.id, { status: "complete" }), { ok: true });
    assert.deepEqual(await pinned(), { "u-deferred": "automatic", "u-deferred2": "automatic", "u-exempt": "exempt" });
    // Saving a bootcamp that is complete already unpins no one.
    await db
      .update(employees)
      .set({ trackPinned: true, trackOverride: "deferred" })
      .where(eq(employees.email, email("u-deferred")));
    assert.deepEqual(await updateBootcamp(admin.id, first.id, { status: "complete", btcDays: 5 }), { ok: true });
    assert.equal((await pinned())["u-deferred"], "deferred");

    // Completing it by making another active does the same.
    const second = await create({ startDate: "2033-06-06", btcDays: 4, intDays: 3, status: "active" });
    const third = await create({
      startDate: "2033-09-05",
      btcDays: 4,
      intDays: 3,
      status: "active",
      completeActive: second.ok ? second.id : "",
    });
    assert.ok(second.ok && third.ok);
    assert.equal((await pinned())["u-deferred"], "automatic");
    assert.deepEqual(await updateBootcamp(admin.id, third.id, { status: "scheduled" }), { ok: true });
  });

  test("judges are saved with the bootcamp, replaced as a set, and must be employees", async () => {
    for (const key of ["j-ana", "j-ben"]) {
      await db.insert(employees).values({ id: `${TEST_PREFIX}${key}`, email: email(key), fullName: `Judge ${key}`, raw: {} });
    }
    const made1 = await create({
      startDate: "2032-12-06",
      btcDays: 4,
      intDays: 3,
      status: "scheduled",
      staff: [` ${email("J-Ana").toUpperCase()}`, email("j-ana")],
    });
    assert.ok(made1.ok);
    const names = async () => (await getBootcamp(made1.id))!.staff.map((j) => [j.email, j.fullName]);
    assert.deepEqual(await names(), [[email("j-ana"), "Judge j-ana"]]);

    assert.deepEqual(await updateBootcamp(admin.id, made1.id, { staff: [email("j-ben")] }), { ok: true });
    assert.deepEqual(await names(), [[email("j-ben"), "Judge j-ben"]]);
    // Left out, they stay.
    assert.deepEqual(await updateBootcamp(admin.id, made1.id, { btcDays: 5 }), { ok: true });
    assert.deepEqual(await names(), [[email("j-ben"), "Judge j-ben"]]);

    assert.deepEqual(await updateBootcamp(admin.id, made1.id, { staff: [email("j-ben"), email("j-nobody")] }), {
      ok: false,
      error: "not_employee",
      email: email("j-nobody"),
    });
    assert.deepEqual(await updateBootcamp(admin.id, made1.id, { staff: ["not an email"] }), {
      ok: false,
      error: "invalid",
    });
    assert.deepEqual(await names(), [[email("j-ben"), "Judge j-ben"]]);

    assert.deepEqual(await updateBootcamp(admin.id, made1.id, { staff: [] }), { ok: true });
    assert.deepEqual(await names(), []);
  });

  test("a missing bootcamp is not found, and a removed one is gone", async () => {
    const missing = "00000000-0000-4000-8000-000000000000";
    assert.deepEqual(await updateBootcamp(admin.id, missing, { btcDays: 2 }), { ok: false, error: "not_found" });
    const made1 = await create({ startDate: "2031-12-01", btcDays: 4, intDays: 3, status: "scheduled" });
    assert.ok(made1.ok);
    assert.deepEqual(await deleteBootcamp(made1.id), { ok: true });
    assert.deepEqual(await deleteBootcamp(made1.id), { ok: false, error: "not_found" });
  });

  test("the form's values are checked", () => {
    const ok = { startDate: "2031-03-03", btcDays: 4, intDays: 3, status: "scheduled" };
    assert.ok(bootcampInputSchema.safeParse(ok).success);
    for (const bad of [
      { startDate: "2031-02-30" },
      { btcDays: 0 },
      { btcDays: 31 },
      { btcDays: 2.5 },
      { intDays: 0 },
      { status: "completed" },
      { judges: "a@b.co" },
      { completeActive: "not-a-uuid" },
    ]) {
      assert.equal(bootcampInputSchema.safeParse({ ...ok, ...bad }).success, false, JSON.stringify(bad));
    }
  });
});
