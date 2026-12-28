/**
 * Every role, against the production build, over HTTP.
 *
 * The unit and database suites prove the rules; this proves the rules are the
 * ones the pages and routes actually apply. `auth()` only works inside a Next
 * request, so the check each page and route makes can only be seen from the
 * outside: sign in as each persona (a session row plus its cookie — the same
 * thing Google sign-in leaves behind), ask for everything, and compare what
 * comes back with what the roles say should.
 *
 * Nothing here changes anything that matters. An allowed request is sent a
 * body its route rejects, or an id that does not exist, so passing the gate is
 * proven by getting past 401/403 and no further. The one route that would act
 * on anything real — restoring a backup — is only ever asked by people who
 * must be refused.
 *
 * Run it after `npm run build`: `npm run test:e2e`. It starts the standalone
 * server on port 3100 (E2E_PORT) against the scratch database, and stops it.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, isNotNull, sql } from "drizzle-orm";

import { db } from "@/db";
import { additionalStaff, users } from "@/db/schema";
import { mintToken, revokeToken } from "@/lib/api-tokens";
import { NAV_SECTIONS, canEditTour, visibleSections } from "@/lib/nav";
import {
  canAuditProjects,
  canContributeComponents,
  canCreateWorkshops,
  canAddUsers,
  canDeleteUsers,
  canImpersonate,
  canSearchTestAccounts,
  canManageBackups,
  canManageBootcampRecords,
  canManageEvalsSettings,
  canManageIris,
  canSeeIris,
  canSitIris,
  canManageLabGuides,
  canManageMimir,
  canRunMimirStudio,
  canManageTrainingSettings,
  canManageWorkshopSettings,
  canManageConnectors,
  canManageSignInDomains,
  canManageEnabledPages,
  canManageTimedJobs,
  canManageTestGroup,
  canManageUsers,
  canPublishComponents,
  canScoreAssessments,
  canSeeCurrentCohort,
  canManagePeopleSources,
  canSeeEvals,
  canSearchEmployees,
  canRefreshCanaryWire,
  canSeeBootcampRecords,
  canSeeCanaryWire,
  canSeeReporting,
  canSeeScheduler,
  canSeeAllWorkshops,
  canTakeIris,
  canUseEvals,
  canUseWorkshops,
  canUseTraining,
  canViewAuditTrail,
  canUseEvents,
  canCreateEvents,
  canManageEvents,
  canManageEventSettings,
  homePath,
  type Access,
} from "@/lib/roles";
import { EVALS_SETTINGS_TABS } from "@/app/(app)/evals-settings/tabs";
import { REPORTING_SETTINGS_TABS } from "@/app/(app)/reporting-settings/tabs";
import { MIMIR_TABS } from "@/app/(app)/coach-canary/tabs";
import { MIMIR_SETTINGS_TABS } from "@/app/(app)/coach-canary-settings/tabs";
import { SCHEDULER_SETTINGS_TABS } from "@/app/(app)/scheduler-settings/tabs";
import { EVENT_SETTINGS_TABS } from "@/app/(app)/event-settings/tabs";
import { LOGISTICS_SETTINGS_TABS } from "@/app/(app)/logistics-settings/tabs";
import { GAMES_TABS } from "@/app/(app)/games/tabs";
import { GAMES_SETTINGS_TABS } from "@/app/(app)/games-settings/tabs";
import { visibleActiveBootcampTabs } from "@/app/(app)/scheduler/active/tabs";
import { LOGISTICS_TABS } from "@/app/(app)/logistics/tabs";
import { EVALS_TABS } from "@/app/(app)/evals/tabs";
import { visibleReportingTabs } from "@/app/(app)/reporting/tabs";
import { visibleWorkshopSettingsTabs } from "@/app/(app)/workshop-settings/tabs";
import { visibleMySettingsTabs } from "@/app/(app)/me/tabs";
import { PERSONAS, PERSONA_NAMES, type Persona } from "../support/access";
import { createRun, createSession, readRoles, testScope, type TestUser } from "../support/seed";
import { E2E_BOOTSTRAP_EMAILS, startServer, type Server } from "./server";

const scope = testScope("e2e");

/** An id no row has, so an allowed request finds nothing to act on. */
const MISSING = "00000000-0000-4000-8000-000000000000";
const SIGNED_OUT = null;
type Who = Persona | typeof SIGNED_OUT;

let server: Server;
const people = {} as Record<Persona, TestUser>;
const cookies = {} as Record<Persona, string>;
const tokens = {} as Record<Persona, string>;
const ownRun = {} as Record<Persona, string>;
let aliceRun: string;
let alumnusId: string;
let assessmentId: string;
let bootcampId: string;

before(async () => {
  await scope.setUp();
  server = await startServer(process.env.DATABASE_URL!);

  const alice = await scope.createUser("alice", PERSONAS.operator);
  aliceRun = await createRun(alice.id, "Alice's workshop");
  alumnusId = await scope.createAlumnus(alice.id, "alumnus");
  assessmentId = await scope.createAssessment(alice.id, "e2e assessment");
  // The scoring pages need an active bootcamp.
  bootcampId = await scope.activeBootcamp(alice.id);
  for (const p of PERSONA_NAMES) {
    people[p] = await scope.createUser(p, PERSONAS[p]);
    cookies[p] = await createSession(people[p].id);
    const minted = await mintToken(people[p].id, "e2e matrix");
    assert.ok(minted.ok);
    tokens[p] = minted.token.token;
    ownRun[p] = await createRun(people[p].id, `${p}'s workshop`);
  }
});

after(async () => {
  await server?.stop();
  await scope.tearDown();
});

type Sent = { status: number; location: string | null; body: string };

async function send(who: Who | { cookie?: string; bearer?: string }, method: string, path: string, body?: unknown): Promise<Sent> {
  const headers: Record<string, string> = {};
  const as = typeof who === "string" ? { cookie: cookies[who] } : (who ?? {});
  if (as.cookie) headers.cookie = `authjs.session-token=${as.cookie}`;
  if (as.bearer) headers.authorization = `Bearer ${as.bearer}`;

  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers["content-type"] = "application/json";
  }

  const res = await fetch(`${server.baseUrl}${path}`, {
    method,
    headers,
    body: payload,
    redirect: "manual",
  });
  const location = res.headers.get("location");
  return {
    status: res.status,
    location: location && new URL(location, server.baseUrl).pathname,
    body: await res.text(),
  };
}

const label = (who: Who) => who ?? "signed out";
const isRedirect = (s: number) => s === 303 || s === 307 || s === 308;

// ─── Pages ──────────────────────────────────────────────────────────────────

/** What a page should do for someone: render, not exist, or send them on. */
type PageOutcome = 200 | 404 | { to: string };

function describeOutcome(o: PageOutcome) {
  return typeof o === "number" ? String(o) : `→ ${o.to}`;
}

function outcomeOf(sent: Sent): PageOutcome | string {
  if (sent.status === 200 || sent.status === 404) return sent.status;
  if (isRedirect(sent.status) && sent.location) return { to: sent.location };
  return `status ${sent.status}`;
}

const gated =
  (can: (a: Access) => boolean): ((a: Access) => PageOutcome) =>
  (a) =>
    can(a) ? 200 : 404;

type PageCase = {
  path: () => string;
  /** How a signed-in persona is treated. */
  expect: (a: Access) => PageOutcome;
  /** Pages outside the signed-in shell answer signed-out visitors themselves. */
  signedOut?: PageOutcome;
};

const PAGES: Record<string, PageCase> = {
  "/": { path: () => "/", expect: () => ({ to: "/welcome" }), signedOut: 200 },
  "/workshops": {
    path: () => "/workshops",
    expect: (a) => (canUseWorkshops(a) ? 200 : { to: homePath(a) }),
  },
  "/runs/<own event>": { path: () => "/runs/:own", expect: gated(canUseWorkshops) },
  "/runs/<someone else's>": { path: () => `/runs/${aliceRun}`, expect: gated(canSeeAllWorkshops) },
  "/scheduler": { path: () => "/scheduler", expect: gated(canSeeScheduler) },
  // The seeded bootcamp is the active one, which opens on its own tabs.
  "/scheduler/<a bootcamp>": {
    path: () => `/scheduler/${bootcampId}`,
    expect: (a) => (canSeeScheduler(a) ? { to: "/scheduler/active" } : 404),
  },
  "/scheduler/active": {
    path: () => "/scheduler/active",
    expect: (a) => (canSeeScheduler(a) ? { to: visibleActiveBootcampTabs(a)[0]!.href } : 404),
  },
  "/scheduler/active/schedule": { path: () => "/scheduler/active/schedule", expect: gated(canSeeScheduler) },
  "/scheduler/<a bootcamp>/print": { path: () => `/scheduler/${bootcampId}/print?day=1`, expect: gated(canSeeScheduler) },
  "/scheduler/<a bootcamp>/print?track": { path: () => `/scheduler/${bootcampId}/print?track=btc`, expect: gated(canSeeScheduler) },
  "/scheduler/<unknown>/print": { path: () => `/scheduler/${MISSING}/print`, expect: () => 404 },
  "/scheduler/<unknown>": { path: () => `/scheduler/${MISSING}`, expect: () => 404 },
  "/scheduler/<not an id>": { path: () => "/scheduler/nonsense", expect: () => 404 },
  "/scheduler/active/survey-results": { path: () => "/scheduler/active/survey-results", expect: gated(canUseTraining) },
  "/scheduler/active/survey-results/<unknown>": { path: () => `/scheduler/active/survey-results/${MISSING}`, expect: () => 404 },
  "/scheduler/active/survey-results/superlatives/<unknown>": {
    path: () => `/scheduler/active/survey-results/superlatives/${MISSING}`,
    expect: () => 404,
  },
  "/events": { path: () => "/events", expect: gated(canUseEvents) },
  "/events?past": { path: () => "/events?past=1", expect: gated(canUseEvents) },
  // An event someone cannot open is not there, whoever they are.
  "/events/<unknown>": { path: () => `/events/${MISSING}`, expect: () => 404 },
  "/events/<unknown>/schedule": { path: () => `/events/${MISSING}/schedule`, expect: () => 404 },
  "/events/<unknown>/roster": { path: () => `/events/${MISSING}/roster`, expect: () => 404 },
  "/events/<unknown>/summary": { path: () => `/events/${MISSING}/summary`, expect: () => 404 },
  "/events/<unknown>/forms": { path: () => `/events/${MISSING}/forms`, expect: () => 404 },
  "/events/<unknown>/forms/rsvp": { path: () => `/events/${MISSING}/forms/rsvp`, expect: () => 404 },
  "/events/<unknown>/responses": { path: () => `/events/${MISSING}/responses`, expect: () => 404 },
  "/events/<unknown>/responses/rsvp": { path: () => `/events/${MISSING}/responses/rsvp`, expect: () => 404 },
  "/events/<unknown>/responses/survey": { path: () => `/events/${MISSING}/responses/survey`, expect: () => 404 },
  "/events/<unknown>/print": { path: () => `/events/${MISSING}/print`, expect: () => 404 },
  "/events/<unknown>/custom": { path: () => `/events/${MISSING}/custom`, expect: () => 404 },
  "/events/<unknown>/slack": { path: () => `/events/${MISSING}/slack`, expect: () => 404 },
  "/events/<unknown>/forms/superlatives": { path: () => `/events/${MISSING}/forms/superlatives`, expect: () => 404 },
  "/events/<unknown>/meetings": { path: () => `/events/${MISSING}/meetings`, expect: () => 404 },
  "/events/<unknown>/meetings/<unknown>": { path: () => `/events/${MISSING}/meetings/${MISSING}`, expect: () => 404 },
  "/events/<unknown>/slack/<unknown>": { path: () => `/events/${MISSING}/slack/${MISSING}`, expect: () => 404 },
  "/events/<unknown>/responses/survey/<unknown>": { path: () => `/events/${MISSING}/responses/survey/${MISSING}`, expect: () => 404 },
  "/events/<unknown>/responses/survey/superlatives/<unknown>": {
    path: () => `/events/${MISSING}/responses/survey/superlatives/${MISSING}`,
    expect: () => 404,
  },
  "/events/<not an id>": { path: () => "/events/nonsense", expect: () => 404 },
  "/event-settings": {
    path: () => "/event-settings",
    expect: (a) => (canManageEventSettings(a) ? { to: EVENT_SETTINGS_TABS[0]!.href } : 404),
  },
  "/event-settings/rsvp-templates": { path: () => "/event-settings/rsvp-templates", expect: gated(canManageEventSettings) },
  "/event-settings/rsvp-templates/new": { path: () => "/event-settings/rsvp-templates/new", expect: gated(canManageEventSettings) },
  "/event-settings/rsvp-templates/<unknown>": { path: () => `/event-settings/rsvp-templates/${MISSING}`, expect: () => 404 },
  "/event-settings/rules": { path: () => "/event-settings/rules", expect: gated(canManageEventSettings) },
  "/event-settings/rules/new": { path: () => "/event-settings/rules/new", expect: gated(canManageEventSettings) },
  "/event-settings/rules/<unknown>": { path: () => `/event-settings/rules/${MISSING}`, expect: () => 404 },
  "/event-settings/session-types": { path: () => "/event-settings/session-types", expect: gated(canManageEventSettings) },
  // Anyone signed in is told whether an RSVP is theirs.
  "/rsvp/<unknown>": { path: () => `/rsvp/${MISSING}`, expect: () => 200 },
  "/leader-choice/<unknown>": { path: () => `/leader-choice/${MISSING}`, expect: () => 200 },
  "/team-details/<unknown>": { path: () => `/team-details/${MISSING}`, expect: () => 200 },
  "/scheduler-settings": {
    path: () => "/scheduler-settings",
    expect: (a) => (canManageTrainingSettings(a) ? { to: SCHEDULER_SETTINGS_TABS[0]!.href } : 404),
  },
  "/scheduler-settings/facilities": {
    path: () => "/scheduler-settings/facilities",
    expect: gated(canManageTrainingSettings),
  },
  "/scheduler-settings/session-types": {
    path: () => "/scheduler-settings/session-types",
    expect: gated(canManageTrainingSettings),
  },
  "/scheduler/active/cohort": { path: () => "/scheduler/active/cohort", expect: gated(canSeeCurrentCohort) },
  // Show Deferred is Training's: anyone else who opens the tab with it asked for gets the list without them.
  "/scheduler/active/cohort?deferred=show": {
    path: () => "/scheduler/active/cohort?deferred=show",
    expect: gated(canSeeCurrentCohort),
  },
  "/cohorts/name-cards": { path: () => "/cohorts/name-cards", expect: gated(canUseTraining) },
  "/logistics": {
    path: () => "/logistics",
    expect: (a) => (canUseTraining(a) ? { to: LOGISTICS_TABS[0]!.href } : 404),
  },
  "/logistics/exempt": { path: () => "/logistics/exempt?q=x&sort=stage", expect: gated(canUseTraining) },
  "/logistics/dietary": { path: () => "/logistics/dietary", expect: gated(canUseTraining) },
  "/logistics/guest-judges": {
    path: () => "/logistics/guest-judges?q=x&sort=sessions&leaders.sort=tenure&leaders.group=se&leaders.page=2",
    expect: gated(canUseTraining),
  },
  "/logistics/food-orders": { path: () => "/logistics/food-orders?q=x&sort=vendor", expect: gated(canUseTraining) },
  "/recordings": { path: () => "/recordings?q=x&sort=contributor", expect: gated(canUseTraining) },
  "/games": { path: () => "/games", expect: (a) => (canManageTrainingSettings(a) ? { to: GAMES_TABS[0]!.href } : 404) },
  "/games/guess-who": { path: () => "/games/guess-who", expect: gated(canManageTrainingSettings) },
  "/games-settings": {
    path: () => "/games-settings",
    expect: (a) => (canManageTrainingSettings(a) ? { to: GAMES_SETTINGS_TABS[0]!.href } : 404),
  },
  "/games-settings/guess-who": { path: () => "/games-settings/guess-who", expect: gated(canManageTrainingSettings) },
  "/guess-who": { path: () => "/guess-who", expect: () => 200, signedOut: 200 },
  "/recordings/<unknown>": { path: () => `/recordings/${MISSING}`, expect: () => 404 },
  "/presentations": { path: () => "/presentations?q=x&sort=slides", expect: gated(canUseTraining) },
  "/presentations/<unknown>": { path: () => `/presentations/${MISSING}`, expect: () => 404 },
  "/presentations/<unknown>/notes": { path: () => `/presentations/${MISSING}/notes`, expect: () => 404 },
  "/presentations/<unknown>/pages/<unknown>": { path: () => `/presentations/${MISSING}/pages/${MISSING}`, expect: () => 404 },
  "/logistics/food-orders/print": { path: () => "/logistics/food-orders/print", expect: gated(canUseTraining) },
  "/logistics/food-orders/print?<unknown>": { path: () => `/logistics/food-orders/print?id=${MISSING}`, expect: () => 404 },
  "/logistics-settings": {
    path: () => "/logistics-settings",
    expect: (a) => (canManageTrainingSettings(a) ? { to: LOGISTICS_SETTINGS_TABS[0]!.href } : 404),
  },
  "/logistics-settings/pre-bootcamp": { path: () => "/logistics-settings/pre-bootcamp", expect: gated(canManageTrainingSettings) },
  "/logistics-settings/pre-intermediate": { path: () => "/logistics-settings/pre-intermediate", expect: gated(canManageTrainingSettings) },
  "/logistics-settings/responses": { path: () => "/logistics-settings/responses", expect: gated(canManageTrainingSettings) },
  "/scheduler/active/superlatives": { path: () => "/scheduler/active/superlatives", expect: gated(canSeeScheduler) },
  "/logistics-settings/responses?all": {
    path: () => "/logistics-settings/responses?form=all&q=x",
    expect: gated(canManageTrainingSettings),
  },
  "/logistics-settings/responses?filtered": {
    path: () => "/logistics-settings/responses?form=intermediate&question=dietary&answer=Yes&q=x",
    expect: gated(canManageTrainingSettings),
  },
  "/logistics/dietary?searched": {
    path: () => "/logistics/dietary?stage=intermediate&q=x&criticalOther.sort=name&other.sort=email&unregistered.sort=email",
    expect: gated(canUseTraining),
  },
  "/admin-settings/val-channels": { path: () => "/admin-settings/val-channels", expect: gated(canManageSignInDomains) },
  "/admin-settings/val-channels?searched": {
    path: () => "/admin-settings/val-channels?q=x&sort=note&dir=desc",
    expect: gated(canManageSignInDomains),
  },
  "/admin-settings/hibob": { path: () => "/admin-settings/hibob", expect: gated(canManagePeopleSources) },
  "/admin-settings/employees": {
    path: () => "/admin-settings/employees",
    expect: gated(canManagePeopleSources),
  },
  "/admin-settings/workday": { path: () => "/admin-settings/workday", expect: gated(canManagePeopleSources) },
  "/admin-settings/workday-employees": {
    path: () => "/admin-settings/workday-employees",
    expect: gated(canManagePeopleSources),
  },
  "/admin-settings/automation": {
    path: () => "/admin-settings/automation",
    expect: gated(canManagePeopleSources),
  },
  "/admin-settings/organization": {
    path: () => "/admin-settings/organization",
    expect: gated(canManagePeopleSources),
  },
  "/scheduler/active/slack/bootcamp-contacts": {
    path: () => "/scheduler/active/slack/bootcamp-contacts",
    expect: gated(canManageTrainingSettings),
  },
  "/scheduler/active/slack/engineer-contacts": {
    path: () => "/scheduler/active/slack/engineer-contacts",
    expect: gated(canManageTrainingSettings),
  },
  "/scheduler/active/meetings": {
    path: () => "/scheduler/active/meetings",
    expect: (a) => (canManageTrainingSettings(a) ? { to: "/scheduler/active/meetings/configuration" } : 404),
  },
  "/scheduler/active/meetings/configuration": {
    path: () => "/scheduler/active/meetings/configuration",
    expect: gated(canManageTrainingSettings),
  },
  "/scheduler/active/meetings/history": { path: () => "/scheduler/active/meetings/history", expect: gated(canManageTrainingSettings) },
  "/scheduler/active/meetings/<unknown>": { path: () => `/scheduler/active/meetings/${MISSING}`, expect: () => 404 },
  "/scheduler/active/slack": {
    path: () => "/scheduler/active/slack",
    expect: (a) => (canManageTrainingSettings(a) ? { to: "/scheduler/active/slack/configuration" } : 404),
  },
  "/scheduler/active/slack/configuration": {
    path: () => "/scheduler/active/slack/configuration",
    expect: gated(canManageTrainingSettings),
  },
  "/scheduler/active/slack/history": { path: () => "/scheduler/active/slack/history", expect: gated(canManageTrainingSettings) },
  "/scheduler/active/slack/<unknown>": { path: () => `/scheduler/active/slack/${MISSING}`, expect: () => 404 },
  "/evals": {
    path: () => "/evals",
    expect: (a) => (canSeeEvals(a) ? { to: EVALS_TABS[0]!.href } : 404),
  },
  "/evals/bootcamp": { path: () => "/evals/bootcamp", expect: gated(canSeeEvals) },
  "/evals/intermediate": { path: () => "/evals/intermediate", expect: gated(canSeeEvals) },
  "/evals/<unknown stage>": { path: () => "/evals/nonsense", expect: () => 404 },
  "/evals/bootcamp/<an assessment>": {
    path: () => `/evals/bootcamp/${assessmentId}`,
    expect: gated(canSeeEvals),
  },
  "/evals/intermediate/<a bootcamp assessment>": {
    path: () => `/evals/intermediate/${assessmentId}`,
    expect: () => 404,
  },
  "/evals/bootcamp/<an assessment>/<not an attendee>": {
    path: () => `/evals/bootcamp/${assessmentId}/0`,
    expect: () => 404,
  },
  "/diagnostic": {
    path: () => "/diagnostic",
    expect: (a) => (canSeeIris(a) ? { to: "/diagnostic/tests" } : 404),
  },
  // An administrator who is not a Participant opens it too, to be told none are assigned.
  "/diagnostic/tests": { path: () => "/diagnostic/tests", expect: gated(canSeeIris) },
  "/diagnostic/tests/<a subject>": { path: () => "/diagnostic/tests/sdlc", expect: gated(canTakeIris) },
  // The preview moved to Diagnostic Settings; the tests themselves stay a Participant's alone.
  "/diagnostic/tests/<a subject>?mode=preview": {
    path: () => "/diagnostic/tests/sdlc?mode=preview",
    expect: gated(canTakeIris),
  },
  "/diagnostic/tests/<unknown>": { path: () => "/diagnostic/tests/nonsense", expect: () => 404 },
  "/diagnostic-settings": {
    path: () => "/diagnostic-settings",
    expect: (a) => (canManageIris(a) ? { to: "/diagnostic-settings/participants" } : 404),
  },
  "/diagnostic-settings/participants": { path: () => "/diagnostic-settings/participants", expect: gated(canManageIris) },
  "/diagnostic-settings/records": { path: () => "/diagnostic-settings/records", expect: gated(canManageIris) },
  "/diagnostic-settings/records?view=charts": {
    path: () => "/diagnostic-settings/records?view=charts&q=e2e",
    expect: gated(canManageIris),
  },
  "/diagnostic-settings/records?person=<a person>": {
    path: () => `/diagnostic-settings/records?person=${people.participant.id}`,
    expect: gated(canManageIris),
  },
  "/diagnostic-settings/records?person=<unknown>": {
    path: () => `/diagnostic-settings/records?person=${MISSING}`,
    expect: gated(canManageIris),
  },
  "/diagnostic-settings/feedback": { path: () => "/diagnostic-settings/feedback", expect: gated(canManageIris) },
  "/diagnostic-settings/grades": { path: () => "/diagnostic-settings/grades", expect: gated(canManageIris) },
  "/diagnostic-settings/questions": { path: () => "/diagnostic-settings/questions", expect: gated(canManageIris) },
  "/diagnostic-settings/questions?subject": {
    path: () => "/diagnostic-settings/questions?subject=champion&level=3&status=draft",
    expect: gated(canManageIris),
  },
  "/diagnostic-settings/automation": { path: () => "/diagnostic-settings/automation", expect: gated(canManageIris) },
  "/diagnostic-settings/slack": { path: () => "/diagnostic-settings/slack", expect: gated(canManageIris) },
  "/diagnostic-settings/slack/<unknown run>": { path: () => `/diagnostic-settings/slack/${MISSING}`, expect: () => 404 },
  "/diagnostic-settings/preview/<a subject>": { path: () => "/diagnostic-settings/preview/sdlc", expect: gated(canManageIris) },
  "/diagnostic-settings/preview/<unknown>": { path: () => "/diagnostic-settings/preview/nonsense", expect: () => 404 },
  "/reporting": {
    path: () => "/reporting",
    expect: (a) => (canSeeReporting(a) ? { to: visibleReportingTabs(a)[0]!.href } : 404),
  },
  "/reporting/canary-wire": { path: () => "/reporting/canary-wire", expect: gated(canSeeCanaryWire) },
  "/reporting/bootcamp": { path: () => "/reporting/bootcamp", expect: gated(canSeeBootcampRecords) },
  "/reporting-settings": {
    path: () => "/reporting-settings",
    expect: (a) => (canManageBootcampRecords(a) ? { to: REPORTING_SETTINGS_TABS[0]!.href } : 404),
  },
  "/reporting-settings/feedback": { path: () => "/reporting-settings/feedback", expect: gated(canManageBootcampRecords) },
  "/reporting-settings/feedback/<unknown>": { path: () => `/reporting-settings/feedback/${MISSING}`, expect: () => 404 },
  "/reporting-settings/canary-wire": { path: () => "/reporting-settings/canary-wire", expect: gated(canManageBootcampRecords) },
  "/reporting-settings/live-sessions": { path: () => "/reporting-settings/live-sessions", expect: gated(canManageBootcampRecords) },
  "/reporting/bootcamp?searched": {
    path: () => "/reporting/bootcamp?status=active&q=x&sort=averageScore&cohort.sort=stage&cohort.stage=intermediate&cohort.page=2",
    expect: gated(canSeeBootcampRecords),
  },
  // No persona is in the employee list, so the record is in nobody's org; only Assessments sees it.
  "/reporting/bootcamp/<a record>": {
    path: () => `/reporting/bootcamp/${alumnusId}`,
    expect: gated(canUseEvals),
  },
  "/reporting/bootcamp/<unknown>": {
    path: () => `/reporting/bootcamp/${MISSING}`,
    expect: () => 404,
  },
  "/coach-canary": { path: () => "/coach-canary", expect: () => ({ to: MIMIR_TABS[0]!.href }) },
  "/coach-canary/chat": { path: () => "/coach-canary/chat", expect: () => 200 },
  "/coach-canary/map": { path: () => "/coach-canary/map", expect: () => 200 },
  "/coach-canary/map?play=<unknown>": { path: () => `/coach-canary/map?play=${MISSING}`, expect: () => 200 },
  "/coach-canary/videos": { path: () => "/coach-canary/videos", expect: () => 200 },
  "/coach-canary/code-lab": { path: () => "/coach-canary/code-lab", expect: () => 200 },
  "/coach-canary-settings": {
    path: () => "/coach-canary-settings",
    expect: (a) => (canManageMimir(a) ? { to: MIMIR_SETTINGS_TABS[0]!.href } : 404),
  },
  "/coach-canary-settings/reporting": {
    path: () => "/coach-canary-settings/reporting?sort=slides&dir=desc",
    expect: gated(canManageMimir),
  },
  "/coach-canary-settings/map": { path: () => "/coach-canary-settings/map", expect: gated(canManageMimir) },
  "/coach-canary-settings/map-editor": { path: () => "/coach-canary-settings/map-editor", expect: gated(canManageMimir) },
  "/coach-canary-settings/coaching": { path: () => "/coach-canary-settings/coaching", expect: gated(canManageMimir) },
  "/coach-canary-settings/feedback": { path: () => "/coach-canary-settings/feedback", expect: gated(canManageMimir) },
  "/evals-settings": {
    path: () => "/evals-settings",
    expect: (a) => (canManageEvalsSettings(a) ? { to: EVALS_SETTINGS_TABS[0]!.href } : 404),
  },
  "/evals-settings/assessments": {
    path: () => "/evals-settings/assessments",
    expect: gated(canManageEvalsSettings),
  },
  "/evals-settings/assessments/new": {
    path: () => "/evals-settings/assessments/new",
    expect: gated(canManageEvalsSettings),
  },
  "/evals-settings/assessments/<one>": {
    path: () => `/evals-settings/assessments/${assessmentId}`,
    expect: gated(canManageEvalsSettings),
  },
  "/evals-settings/assessments/<unknown>": {
    path: () => `/evals-settings/assessments/${MISSING}`,
    expect: () => 404,
  },
  "/evals-settings/participation": {
    path: () => "/evals-settings/participation",
    expect: gated(canManageEvalsSettings),
  },
  "/evals-settings/slack-contacts": {
    path: () => "/evals-settings/slack-contacts",
    expect: gated(canManageEvalsSettings),
  },
  "/evals-settings/google-meetings": {
    path: () => "/evals-settings/google-meetings",
    expect: gated(canManageEvalsSettings),
  },
  "/evals-settings/google-meetings?view=runs": {
    path: () => "/evals-settings/google-meetings?view=runs",
    expect: gated(canManageEvalsSettings),
  },
  "/evals-settings/google-meetings/runs/<unknown>": {
    path: () => `/evals-settings/google-meetings/runs/${MISSING}`,
    expect: () => 404,
  },
  // Everyone's front door, whatever else they can reach.
  "/welcome": {
    path: () => "/welcome",
    expect: () => 200,
  },
  "/users": { path: () => "/users", expect: gated(canManageUsers) },
  "/invite/<unknown>": { path: () => `/invite/${"A".repeat(32)}`, expect: () => 200 },
  "/backups": { path: () => "/backups", expect: gated(canManageBackups) },
  "/cloud-status": { path: () => "/cloud-status", expect: gated(canAuditProjects) },
  "/admin-settings": {
    path: () => "/admin-settings",
    expect: (a) => (canManageSignInDomains(a) ? { to: "/admin-settings/domains" } : 404),
  },
  "/admin-settings/domains": { path: () => "/admin-settings/domains", expect: gated(canManageSignInDomains) },
  "/admin-settings/connectors": { path: () => "/admin-settings/connectors", expect: gated(canManageConnectors) },
  "/audit": { path: () => "/audit", expect: gated(canViewAuditTrail) },
  "/audit?q=nothing&sort=actor&page=2": {
    path: () => "/audit?q=nothing&sort=actor&page=2",
    expect: gated(canViewAuditTrail),
  },
  "/workshop-settings": {
    path: () => "/workshop-settings",
    expect: (a) => (canManageWorkshopSettings(a) ? { to: visibleWorkshopSettingsTabs(a)[0]!.href } : 404),
  },
  "/workshop-settings/org-secrets": { path: () => "/workshop-settings/org-secrets", expect: gated(canManageWorkshopSettings) },
  "/workshop-settings/templates": { path: () => "/workshop-settings/templates", expect: gated(canManageWorkshopSettings) },
  "/workshop-settings/repos": { path: () => "/workshop-settings/repos", expect: gated(canManageWorkshopSettings) },
  "/workshop-settings/flags": { path: () => "/workshop-settings/flags", expect: gated(canManageWorkshopSettings) },
  "/contribute": {
    path: () => "/contribute",
    expect: (a) => (canUseWorkshops(a) ? { to: "/contribute/capture" } : 404),
  },
  "/contribute/capture": { path: () => "/contribute/capture", expect: gated(canUseWorkshops) },
  "/contribute/my-content": { path: () => "/contribute/my-content", expect: gated(canUseWorkshops) },
  // Someone else's capture, or none, is not found.
  "/contribute/<unknown>": { path: () => `/contribute/${MISSING}`, expect: () => 404 },
  "/contribute-settings": {
    path: () => "/contribute-settings",
    expect: (a) => (canManageWorkshopSettings(a) ? { to: "/contribute-settings/recommendations" } : 404),
  },
  "/contribute-settings/recommendations": { path: () => "/contribute-settings/recommendations", expect: gated(canManageWorkshopSettings) },
  "/admin-settings/timed-jobs": { path: () => "/admin-settings/timed-jobs", expect: gated(canManageTimedJobs) },
  "/admin-settings/enabled-pages": { path: () => "/admin-settings/enabled-pages", expect: gated(canManageEnabledPages) },
  "/me": { path: () => "/me", expect: (a) => ({ to: visibleMySettingsTabs(a)[0]!.href }) },
  "/me/tokens": { path: () => "/me/tokens", expect: gated(canUseWorkshops) },
  "/me/org-secrets": { path: () => "/me/org-secrets", expect: gated(canUseWorkshops) },
  "/me/flags": { path: () => "/me/flags", expect: gated(canUseWorkshops) },
  "/me/templates": { path: () => "/me/templates", expect: gated(canUseWorkshops) },
  "/me/preferences": { path: () => "/me/preferences", expect: () => 200 },
  "/me/check-pc": { path: () => "/me/check-pc", expect: () => 200 },
  "/me/api-tokens": { path: () => "/me/api-tokens", expect: () => 200 },
  "/inbox": { path: () => "/inbox", expect: () => 200 },
  "/labs": { path: () => "/labs", expect: () => 200, signedOut: 200 },
  "/frame-signin": { path: () => "/frame-signin", expect: () => 200, signedOut: 200 },
  // Any signed-in account: someone outside the current cohort is told it is not theirs.
  "/intake": { path: () => "/intake", expect: () => 200 },
  "/intake/registration": { path: () => "/intake/registration", expect: () => 200 },
  "/intake/registration?preview": { path: () => "/intake/registration?preview=bootcamp", expect: () => 200 },
  // The old preview link now lives under /intake/registration, its query carried along (the matrix compares paths).
  "/intake?preview": { path: () => "/intake?preview=bootcamp", expect: () => ({ to: "/intake/registration" }) },
  // Someone else's survey, or none, is not found.
  "/intake/surveys/<unknown>": { path: () => `/intake/surveys/${MISSING}`, expect: () => 404 },
  "/intake/superlatives/<unknown>": { path: () => `/intake/superlatives/${MISSING}`, expect: () => 404 },
  // Anyone in the org records, signed in but with no role; signed out, they are sent to sign in.
  "/record": { path: () => "/record", expect: () => 200 },
  "/api": { path: () => "/api", expect: () => 200, signedOut: 200 },
  "/labs/new": {
    path: () => "/labs/new",
    expect: gated(canManageLabGuides),
    signedOut: { to: "/signin" },
  },
  "/labs/guides/new": {
    path: () => "/labs/guides/new",
    expect: gated(canManageLabGuides),
    signedOut: { to: "/signin" },
  },
};

describe("pages", () => {
  for (const who of [SIGNED_OUT, ...PERSONA_NAMES] as Who[]) {
    test(label(who), async () => {
      const wrong: string[] = [];
      for (const [name, page] of Object.entries(PAGES)) {
        const path = page.path().replace(":own", who ? ownRun[who] : MISSING);
        const want: PageOutcome = who === SIGNED_OUT ? (page.signedOut ?? { to: "/signin" }) : page.expect(PERSONAS[who]);
        const got = outcomeOf(await send(who, "GET", path));
        if (JSON.stringify(got) !== JSON.stringify(want)) {
          wrong.push(`${name}: got ${typeof got === "string" ? got : describeOutcome(got)}, want ${describeOutcome(want)}`);
        }
      }
      assert.deepEqual(wrong, []);
    });
  }
});

describe("the sidebar", () => {
  // Every link the sidebar can hold, and whether this persona's should.
  const HREFS = NAV_SECTIONS.flatMap((s) => s.items.map((i) => i.href));

  for (const p of PERSONA_NAMES) {
    test(p, async () => {
      const { status, body } = await send(p, "GET", "/me/check-pc");
      assert.equal(status, 200);
      const shown = new Set(visibleSections(PERSONAS[p]).flatMap((s) => s.items.map((i) => i.href)));
      const wrong = HREFS.filter((href) => body.includes(`href="${href}"`) !== shown.has(href)).map(
        (href) => `${href}: ${shown.has(href) ? "missing" : "shown"}`,
      );
      assert.deepEqual(wrong, []);
    });
  }
});

// ─── API routes ─────────────────────────────────────────────────────────────

type RouteCase = {
  method: string;
  path: string;
  /** Who gets past the gate; `true` is any signed-in account, `"public"` anyone. */
  allowed: ((a: Access) => boolean) | true | "public";
  /** Something the route will reject once past its gate. */
  body?: () => unknown;
  /** Only the refusals are checked: an allowed request would do something real. */
  denyOnly?: boolean;
  /** Past the gate it needs a cloud the test server is not given, and says so. */
  unconfigured?: boolean;
  /** Refuses a personal access token, even its owner's; see docs/api.md. */
  sessionOnly?: boolean;
};

const form = () => new FormData();

const ROUTES: RouteCase[] = [
  // Events
  { method: "GET", path: "/api/runs", allowed: canUseWorkshops },
  { method: "POST", path: "/api/runs", allowed: canCreateWorkshops, body: () => ({}) },
  { method: "GET", path: "/api/runs/stranded", allowed: canManageBackups },
  { method: "GET", path: "/api/runs/calendar", allowed: canUseWorkshops },
  { method: "GET", path: "/api/runs/flag-groups", allowed: canCreateWorkshops },

  // Contribute. Past the gate, a body with no workshop is refused and a capture or change that does not exist is not found.
  { method: "GET", path: "/api/contribute/workshops", allowed: canUseWorkshops },
  { method: "GET", path: `/api/contribute/accounts/${MISSING}/scopes`, allowed: canUseWorkshops },
  { method: "GET", path: "/api/contribute/captures", allowed: canUseWorkshops },
  { method: "POST", path: "/api/contribute/captures", allowed: canUseWorkshops, body: () => ({}) },
  { method: "GET", path: `/api/contribute/captures/${MISSING}`, allowed: canUseWorkshops },
  { method: "PATCH", path: `/api/contribute/captures/${MISSING}`, allowed: canUseWorkshops, body: () => ({ myContentEnabled: true }) },
  { method: "GET", path: `/api/contribute/captures/${MISSING}/changes?source=harness`, allowed: canUseWorkshops },
  { method: "PATCH", path: `/api/contribute/changes/${MISSING}`, allowed: canUseWorkshops, body: () => ({ choice: "ignore" }) },
  { method: "GET", path: "/api/contribute/my-content", allowed: canUseWorkshops },
  { method: "GET", path: "/api/contribute/recommendations", allowed: canManageWorkshopSettings },

  // Platform
  { method: "GET", path: "/api/backups", allowed: canManageBackups, unconfigured: true, sessionOnly: true },
  { method: "POST", path: "/api/backups", allowed: canManageBackups, body: () => ({ description: 1 }), sessionOnly: true },
  { method: "POST", path: `/api/backups/${MISSING}/restore`, allowed: canManageBackups, denyOnly: true, sessionOnly: true },
  // The test server is not QA, so past the gate both answer 404.
  { method: "GET", path: "/api/backups/production", allowed: canManageBackups, sessionOnly: true },
  { method: "POST", path: `/api/backups/production/${MISSING}/import`, allowed: canManageBackups, body: () => ({}), sessionOnly: true },
  { method: "GET", path: "/api/cloud-status", allowed: canAuditProjects },
  { method: "GET", path: "/api/audit", allowed: canViewAuditTrail },
  { method: "GET", path: "/api/settings/domains", allowed: canManageSignInDomains },
  { method: "POST", path: "/api/settings/domains", allowed: canManageSignInDomains, body: () => ({}), sessionOnly: true },
  { method: "PATCH", path: `/api/settings/domains/${MISSING}`, allowed: canManageSignInDomains, body: () => ({}), sessionOnly: true },
  { method: "DELETE", path: `/api/settings/domains/${MISSING}`, allowed: canManageSignInDomains, sessionOnly: true },
  { method: "GET", path: "/api/settings/frame-domains", allowed: canManageSignInDomains },
  { method: "POST", path: "/api/settings/frame-domains", allowed: canManageSignInDomains, body: () => ({}), sessionOnly: true },
  { method: "PATCH", path: `/api/settings/frame-domains/${MISSING}`, allowed: canManageSignInDomains, body: () => ({}), sessionOnly: true },
  { method: "DELETE", path: `/api/settings/frame-domains/${MISSING}`, allowed: canManageSignInDomains, sessionOnly: true },
  { method: "GET", path: "/api/settings/val-channels", allowed: canManageSignInDomains },
  { method: "POST", path: "/api/settings/val-channels", allowed: canManageSignInDomains, body: () => ({}) },
  { method: "PATCH", path: `/api/settings/val-channels/${MISSING}`, allowed: canManageSignInDomains, body: () => ({}) },
  { method: "DELETE", path: `/api/settings/val-channels/${MISSING}`, allowed: canManageSignInDomains },

  // Event administration
  { method: "GET", path: "/api/workshop-settings/org-secrets", allowed: canManageWorkshopSettings },
  { method: "POST", path: "/api/workshop-settings/org-secrets", allowed: canManageWorkshopSettings, body: form },
  { method: "PATCH", path: `/api/workshop-settings/org-secrets/${MISSING}`, allowed: canManageWorkshopSettings, body: form },
  { method: "DELETE", path: `/api/workshop-settings/org-secrets/${MISSING}`, allowed: canManageWorkshopSettings },
  { method: "GET", path: "/api/workshop-settings/templates", allowed: canManageWorkshopSettings },
  { method: "POST", path: "/api/workshop-settings/templates", allowed: canManageWorkshopSettings, body: () => ({}) },
  { method: "POST", path: "/api/workshop-settings/templates/lookup", allowed: canManageWorkshopSettings, body: () => ({}) },
  { method: "DELETE", path: `/api/workshop-settings/templates/${MISSING}`, allowed: canManageWorkshopSettings },
  { method: "GET", path: "/api/workshop-settings/flag-groups", allowed: canManageWorkshopSettings },
  { method: "POST", path: "/api/workshop-settings/flag-groups", allowed: canManageWorkshopSettings, body: () => ({}) },
  { method: "PATCH", path: `/api/workshop-settings/flag-groups/${MISSING}`, allowed: canManageWorkshopSettings, body: () => ({}) },
  { method: "DELETE", path: `/api/workshop-settings/flag-groups/${MISSING}`, allowed: canManageWorkshopSettings },
  { method: "GET", path: "/api/workshop-settings/repos", allowed: canManageWorkshopSettings },
  { method: "POST", path: "/api/workshop-settings/repos", allowed: canManageWorkshopSettings, body: () => ({}) },
  { method: "PATCH", path: `/api/workshop-settings/repos/${MISSING}`, allowed: canManageWorkshopSettings, body: () => ({}) },
  { method: "DELETE", path: `/api/workshop-settings/repos/${MISSING}`, allowed: canManageWorkshopSettings },
  { method: "GET", path: "/api/settings/timed-jobs", allowed: canManageTimedJobs },
  { method: "GET", path: "/api/settings/enabled-pages", allowed: canManageEnabledPages },
  {
    method: "PATCH",
    path: "/api/settings/enabled-pages",
    allowed: canManageEnabledPages,
    body: () => ({ href: "/missing", enabled: false }),
  },
  { method: "GET", path: "/api/settings/google-meetings-mode", allowed: canManageConnectors },
  { method: "GET", path: "/api/settings/google-meetings-invites", allowed: canManageConnectors },
  { method: "PUT", path: "/api/settings/google-meetings-invites", allowed: canManageConnectors, body: () => ({}) },
  { method: "PUT", path: "/api/settings/google-meetings-mode", allowed: canManageConnectors, body: () => ({}) },
  { method: "GET", path: "/api/settings/live-sessions", allowed: canManageBootcampRecords },
  { method: "PUT", path: "/api/settings/live-sessions", allowed: canManageBootcampRecords, body: () => ({}) },
  { method: "GET", path: "/api/settings/slack-mode", allowed: canManageConnectors },
  { method: "PUT", path: "/api/settings/slack-mode", allowed: canManageConnectors, body: () => ({}) },
  { method: "PATCH", path: "/api/settings/timed-jobs/missing", allowed: canManageTimedJobs, body: () => ({ enabled: true }) },
  { method: "PATCH", path: "/api/settings/timed-jobs/missing", allowed: canManageTimedJobs, body: () => ({ schedule: null }) },
  { method: "POST", path: `/api/me/harness-tokens/${MISSING}/deploy`, allowed: canManageWorkshopSettings, body: () => ({}) },
  { method: "POST", path: `/api/me/harness-tokens/${MISSING}/scrub`, allowed: canManageWorkshopSettings },

  // Diagnostic
  { method: "GET", path: "/api/diagnostic/me", allowed: canTakeIris },
  { method: "PUT", path: "/api/diagnostic/me/track", allowed: canTakeIris, body: () => ({}) },
  { method: "POST", path: "/api/diagnostic/sittings", allowed: canSitIris, body: () => ({}) },
  // A Participant gets past the gate but not into a preview, which is Diagnostic Settings'.
  {
    method: "POST",
    path: "/api/diagnostic/sittings",
    allowed: canManageIris,
    body: () => ({ subject: "sdlc", mode: "preview" }),
    denyOnly: true,
  },
  // And an administrator who is not a Participant gets past it but not into a live sitting.
  { method: "POST", path: "/api/diagnostic/sittings", allowed: canTakeIris, body: () => ({ subject: "sdlc" }), denyOnly: true },
  { method: "GET", path: `/api/diagnostic/sittings/${MISSING}`, allowed: canSitIris },
  { method: "POST", path: `/api/diagnostic/sittings/${MISSING}/answers`, allowed: canSitIris, body: () => ({}) },
  { method: "POST", path: "/api/diagnostic/feedback", allowed: canSitIris, body: () => ({}) },
  { method: "GET", path: "/api/diagnostic/feedback", allowed: canManageIris },
  { method: "PATCH", path: `/api/diagnostic/feedback/${MISSING}`, allowed: canManageIris, body: () => ({}) },
  { method: "GET", path: "/api/diagnostic/grades", allowed: canManageIris },
  { method: "PATCH", path: `/api/diagnostic/grades/${MISSING}/1`, allowed: canManageIris, body: () => ({}) },
  { method: "GET", path: "/api/diagnostic/participants", allowed: canManageIris },
  { method: "POST", path: "/api/diagnostic/participants", allowed: canManageIris, body: () => ({}) },
  { method: "DELETE", path: "/api/diagnostic/participants", allowed: canManageIris, body: () => ({}) },
  { method: "GET", path: "/api/diagnostic/records", allowed: canManageIris },
  { method: "GET", path: "/api/diagnostic/auto-enroll", allowed: canManageIris },
  { method: "PUT", path: "/api/diagnostic/auto-enroll", allowed: canManageIris, body: () => ({}) },
  { method: "GET", path: "/api/diagnostic/auto-enroll/post-intermediate", allowed: canManageIris },
  { method: "PUT", path: "/api/diagnostic/auto-enroll/post-intermediate", allowed: canManageIris, body: () => ({}) },
  { method: "GET", path: `/api/diagnostic/results/${MISSING}`, allowed: canManageIris },
  { method: "DELETE", path: `/api/diagnostic/results/${MISSING}`, allowed: canManageIris },
  { method: "DELETE", path: `/api/diagnostic/results/${MISSING}/sdlc`, allowed: canManageIris },
  { method: "GET", path: "/api/diagnostic/automation?subject=sdlc", allowed: canManageIris },
  // A body it refuses, so the matrix never touches Mindtickle.
  { method: "POST", path: "/api/diagnostic/automation", allowed: canManageIris, body: () => ({ nonsense: true }) },
  { method: "PUT", path: "/api/diagnostic/automation/settings", allowed: canManageIris, body: () => ({}) },
  { method: "DELETE", path: `/api/diagnostic/automation/${MISSING}`, allowed: canManageIris },
  { method: "GET", path: "/api/diagnostic/automation/modules", allowed: canManageIris, unconfigured: true },
  { method: "GET", path: "/api/diagnostic/reminders", allowed: canManageIris },
  // A body it refuses, so the matrix never starts a run.
  { method: "POST", path: "/api/diagnostic/reminders", allowed: canManageIris, body: () => ({ nonsense: true }) },
  { method: "PUT", path: "/api/diagnostic/reminders/settings", allowed: canManageIris, body: () => ({}) },
  { method: "GET", path: `/api/diagnostic/reminders/${MISSING}`, allowed: canManageIris },
  { method: "GET", path: "/api/diagnostic/questions?subject=sdlc", allowed: canManageIris },
  { method: "PUT", path: "/api/diagnostic/questions/no-such-item/review", allowed: canManageIris, body: () => ({}) },
  { method: "POST", path: "/api/diagnostic/questions/approve-drafts", allowed: canManageIris, body: () => ({}) },

  // Cohorts
  { method: "GET", path: "/api/cohorts/current", allowed: canSeeCurrentCohort },
  { method: "GET", path: "/api/cohorts/current/emails", allowed: canSeeCurrentCohort },
  { method: "GET", path: "/api/cohorts/current?deferred=show", allowed: canUseTraining },
  { method: "GET", path: "/api/cohorts/current/emails?deferred=show", allowed: canUseTraining },
  { method: "GET", path: "/api/cohorts/deferred", allowed: canUseTraining },
  { method: "GET", path: "/api/cohorts/exempt?q=x&sort=stage", allowed: canUseTraining },
  { method: "DELETE", path: "/api/cohorts/exempt", allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "POST", path: "/api/cohorts/current/attendees", allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "DELETE", path: "/api/cohorts/current/attendees?email=nobody%40example.test", allowed: canManageTrainingSettings },
  { method: "POST", path: "/api/cohorts/current/registration-link", allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "POST", path: "/api/cohorts/current/track", allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "PUT", path: "/api/cohorts/current/track", allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "GET", path: "/api/cohorts/channel-contacts?kind=sales", allowed: canManageTrainingSettings },
  { method: "POST", path: "/api/cohorts/channel-contacts", allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "DELETE", path: `/api/cohorts/channel-contacts/${MISSING}`, allowed: canManageTrainingSettings },
  { method: "GET", path: "/api/cohorts/meetings", allowed: canManageTrainingSettings },
  { method: "PATCH", path: "/api/cohorts/meetings", allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "POST", path: "/api/cohorts/meetings/sync", allowed: canManageTrainingSettings, denyOnly: true },
  { method: "GET", path: "/api/cohorts/meetings/runs", allowed: canManageTrainingSettings },
  { method: "GET", path: `/api/cohorts/meetings/runs/${MISSING}`, allowed: canManageTrainingSettings },
  { method: "GET", path: "/api/cohorts/slack/sync", allowed: canManageTrainingSettings },
  { method: "POST", path: "/api/cohorts/slack/sync", allowed: canManageTrainingSettings, denyOnly: true },
  // Refused for its body before it starts a run, so this is safe past the gate.
  { method: "POST", path: "/api/cohorts/slack/sync", allowed: canManageTrainingSettings, body: () => ({ preview: "yes" }) },
  { method: "GET", path: `/api/cohorts/slack/sync/${MISSING}?kind=messages`, allowed: canManageTrainingSettings },
  { method: "GET", path: `/api/cohorts/slack/sync/${MISSING}`, allowed: canManageTrainingSettings },
  { method: "GET", path: "/api/cohorts/slack/settings", allowed: canManageTrainingSettings },
  { method: "PUT", path: "/api/cohorts/slack/settings", allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "GET", path: "/api/cohorts/test-group", allowed: canUseTraining },
  { method: "PUT", path: "/api/cohorts/test-group", allowed: canManageTestGroup, body: () => ({}) },
  { method: "GET", path: "/api/cohorts/slack/installation", allowed: canManageTrainingSettings },
  { method: "DELETE", path: "/api/cohorts/slack/installation", allowed: canManageConnectors, denyOnly: true },
  { method: "GET", path: "/api/cohorts/slack/install", allowed: canManageConnectors, unconfigured: true, sessionOnly: true },
  // The shared OAuth callback, with a connection's state: no Slack app on the e2e server, so 503 past the gate.
  {
    method: "GET",
    path: "/api/auth/callback/google?state=wo.slack.stale&code=x",
    allowed: canManageConnectors,
    unconfigured: true,
    sessionOnly: true,
  },
  // Events. On /api/events/{id}/… an event someone cannot open is a 404 for everyone, so an unknown id gets past every gate.
  { method: "GET", path: "/api/events", allowed: canUseEvents },
  { method: "POST", path: "/api/events", allowed: canCreateEvents, body: () => ({}) },
  { method: "GET", path: "/api/events/track-sources", allowed: canUseEvents },
  { method: "GET", path: `/api/events/${MISSING}`, allowed: true },
  { method: "PATCH", path: `/api/events/${MISSING}`, allowed: true, body: () => ({}) },
  { method: "DELETE", path: `/api/events/${MISSING}`, allowed: true },
  { method: "GET", path: `/api/events/${MISSING}/schedule`, allowed: true },
  { method: "PUT", path: `/api/events/${MISSING}/schedule/layout`, allowed: true, body: () => ({}) },
  { method: "GET", path: `/api/events/${MISSING}/availability`, allowed: true },
  { method: "POST", path: `/api/events/${MISSING}/sessions`, allowed: true, body: () => ({}) },
  { method: "GET", path: `/api/events/${MISSING}/sessions/${MISSING}`, allowed: true },
  { method: "GET", path: `/api/events/${MISSING}/sessions/${MISSING}/comments`, allowed: true },
  { method: "POST", path: `/api/events/${MISSING}/sessions/${MISSING}/comments`, allowed: true, body: () => ({}) },
  { method: "DELETE", path: `/api/events/${MISSING}/sessions/${MISSING}/comments/${MISSING}`, allowed: true },
  { method: "PATCH", path: `/api/events/${MISSING}/sessions/${MISSING}`, allowed: true, body: () => ({}) },
  { method: "DELETE", path: `/api/events/${MISSING}/sessions/${MISSING}`, allowed: true },
  { method: "GET", path: `/api/events/${MISSING}/roster`, allowed: true },
  { method: "POST", path: `/api/events/${MISSING}/roster`, allowed: true, body: () => ({}) },
  { method: "POST", path: `/api/events/${MISSING}/roster/refresh`, allowed: true, body: () => ({}) },
  { method: "GET", path: `/api/events/${MISSING}/roster/${MISSING}`, allowed: true },
  { method: "GET", path: `/api/events/${MISSING}/roster/${MISSING}/history`, allowed: true },
  { method: "PATCH", path: `/api/events/${MISSING}/roster/${MISSING}`, allowed: true, body: () => ({}) },
  { method: "DELETE", path: `/api/events/${MISSING}/roster/${MISSING}`, allowed: true },
  { method: "PUT", path: `/api/events/${MISSING}/rsvp/form`, allowed: true, body: () => ({}) },
  { method: "POST", path: `/api/events/${MISSING}/rsvp/template`, allowed: true, body: () => ({}) },
  { method: "GET", path: `/api/events/${MISSING}/rsvp/responses`, allowed: true },
  { method: "PUT", path: `/api/events/${MISSING}/rsvp/responses`, allowed: true, body: () => ({}) },
  { method: "GET", path: `/api/events/${MISSING}/rsvp/summary`, allowed: true },
  { method: "GET", path: `/api/events/${MISSING}/rsvp/me`, allowed: true },
  { method: "PUT", path: `/api/events/${MISSING}/rsvp/me`, allowed: true, body: () => ({}) },
  { method: "PATCH", path: `/api/events/${MISSING}/rsvp/me`, allowed: true, body: () => ({}) },
  { method: "GET", path: `/api/events/${MISSING}/leader-choice`, allowed: true },
  { method: "PUT", path: `/api/events/${MISSING}/leader-choice`, allowed: true, body: () => ({}) },
  { method: "GET", path: `/api/events/${MISSING}/team-details`, allowed: true },
  { method: "GET", path: `/api/events/${MISSING}/slack`, allowed: true },
  { method: "PATCH", path: `/api/events/${MISSING}/slack`, allowed: true, body: () => ({}) },
  { method: "POST", path: `/api/events/${MISSING}/slack/sync`, allowed: true },
  { method: "GET", path: `/api/events/${MISSING}/meetings`, allowed: true },
  { method: "PATCH", path: `/api/events/${MISSING}/meetings`, allowed: true, body: () => ({}) },
  { method: "POST", path: `/api/events/${MISSING}/meetings/sync`, allowed: true },
  { method: "GET", path: `/api/events/${MISSING}/meetings/runs`, allowed: true },
  { method: "GET", path: `/api/events/${MISSING}/meetings/runs/${MISSING}`, allowed: true },
  { method: "GET", path: `/api/events/${MISSING}/custom`, allowed: true },
  { method: "POST", path: `/api/events/${MISSING}/custom`, allowed: true, body: () => ({}) },
  { method: "GET", path: `/api/events/${MISSING}/custom/${MISSING}`, allowed: true },
  { method: "PATCH", path: `/api/events/${MISSING}/custom/${MISSING}`, allowed: true, body: () => ({}) },
  { method: "DELETE", path: `/api/events/${MISSING}/custom/${MISSING}`, allowed: true },
  { method: "GET", path: `/api/events/${MISSING}/custom/${MISSING}/runs`, allowed: true },
  { method: "POST", path: `/api/events/${MISSING}/custom/${MISSING}/run`, allowed: true, body: () => ({}) },
  { method: "POST", path: `/api/events/${MISSING}/custom/${MISSING}/undo`, allowed: true },
  { method: "POST", path: `/api/events/${MISSING}/custom/check`, allowed: true, body: () => ({}) },
  { method: "GET", path: `/api/events/${MISSING}/slack/runs`, allowed: true },
  { method: "GET", path: `/api/events/${MISSING}/slack/runs/${MISSING}`, allowed: true },
  { method: "GET", path: `/api/events/${MISSING}/attendees`, allowed: true },
  { method: "GET", path: `/api/events/${MISSING}/sessions/${MISSING}/groups`, allowed: true },
  { method: "PUT", path: `/api/events/${MISSING}/sessions/${MISSING}/groups`, allowed: true, body: () => ({}) },
  { method: "POST", path: `/api/events/${MISSING}/sessions/${MISSING}/slide`, allowed: true },
  { method: "GET", path: `/api/events/${MISSING}/schedule/copy`, allowed: true },
  { method: "POST", path: `/api/events/${MISSING}/schedule/copy`, allowed: true, body: () => ({}) },
  { method: "GET", path: `/api/events/${MISSING}/checklist`, allowed: true },
  { method: "GET", path: `/api/events/${MISSING}/checklist/${MISSING}/1`, allowed: true },
  { method: "POST", path: `/api/events/${MISSING}/checklist/${MISSING}/1`, allowed: true, body: () => ({}) },
  { method: "PATCH", path: `/api/events/${MISSING}/checklist/items/${MISSING}`, allowed: true, body: () => ({}) },
  { method: "DELETE", path: `/api/events/${MISSING}/checklist/items/${MISSING}`, allowed: true },
  { method: "GET", path: `/api/events/${MISSING}/surveys`, allowed: true },
  { method: "POST", path: `/api/events/${MISSING}/surveys`, allowed: true, body: () => ({}) },
  { method: "DELETE", path: `/api/events/${MISSING}/surveys`, allowed: true, body: () => ({}) },
  { method: "GET", path: `/api/events/${MISSING}/superlatives`, allowed: true },
  { method: "POST", path: `/api/events/${MISSING}/superlatives`, allowed: true },
  { method: "DELETE", path: `/api/events/${MISSING}/superlatives`, allowed: true },
  { method: "GET", path: `/api/events/${MISSING}/survey-results`, allowed: true },
  { method: "GET", path: "/api/event-settings/rule-groups", allowed: canUseEvents },
  { method: "POST", path: "/api/event-settings/rule-groups", allowed: canManageEventSettings, body: () => ({}) },
  { method: "POST", path: "/api/event-settings/rule-groups/preview", allowed: canManageEventSettings, body: () => ({}) },
  { method: "GET", path: `/api/event-settings/rule-groups/${MISSING}`, allowed: canUseEvents },
  { method: "PATCH", path: `/api/event-settings/rule-groups/${MISSING}`, allowed: canManageEventSettings, body: () => ({}) },
  { method: "DELETE", path: `/api/event-settings/rule-groups/${MISSING}`, allowed: canManageEventSettings },
  { method: "GET", path: "/api/event-settings/fields/department", allowed: canManageEventSettings },
  { method: "GET", path: "/api/event-settings/templates", allowed: canUseEvents },
  { method: "POST", path: "/api/event-settings/templates", allowed: canManageEventSettings, body: () => ({}) },
  { method: "GET", path: `/api/event-settings/templates/${MISSING}`, allowed: canUseEvents },
  { method: "PUT", path: `/api/event-settings/templates/${MISSING}`, allowed: canManageEventSettings, body: () => ({}) },
  { method: "DELETE", path: `/api/event-settings/templates/${MISSING}`, allowed: canManageEventSettings },
  { method: "GET", path: "/api/event-settings/session-types", allowed: canUseEvents },
  { method: "POST", path: "/api/event-settings/session-types", allowed: canManageEventSettings, body: () => ({}) },
  { method: "PATCH", path: `/api/event-settings/session-types/${MISSING}`, allowed: canManageEventSettings, body: () => ({ minutes: 7 }) },
  { method: "DELETE", path: `/api/event-settings/session-types/${MISSING}`, allowed: canManageEventSettings },

  { method: "GET", path: "/api/cohorts/previous", allowed: canUseTraining },
  { method: "GET", path: "/api/cohorts/previous/2000-01-01", allowed: canUseTraining },
  { method: "GET", path: "/api/scheduler/bootcamps", allowed: canSeeScheduler },
  { method: "POST", path: "/api/scheduler/bootcamps", allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "PATCH", path: `/api/scheduler/bootcamps/${MISSING}`, allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "GET", path: `/api/scheduler/bootcamps/${MISSING}`, allowed: canUseTraining },
  { method: "DELETE", path: `/api/scheduler/bootcamps/${MISSING}`, allowed: canManageTrainingSettings },
  { method: "GET", path: `/api/scheduler/bootcamps/${MISSING}/staff`, allowed: canUseTraining },
  { method: "POST", path: `/api/scheduler/bootcamps/${MISSING}/staff`, allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "PATCH", path: `/api/scheduler/bootcamps/${MISSING}/staff/${MISSING}`, allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "DELETE", path: `/api/scheduler/bootcamps/${MISSING}/staff/${MISSING}`, allowed: canManageTrainingSettings },
  { method: "GET", path: `/api/scheduler/bootcamps/${MISSING}/schedule`, allowed: canUseTraining },
  { method: "PUT", path: `/api/scheduler/bootcamps/${MISSING}/schedule/layout`, allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "GET", path: `/api/scheduler/bootcamps/${MISSING}/schedule/copy`, allowed: canManageTrainingSettings },
  { method: "POST", path: `/api/scheduler/bootcamps/${MISSING}/schedule/copy`, allowed: canManageTrainingSettings, body: () => ({}) },
  {
    method: "GET",
    path: `/api/scheduler/bootcamps/${MISSING}/availability?day=1&start=480&minutes=60`,
    allowed: canUseTraining,
  },
  { method: "POST", path: `/api/scheduler/bootcamps/${MISSING}/sessions`, allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "GET", path: `/api/scheduler/bootcamps/${MISSING}/sessions/${MISSING}`, allowed: canUseTraining },
  {
    method: "PATCH",
    path: `/api/scheduler/bootcamps/${MISSING}/sessions/${MISSING}`,
    allowed: canManageTrainingSettings,
    body: () => ({ minutes: 7 }),
  },
  { method: "DELETE", path: `/api/scheduler/bootcamps/${MISSING}/sessions/${MISSING}`, allowed: canManageTrainingSettings },
  { method: "GET", path: `/api/scheduler/bootcamps/${MISSING}/attendees?track=btc`, allowed: canUseTraining },
  { method: "GET", path: `/api/scheduler/bootcamps/${MISSING}/sessions/${MISSING}/groups`, allowed: canUseTraining },
  {
    method: "PUT",
    path: `/api/scheduler/bootcamps/${MISSING}/sessions/${MISSING}/groups`,
    allowed: canManageTrainingSettings,
    body: () => ({ groups: [] }),
  },
  {
    method: "POST",
    path: `/api/scheduler/bootcamps/${MISSING}/sessions/${MISSING}/slide`,
    allowed: canManageTrainingSettings,
    denyOnly: true,
  },
  { method: "GET", path: `/api/scheduler/bootcamps/${MISSING}/sessions/${MISSING}/comments`, allowed: canUseTraining },
  {
    method: "POST",
    path: `/api/scheduler/bootcamps/${MISSING}/sessions/${MISSING}/comments`,
    allowed: canManageTrainingSettings,
    body: () => ({}),
  },
  {
    method: "DELETE",
    path: `/api/scheduler/bootcamps/${MISSING}/sessions/${MISSING}/comments/${MISSING}`,
    allowed: canManageTrainingSettings,
  },
  { method: "GET", path: `/api/scheduler/bootcamps/${MISSING}/checklist`, allowed: canUseTraining },
  { method: "GET", path: `/api/scheduler/bootcamps/${MISSING}/checklist/btc/1`, allowed: canUseTraining },
  {
    method: "POST",
    path: `/api/scheduler/bootcamps/${MISSING}/checklist/btc/1`,
    allowed: canManageTrainingSettings,
    body: () => ({}),
  },
  // An item's owner ticks it with no Training role, so the gate is past the role check.
  { method: "PATCH", path: `/api/scheduler/bootcamps/${MISSING}/checklist/items/${MISSING}`, allowed: true, body: () => ({}) },
  { method: "DELETE", path: `/api/scheduler/bootcamps/${MISSING}/checklist/items/${MISSING}`, allowed: canManageTrainingSettings },
  { method: "GET", path: `/api/scheduler/bootcamps/${MISSING}/surveys`, allowed: canUseTraining },
  { method: "POST", path: `/api/scheduler/bootcamps/${MISSING}/surveys`, allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "DELETE", path: `/api/scheduler/bootcamps/${MISSING}/surveys`, allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "GET", path: `/api/scheduler/bootcamps/${MISSING}/superlatives`, allowed: canUseTraining },
  { method: "POST", path: `/api/scheduler/bootcamps/${MISSING}/superlatives`, allowed: canManageTrainingSettings },
  { method: "DELETE", path: `/api/scheduler/bootcamps/${MISSING}/superlatives`, allowed: canManageTrainingSettings },
  { method: "GET", path: "/api/survey-results/superlatives", allowed: canUseTraining },
  { method: "GET", path: `/api/survey-results/superlatives/${MISSING}`, allowed: canUseTraining },
  { method: "GET", path: "/api/survey-results", allowed: canUseTraining },
  { method: "GET", path: "/api/games/guess-who", allowed: canManageTrainingSettings },
  { method: "PUT", path: "/api/games/guess-who", allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "DELETE", path: "/api/games/guess-who", allowed: canManageTrainingSettings },
  // Shares a real game: only the refusals.
  { method: "POST", path: "/api/games/guess-who/sessions", allowed: canManageTrainingSettings, body: () => ({}), denyOnly: true },
  { method: "GET", path: "/api/games/guess-who/sessions/current", allowed: "public" },
  { method: "GET", path: "/api/games/guess-who/sessions/ZZZZZZ", allowed: "public" },
  { method: "DELETE", path: "/api/games/guess-who/sessions/ZZZZZZ", allowed: canManageTrainingSettings },
  { method: "POST", path: "/api/games/guess-who/sessions/ZZZZZZ/flips", allowed: "public", body: () => ({}) },
  { method: "POST", path: "/api/games/guess-who/sessions/ZZZZZZ/moves", allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "GET", path: `/api/survey-results/${MISSING}`, allowed: canUseTraining },
  { method: "GET", path: `/api/survey-results/${MISSING}/sessions/${MISSING}/comments`, allowed: canUseTraining },
  { method: "POST", path: `/api/survey-results/${MISSING}/summary`, allowed: canManageTrainingSettings },
  { method: "GET", path: "/api/scheduler/facilities", allowed: canUseTraining },
  { method: "POST", path: "/api/scheduler/facilities", allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "GET", path: `/api/scheduler/facilities/${MISSING}`, allowed: canUseTraining },
  { method: "PATCH", path: `/api/scheduler/facilities/${MISSING}`, allowed: canManageTrainingSettings, body: () => ({ name: "" }) },
  { method: "DELETE", path: `/api/scheduler/facilities/${MISSING}`, allowed: canManageTrainingSettings },
  { method: "GET", path: "/api/scheduler/session-types", allowed: canUseTraining },
  { method: "POST", path: "/api/scheduler/session-types", allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "PATCH", path: `/api/scheduler/session-types/${MISSING}`, allowed: canManageTrainingSettings, body: () => ({ minutes: 7 }) },
  { method: "DELETE", path: `/api/scheduler/session-types/${MISSING}`, allowed: canManageTrainingSettings },
  { method: "GET", path: "/api/logistics/intake-forms/bootcamp", allowed: canManageTrainingSettings },
  { method: "GET", path: "/api/logistics/intake-forms/intermediate", allowed: canManageTrainingSettings },
  { method: "PUT", path: "/api/logistics/intake-forms/bootcamp", allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "GET", path: "/api/logistics/superlatives", allowed: true },
  { method: "PUT", path: "/api/logistics/superlatives", allowed: canManageTrainingSettings, body: () => ({}) },
  {
    method: "GET",
    path: "/api/logistics/intake-responses?form=intermediate&question=dietary&answer=Yes",
    allowed: canManageTrainingSettings,
  },
  { method: "GET", path: "/api/logistics/intake-responses?form=all&sort=name", allowed: canManageTrainingSettings },
  {
    method: "GET",
    path: "/api/logistics/dietary?stage=bootcamp&criticalOther.sort=stage&other.page=2&unregistered.sort=stage&unregistered.page=2",
    allowed: canUseTraining,
  },
  { method: "GET", path: "/api/logistics/guest-judges?sort=sessions", allowed: canUseTraining },
  { method: "GET", path: "/api/logistics/guest-judges/prospects?sort=tenure&group=sales", allowed: canUseTraining },
  { method: "POST", path: "/api/logistics/guest-speakers", allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "DELETE", path: "/api/logistics/guest-speakers?cohort=1999-01-01&person=nobody", allowed: canManageTrainingSettings },
  { method: "POST", path: "/api/logistics/guest-speakers/cohorts", allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "DELETE", path: "/api/logistics/guest-speakers/cohorts?cohort=1999-01-01", allowed: canManageTrainingSettings },
  { method: "POST", path: "/api/logistics/guest-judges/thank-you", allowed: canManageTrainingSettings, denyOnly: true },
  { method: "GET", path: "/api/logistics/guest-judges/thank-you/photo", allowed: "public" },
  { method: "GET", path: "/api/logistics/food-orders", allowed: canUseTraining },
  { method: "POST", path: "/api/logistics/food-orders", allowed: canManageTrainingSettings, body: form },
  { method: "PATCH", path: `/api/logistics/food-orders/${MISSING}`, allowed: canManageTrainingSettings, body: form },
  { method: "DELETE", path: `/api/logistics/food-orders/${MISSING}`, allowed: canManageTrainingSettings },
  { method: "GET", path: `/api/logistics/food-orders/${MISSING}/pdf`, allowed: canUseTraining },
  { method: "GET", path: "/api/intake", allowed: true },
  { method: "PUT", path: "/api/intake", allowed: true, body: () => ({}) },
  { method: "POST", path: "/api/intake/defer", allowed: true },
  { method: "POST", path: "/api/intake/attend", allowed: true },
  { method: "GET", path: "/api/me/forms", allowed: true },
  { method: "GET", path: "/api/me/todos", allowed: true },
  { method: "GET", path: `/api/surveys/${MISSING}`, allowed: true },
  { method: "PUT", path: `/api/surveys/${MISSING}`, allowed: true, body: () => ({}) },
  { method: "GET", path: `/api/superlatives/${MISSING}`, allowed: true },
  { method: "PUT", path: `/api/superlatives/${MISSING}`, allowed: true, body: () => ({}) },

  // Recordings: the recorder is any signed-in account's; reading is a Training Viewer's, deleting a Training Administrator's
  { method: "GET", path: "/api/recordings", allowed: canUseTraining },
  { method: "GET", path: `/api/recordings/${MISSING}`, allowed: canUseTraining },
  { method: "DELETE", path: `/api/recordings/${MISSING}`, allowed: canManageTrainingSettings },
  { method: "GET", path: `/api/recordings/${MISSING}/camera/file`, allowed: canUseTraining },
  { method: "GET", path: "/api/presentations", allowed: canUseTraining },
  { method: "POST", path: "/api/presentations", allowed: canManageTrainingSettings },
  { method: "GET", path: `/api/presentations/${MISSING}`, allowed: canUseTraining },
  { method: "PATCH", path: `/api/presentations/${MISSING}`, allowed: canManageTrainingSettings },
  { method: "DELETE", path: `/api/presentations/${MISSING}`, allowed: canManageTrainingSettings },
  { method: "POST", path: `/api/presentations/${MISSING}/sync`, allowed: canManageTrainingSettings },
  { method: "GET", path: `/api/presentations/${MISSING}/slides/${MISSING}/image`, allowed: canUseTraining },
  { method: "POST", path: `/api/presentations/${MISSING}/pages`, allowed: canManageTrainingSettings },
  { method: "GET", path: `/api/presentations/${MISSING}/pages/${MISSING}`, allowed: canUseTraining },
  { method: "PUT", path: `/api/presentations/${MISSING}/pages/${MISSING}`, allowed: canManageTrainingSettings },
  { method: "DELETE", path: `/api/presentations/${MISSING}/pages/${MISSING}`, allowed: canManageTrainingSettings },
  { method: "POST", path: `/api/presentations/${MISSING}/slides/${MISSING}/convert`, allowed: canManageTrainingSettings },
  { method: "GET", path: `/api/presentations/${MISSING}/assets/${MISSING}`, allowed: canUseTraining },
  { method: "POST", path: "/api/record/tracks", allowed: true, body: () => ({}) },
  { method: "PUT", path: `/api/record/tracks/${MISSING}/camera/chunks/0`, allowed: true },
  { method: "POST", path: `/api/record/tracks/${MISSING}/camera/upload-urls`, allowed: true, body: () => ({}) },
  { method: "POST", path: `/api/record/tracks/${MISSING}/camera/finish`, allowed: true, body: () => ({}) },
  { method: "GET", path: `/api/record/tracks/${MISSING}/camera/file`, allowed: true },

  // Video feedback: anyone signed in rates what they can watch; reading it back is a Training Administrator's
  { method: "GET", path: "/api/video-feedback", allowed: (a) => canManageMimir(a) || canManageTrainingSettings(a) },
  { method: "GET", path: "/api/video-feedback?kind=mimir_concept", allowed: canManageMimir },
  { method: "GET", path: "/api/video-feedback?kind=recording", allowed: canManageTrainingSettings },
  { method: "GET", path: "/api/video-feedback/summary", allowed: canManageMimir },
  { method: "POST", path: "/api/video-feedback", allowed: true, body: () => ({}) },
  { method: "PATCH", path: `/api/video-feedback/${MISSING}`, allowed: canManageEvalsSettings, body: () => ({ status: "ignored" }) },

  // eVals

  // Reporting → Bootcamp: anyone reads their own org; only an Assessments Administrator releases or corrects
  { method: "GET", path: "/api/reporting/bootcamp", allowed: canSeeBootcampRecords },
  { method: "GET", path: "/api/reporting/bootcamp/cohort", allowed: canSeeBootcampRecords },
  { method: "GET", path: `/api/reporting/bootcamp/people/${MISSING}`, allowed: canSeeBootcampRecords },
  { method: "POST", path: "/api/reporting/bootcamp/release", allowed: canManageBootcampRecords, body: () => ({}) },
  // Refused for its body before it starts a run, so this is safe past the gate.
  { method: "POST", path: "/api/reporting/release-notices/preview", allowed: canManageBootcampRecords, body: () => ({}) },
  { method: "GET", path: "/api/reporting/release-notices", allowed: canManageBootcampRecords },
  { method: "GET", path: `/api/reporting/release-notices/${MISSING}`, allowed: canManageBootcampRecords },
  { method: "GET", path: "/api/reporting/bootcamp/participation", allowed: canManageBootcampRecords },
  { method: "POST", path: "/api/reporting/bootcamp/participation", allowed: canManageBootcampRecords, body: () => ({}) },
  { method: "POST", path: `/api/reporting/bootcamp/participation/${MISSING}`, allowed: canManageBootcampRecords },
  { method: "PATCH", path: `/api/reporting/bootcamp/submissions/${MISSING}`, allowed: canManageBootcampRecords, body: () => ({}) },
  { method: "PUT", path: `/api/reporting/bootcamp/people/${MISSING}/review`, allowed: canManageBootcampRecords, body: () => ({}) },
  {
    method: "POST",
    path: `/api/reporting/bootcamp/people/${MISSING}/review/generate`,
    allowed: canManageBootcampRecords,
    body: () => ({}),
  },
  // Anyone who may see a card opens its Slack channel; a key naming no one stops before Slack.
  { method: "POST", path: `/api/reporting/bootcamp/people/${MISSING}/slack`, allowed: canSeeBootcampRecords },
  { method: "GET", path: `/api/reporting/bootcamp/people/${MISSING}/views`, allowed: canSeeBootcampRecords },
  { method: "POST", path: `/api/reporting/bootcamp/people/${MISSING}/views`, allowed: canSeeBootcampRecords },
  { method: "GET", path: "/api/evals/canary-wire", allowed: canSeeCanaryWire },
  // No Mindtickle key on the e2e server: starting is refused as not_configured, and a step finds no pull.
  { method: "GET", path: "/api/evals/canary-wire/history", allowed: canSeeCanaryWire },
  { method: "GET", path: "/api/evals/canary-wire/pull", allowed: canSeeCanaryWire },
  { method: "POST", path: "/api/evals/canary-wire/pull", allowed: canRefreshCanaryWire },
  { method: "POST", path: "/api/evals/canary-wire/pull/step", allowed: canRefreshCanaryWire },

  // eVals administration
  { method: "GET", path: "/api/evals/candidate-cutoffs", allowed: canManagePeopleSources },
  { method: "GET", path: "/api/evals/deferral-days", allowed: canManagePeopleSources },
  { method: "GET", path: "/api/evals/employees", allowed: canSearchEmployees },
  { method: "GET", path: "/api/evals/hibob/sync", allowed: canManagePeopleSources },
  { method: "GET", path: "/api/evals/organization", allowed: canManagePeopleSources },
  { method: "GET", path: "/api/evals/slack-contacts", allowed: canManageEvalsSettings },
  { method: "GET", path: "/api/evals/titles", allowed: canManagePeopleSources },
  { method: "GET", path: "/api/evals/workday/employees", allowed: canManagePeopleSources },
  { method: "GET", path: "/api/evals/workday/sync", allowed: canManagePeopleSources },
  { method: "POST", path: "/api/evals/hibob/sync", allowed: canManagePeopleSources, denyOnly: true },
  { method: "POST", path: "/api/evals/workday/sync", allowed: canManagePeopleSources, denyOnly: true },
  { method: "POST", path: "/api/evals/slack-contacts", allowed: canManageEvalsSettings, body: () => ({}) },
  { method: "POST", path: "/api/evals/titles", allowed: canManagePeopleSources, body: () => ({}) },
  { method: "PUT", path: "/api/evals/candidate-cutoffs", allowed: canManagePeopleSources, body: () => ({}) },
  { method: "PUT", path: "/api/evals/deferral-days", allowed: canManagePeopleSources, body: () => ({}) },
  { method: "PATCH", path: `/api/evals/titles/${MISSING}`, allowed: canManagePeopleSources, body: () => ({}) },
  { method: "DELETE", path: `/api/evals/titles/${MISSING}`, allowed: canManagePeopleSources },
  { method: "DELETE", path: `/api/evals/slack-contacts/${MISSING}`, allowed: canManageEvalsSettings },
  { method: "GET", path: "/api/evals/google-meetings", allowed: canManageEvalsSettings },
  { method: "POST", path: "/api/evals/google-meetings", allowed: canManageEvalsSettings, body: () => ({}) },
  { method: "PATCH", path: `/api/evals/google-meetings/${MISSING}`, allowed: canManageEvalsSettings, body: () => ({}) },
  { method: "DELETE", path: `/api/evals/google-meetings/${MISSING}`, allowed: canManageEvalsSettings },
  { method: "PUT", path: `/api/evals/google-meetings/${MISSING}/attendance`, allowed: canManageTrainingSettings, body: () => ({}) },
  { method: "GET", path: "/api/evals/google-meetings/facilitators", allowed: canManageEvalsSettings },
  { method: "PUT", path: "/api/evals/google-meetings/facilitators", allowed: canManageEvalsSettings, body: () => ({}) },
  // An allowed read or sync would call Google for real, were an account connected.
  { method: "GET", path: "/api/evals/google-meetings/calendar", allowed: canManageEvalsSettings, denyOnly: true },
  { method: "GET", path: "/api/evals/google-meetings/timezones?stage=both&track=both", allowed: canManageEvalsSettings },
  { method: "GET", path: "/api/evals/google-meetings/sync", allowed: canManageEvalsSettings },
  { method: "POST", path: "/api/evals/google-meetings/sync", allowed: canManageEvalsSettings, denyOnly: true },
  { method: "GET", path: `/api/evals/google-meetings/sync/${MISSING}?kind=invites`, allowed: canManageEvalsSettings },
  // A redirect to Google, or 503 without an OAuth client; the callback sends a stale state back to the tab.
  { method: "GET", path: "/api/evals/google-meetings/connect", allowed: canManageConnectors, unconfigured: true, sessionOnly: true },
  { method: "GET", path: "/api/evals/google-meetings/zoom/connect", allowed: canManageConnectors, unconfigured: true, sessionOnly: true },
  // The shared OAuth callback, which sends a stale state back to the tab.
  {
    method: "GET",
    path: "/api/auth/callback/google?state=wo.google-meetings.stale&code=x",
    allowed: canManageConnectors,
    sessionOnly: true,
  },
  {
    method: "GET",
    path: "/api/auth/callback/google?state=wo.zoom-meetings.stale&code=x",
    allowed: canManageConnectors,
    sessionOnly: true,
  },
  { method: "GET", path: "/api/evals/assessments", allowed: canManageEvalsSettings },
  { method: "POST", path: "/api/evals/assessments", allowed: canManageEvalsSettings, body: () => ({}) },
  { method: "GET", path: "/api/evals/assessments/unassigned-breakouts", allowed: canManageEvalsSettings },
  { method: "GET", path: `/api/evals/assessments/${MISSING}`, allowed: canManageEvalsSettings },
  { method: "PUT", path: `/api/evals/assessments/${MISSING}`, allowed: canManageEvalsSettings, body: () => ({}) },
  { method: "DELETE", path: `/api/evals/assessments/${MISSING}`, allowed: canManageEvalsSettings },

  // eVals scoring
  { method: "GET", path: `/api/evals/participation/${MISSING}`, allowed: canSeeEvals },
  { method: "POST", path: `/api/evals/participation/${MISSING}/marks`, allowed: canScoreAssessments, body: () => ({}) },
  { method: "GET", path: "/api/evals/participation/settings", allowed: canManageEvalsSettings },
  { method: "PUT", path: "/api/evals/participation/settings", allowed: canManageEvalsSettings, body: () => ({}) },
  { method: "GET", path: `/api/evals/scoring/${MISSING}/0/group`, allowed: canSeeEvals },
  { method: "GET", path: "/api/evals/scoring?stage=bootcamp", allowed: canSeeEvals },
  { method: "GET", path: `/api/evals/scoring/${MISSING}`, allowed: canSeeEvals },
  { method: "GET", path: `/api/evals/scoring/${MISSING}/0`, allowed: canSeeEvals },
  { method: "PUT", path: `/api/evals/scoring/${MISSING}/0`, allowed: canScoreAssessments, body: () => ({}) },
  { method: "POST", path: `/api/evals/scoring/${MISSING}/0/transcripts`, allowed: canScoreAssessments, body: form },
  {
    method: "POST",
    path: `/api/evals/scoring/${MISSING}/0/transcripts/${MISSING}/review`,
    allowed: canScoreAssessments,
  },

  // Users
  { method: "GET", path: "/api/users", allowed: canManageUsers },
  { method: "POST", path: "/api/users", allowed: canAddUsers, body: () => ({}), sessionOnly: true },
  { method: "PATCH", path: `/api/users/${MISSING}`, allowed: canManageUsers, body: () => ({}), sessionOnly: true },
  { method: "DELETE", path: `/api/users/${MISSING}`, allowed: canDeleteUsers, sessionOnly: true },
  { method: "POST", path: "/api/users/invites", allowed: canManageUsers, body: () => ({}), sessionOnly: true },
  { method: "POST", path: "/api/invites/accept", allowed: true, body: () => ({}), sessionOnly: true },
  { method: "GET", path: "/api/users/test-accounts", allowed: canSearchTestAccounts },
  { method: "POST", path: "/api/users/test-accounts", allowed: canImpersonate, body: () => ({}), sessionOnly: true },
  { method: "POST", path: `/api/users/test-accounts/${MISSING}/reset`, allowed: canImpersonate, sessionOnly: true },

  // Components
  { method: "GET", path: "/api/components", allowed: canUseWorkshops },
  { method: "GET", path: "/api/component-sets", allowed: canContributeComponents },
  { method: "POST", path: "/api/component-sets", allowed: canContributeComponents, body: () => ({}) },
  { method: "GET", path: `/api/component-sets/${MISSING}`, allowed: canContributeComponents },
  { method: "POST", path: `/api/component-sets/${MISSING}/submit`, allowed: canContributeComponents },
  { method: "POST", path: `/api/component-sets/${MISSING}/approve`, allowed: canPublishComponents },
  { method: "POST", path: "/api/components/validate", allowed: canContributeComponents, body: () => ({}) },

  // Frame sign-in: the popup's ticket, and the claim a framed page trades it in with.
  { method: "POST", path: "/api/frame-session/ticket", allowed: true, sessionOnly: true },
  { method: "POST", path: "/api/frame-session/claim", allowed: "public", body: () => ({}) },

  // Event guides
  { method: "GET", path: "/api/lab-guides", allowed: "public" },
  { method: "GET", path: `/api/lab-guides/${MISSING}`, allowed: "public" },
  { method: "POST", path: "/api/lab-guides", allowed: canManageLabGuides, body: () => ({}) },
  { method: "PATCH", path: `/api/lab-guides/${MISSING}`, allowed: canManageLabGuides, body: () => ({}) },
  { method: "DELETE", path: `/api/lab-guides/${MISSING}`, allowed: canManageLabGuides },
  { method: "GET", path: `/api/lab-guides/${MISSING}/preview`, allowed: canManageLabGuides },
  { method: "POST", path: "/api/lab-guides/preview", allowed: canManageLabGuides, body: () => ({}) },
  { method: "POST", path: "/api/lab-guides/image-refs", allowed: canManageLabGuides, body: () => ({}) },
  { method: "GET", path: "/api/lab-images", allowed: canManageLabGuides },
  { method: "POST", path: "/api/lab-images", allowed: canManageLabGuides, body: form },
  { method: "GET", path: `/api/lab-images/${MISSING}`, allowed: "public" },
  { method: "PATCH", path: `/api/lab-images/${MISSING}`, allowed: canManageLabGuides, body: () => ({}) },
  { method: "DELETE", path: `/api/lab-images/${MISSING}`, allowed: canManageLabGuides },
  { method: "GET", path: "/api/lab-workshops", allowed: "public" },
  { method: "GET", path: `/api/lab-workshops/${MISSING}`, allowed: "public" },
  { method: "POST", path: "/api/lab-workshops", allowed: canManageLabGuides, body: () => ({}) },
  { method: "PATCH", path: `/api/lab-workshops/${MISSING}`, allowed: canManageLabGuides, body: () => ({}) },
  { method: "DELETE", path: `/api/lab-workshops/${MISSING}`, allowed: canManageLabGuides },
  { method: "POST", path: `/api/lab-workshops/${MISSING}/guides`, allowed: canManageLabGuides, body: () => ({}) },

  // Mimir map: the map, its videos and the coach are everyone's; importing the map, a Training Administrator's.
  { method: "GET", path: "/api/mimir/map", allowed: true },
  { method: "POST", path: "/api/mimir/map/import", allowed: canManageMimir, body: form },
  { method: "GET", path: "/api/mimir/map/versions", allowed: canManageMimir },
  { method: "GET", path: "/api/mimir/map/versions/999999", allowed: canManageMimir },
  { method: "POST", path: "/api/mimir/map/versions", allowed: canManageMimir, body: () => ({}) },
  { method: "GET", path: "/api/mimir/map/slides/999", allowed: true },
  { method: "GET", path: `/api/mimir/map/concepts/${MISSING}/video`, allowed: true },
  { method: "PUT", path: `/api/mimir/map/concepts/${MISSING}/video`, allowed: true, body: () => ({}) },
  { method: "GET", path: "/api/mimir/coach", allowed: true },
  { method: "POST", path: "/api/mimir/coach", allowed: true, body: () => ({}) },
  // Each persona's own coach conversation, which none of them has.
  { method: "DELETE", path: "/api/mimir/coach", allowed: true },

  // Mimir Studio: reading decks into the map and making videos, for whoever is both an Assessments and a Training Administrator.
  { method: "POST", path: "/api/mimir/studio/decks", allowed: canRunMimirStudio, body: () => ({}) },
  { method: "POST", path: `/api/mimir/studio/decks/${MISSING}/start`, allowed: canRunMimirStudio },
  { method: "GET", path: `/api/mimir/studio/decks/${MISSING}/slides/1`, allowed: canRunMimirStudio },
  { method: "POST", path: `/api/mimir/studio/decks/${MISSING}/publish`, allowed: canRunMimirStudio },
  { method: "POST", path: `/api/mimir/studio/decks/${MISSING}/discard`, allowed: canRunMimirStudio },
  { method: "POST", path: `/api/mimir/studio/concepts/${MISSING}/regenerate`, allowed: canRunMimirStudio },
  { method: "GET", path: "/api/mimir/studio/jobs", allowed: canRunMimirStudio },
  { method: "GET", path: `/api/mimir/studio/jobs/${MISSING}`, allowed: canRunMimirStudio },

  // Coach Canary's profile, experiences and settings: each person's own, and the settings Training Administrators'.
  { method: "GET", path: "/api/mimir/experiences", allowed: true },
  // An empty body is not a run of any experience, so this records nothing.
  { method: "POST", path: "/api/mimir/experiences", allowed: true, body: () => ({}) },
  { method: "GET", path: "/api/mimir/experiences/report", allowed: canManageMimir },
  { method: "GET", path: "/api/mimir/slide-feedback", allowed: canManageMimir },
  // An empty body is no rating, so this saves nothing.
  { method: "POST", path: "/api/mimir/slide-feedback", allowed: true, body: () => ({}) },
  { method: "GET", path: "/api/mimir/me", allowed: true },
  { method: "PUT", path: "/api/mimir/me", allowed: true, body: () => ({}) },
  { method: "GET", path: "/api/mimir/settings", allowed: canManageMimir },
  { method: "PUT", path: "/api/mimir/settings", allowed: canManageMimir, body: () => ({}) },

  // Everyone's own
  { method: "GET", path: "/api/me", allowed: true },
  { method: "PATCH", path: "/api/me", allowed: true, body: () => ({ themePreference: "bogus" }) },
  // Each part is left out for a persona without its area, rather than refused.
  { method: "GET", path: "/api/welcome/live-training", allowed: true },
  { method: "GET", path: "/api/welcome/next-classes", allowed: canUseEvals },
  { method: "GET", path: "/api/welcome/upcoming-sessions", allowed: true },
  { method: "GET", path: "/api/welcome/upcoming-events", allowed: true },
  { method: "GET", path: "/api/me/impersonation", allowed: true, sessionOnly: true },
  { method: "POST", path: "/api/me/impersonation", allowed: canImpersonate, body: () => ({}), sessionOnly: true },
  // Nobody here is impersonating anyone, so ending it changes nothing.
  { method: "DELETE", path: "/api/me/impersonation", allowed: true, sessionOnly: true },
  { method: "GET", path: "/api/me/org-secrets", allowed: true },
  { method: "GET", path: "/api/me/flag-groups", allowed: true },
  { method: "POST", path: "/api/me/flag-groups", allowed: true, body: () => ({}) },
  { method: "PATCH", path: `/api/me/flag-groups/${MISSING}`, allowed: true, body: () => ({}) },
  { method: "DELETE", path: `/api/me/flag-groups/${MISSING}`, allowed: true },
  { method: "GET", path: "/api/me/templates", allowed: true },
  { method: "GET", path: "/api/me/harness-tokens", allowed: true },
  { method: "GET", path: "/api/me/checklist", allowed: true },
  { method: "GET", path: "/api/me/mentions", allowed: true },
  { method: "POST", path: "/api/transcription/token", allowed: true, unconfigured: true },
  { method: "POST", path: "/api/transcription/transcribe", allowed: true, body: form },
  { method: "GET", path: "/api/tokens", allowed: true, sessionOnly: true },
  { method: "POST", path: "/api/tokens", allowed: true, body: () => ({}), sessionOnly: true },
  { method: "DELETE", path: `/api/tokens/${MISSING}`, allowed: true, sessionOnly: true },

  // Page tours. A tour's gate is the administrator of its page, named by the pattern.
  { method: "GET", path: "/api/tours/match?path=/events", allowed: true },
  { method: "PUT", path: "/api/tours?pattern=/scheduler", allowed: (a) => canEditTour(a, "/scheduler"), body: () => ({}) },
  { method: "PUT", path: "/api/tours?pattern=/evals", allowed: (a) => canEditTour(a, "/evals"), body: () => ({}) },
  // No page has this pattern, so it is a platform administrator's, and there is no tour there to remove.
  { method: "DELETE", path: "/api/tours?pattern=/wo-test-no-tour", allowed: (a) => canEditTour(a, "/wo-test-no-tour") },
  { method: "POST", path: "/api/tours/seen", allowed: true, body: () => ({}) },
  { method: "DELETE", path: "/api/tours/seen", allowed: true },
];

type Via = "session" | "token";

function refusal(route: RouteCase, who: Who, via: Via): 401 | 403 | null {
  if (route.allowed === "public") return null;
  if (who === SIGNED_OUT) return 401;
  if (via === "token" && route.sessionOnly) return 401;
  if (route.allowed === true) return null;
  return route.allowed(PERSONAS[who]) ? null : 403;
}

// Run once as each persona's session and once as their token: a token stands
// in for its owner everywhere except the routes marked session-only.
for (const via of ["session", "token"] as const)
  describe(`API routes, by ${via}`, () => {
    const callers = via === "session" ? [SIGNED_OUT, ...PERSONA_NAMES] : PERSONA_NAMES;
    for (const who of callers as Who[]) {
      test(label(who), async () => {
        const wrong: string[] = [];
        for (const route of ROUTES) {
          const want = refusal(route, who, via);
          if (want === null && route.denyOnly) continue;

          const as = via === "token" && who ? { bearer: tokens[who] } : who;
          const { status, body } = await send(as, route.method, route.path, route.body?.());
          const name = `${route.method} ${route.path}`;
          if (want !== null && status !== want) {
            wrong.push(`${name}: got ${status}, want ${want}`);
          } else if (want === null && (status === 401 || status === 403)) {
            wrong.push(`${name}: refused with ${status}, want it let through`);
          } else if (status >= 500 && !(route.unconfigured && status === 503)) {
            // Past the gate, but broken: a route that 500s on a rejected body
            // has a bug of its own, and would hide a gate that let it through.
            wrong.push(`${name}: ${status} ${body.slice(0, 200)}`);
          }
        }
        assert.deepEqual(wrong, []);
      });
    }
  });

describe("someone named on an event", () => {
  // The matrix asks about an id that names nothing; these ask about the events
  // the seed names eventGuest (View) and eventEditor (Edit) on.
  const eventOf = async (p: Persona) => {
    const [row] = await db
      .select({ id: sql<string>`${additionalStaff.eventId}` })
      .from(additionalStaff)
      .where(and(isNotNull(additionalStaff.eventId), eq(additionalStaff.email, people[p].email.toLowerCase())));
    return row!.id;
  };

  test("opens the event at their level, and no other event", async () => {
    const guestEvent = await eventOf("eventGuest");
    const editorEvent = await eventOf("eventEditor");
    const checks: [Who, string, string, unknown, number][] = [
      ["eventGuest", "GET", `/api/events/${guestEvent}`, undefined, 200],
      ["eventGuest", "GET", `/events/${guestEvent}/schedule`, undefined, 200],
      ["eventGuest", "GET", `/events/${guestEvent}/roster`, undefined, 200],
      // Someone else's org takes being able to search employees; no such leader is a 404 for whoever may.
      ["eventGuest", "GET", `/api/events/${guestEvent}/roster?org=nobody@example.test`, undefined, 403],
      ["eventEditor", "GET", `/api/events/${editorEvent}/roster?org=nobody@example.test`, undefined, 404],
      ["eventGuest", "GET", `/events/${guestEvent}/summary`, undefined, 200],
      ["eventGuest", "GET", `/api/events/${guestEvent}/rsvp/summary`, undefined, 200],
      // Survey results are for everyone who can view the event; sending them takes Edit.
      ["eventGuest", "GET", `/events/${guestEvent}/responses/survey`, undefined, 200],
      ["eventGuest", "GET", `/api/events/${guestEvent}/survey-results`, undefined, 200],
      ["eventGuest", "GET", `/api/events/${guestEvent}/surveys`, undefined, 200],
      ["eventGuest", "POST", `/api/events/${guestEvent}/surveys`, {}, 403],
      ["eventGuest", "POST", `/api/events/${guestEvent}/superlatives`, undefined, 403],
      ["eventEditor", "POST", `/api/events/${editorEvent}/surveys`, {}, 400],
      ["eventGuest", "PATCH", `/api/events/${guestEvent}`, { location: "e2e" }, 403],
      ["eventGuest", "GET", `/api/events/${editorEvent}`, undefined, 404],
      ["eventEditor", "PATCH", `/api/events/${editorEvent}`, { location: "America/Chicago" }, 200],
      // Only an Events Administrator grants Admin, or deletes an event.
      ["eventEditor", "PATCH", `/api/events/${editorEvent}`, { access: [{ email: "someone@example.com", level: "admin" }] }, 403],
      ["eventEditor", "DELETE", `/api/events/${editorEvent}`, undefined, 403],
      ["nobody", "GET", `/api/events/${guestEvent}`, undefined, 404],
      ["nobody", "GET", `/events/${guestEvent}/schedule`, undefined, 404],
      ["eventsManager", "GET", `/api/events/${guestEvent}`, undefined, 200],
      ["eventsManager", "PATCH", `/api/events/${guestEvent}`, { location: "e2e" }, 403],
    ];
    const wrong: string[] = [];
    for (const [who, method, path, body, want] of checks) {
      const { status } = await send(who, method, path, body);
      if (status !== want) wrong.push(`${label(who)} ${method} ${path}: got ${status}, want ${want}`);
    }
    assert.deepEqual(wrong, []);
  });

  test("lists only the events they are named on", async () => {
    const { body } = await send("eventGuest", "GET", "/api/events?past=1");
    const ids = (JSON.parse(body) as { events: { id: string }[] }).events.map((e) => e.id);
    assert.deepEqual(ids, [await eventOf("eventGuest")]);
  });
});

describe("a guest judge in the Scheduler", () => {
  // The matrix asks about an id that names nothing, which a judge is refused
  // like anyone without a training role; these ask about the active bootcamp,
  // which a judge reads, and the routes behind its schedule.
  const reads = () => [
    `/api/scheduler/bootcamps/${bootcampId}`,
    `/api/scheduler/bootcamps/${bootcampId}/schedule`,
    `/api/scheduler/bootcamps/${bootcampId}/checklist`,
    `/api/scheduler/bootcamps/${bootcampId}/checklist/btc/1`,
    `/api/scheduler/bootcamps/${bootcampId}/surveys`,
    `/api/scheduler/bootcamps/${bootcampId}/superlatives`,
    `/api/scheduler/bootcamps/${bootcampId}/attendees?track=btc`,
  ];

  test("reads the active bootcamp's schedule, by session and by token", async () => {
    const wrong: string[] = [];
    for (const as of ["activeBootcampStaff", { bearer: tokens.activeBootcampStaff }] as const) {
      for (const path of reads()) {
        const { status } = await send(as, "GET", path);
        if (status !== 200) wrong.push(`${typeof as === "string" ? "session" : "token"} GET ${path}: got ${status}`);
      }
    }
    assert.deepEqual(wrong, []);
  });

  test("still changes nothing in it", async () => {
    const { status } = await send("activeBootcampStaff", "PATCH", `/api/scheduler/bootcamps/${bootcampId}`, {});
    assert.equal(status, 403);
  });
});

describe("the shared OAuth callback", () => {
  // A connection's state goes to the connection; anything else is Auth.js's
  // sign-in, which must behave for everyone exactly as it did before.
  test("leaves a sign-in state to Auth.js, signed in or not", async () => {
    const wrong: string[] = [];
    for (const who of [SIGNED_OUT, ...PERSONA_NAMES] as Who[]) {
      const { status, location } = await send(who, "GET", "/api/auth/callback/google?state=eyJhbGciOiJkaXIifQ.x&code=x");
      if (status < 300 || status >= 400 || location?.startsWith("/evals-settings") || location?.startsWith("/scheduler/active")) {
        wrong.push(`${label(who)}: got ${status} → ${location}`);
      }
    }
    assert.deepEqual(wrong, []);
  });

  test("sends a connection back to the page that started it, and refuses a purpose it does not know", async () => {
    const back = await send("platform", "GET", "/api/auth/callback/google?state=wo.google-meetings.stale&code=x");
    assert.deepEqual([back.status, back.location], [307, "/admin-settings/connectors"]);
    const unknown = await send("platform", "GET", "/api/auth/callback/google?state=wo.nothing.x&code=x");
    assert.equal(unknown.status, 400);
  });
});

describe("Slack's slash commands", () => {
  // Slack's signature is the only way in: no session, and no unsigned post, gets past it.
  test("refuses every session and an unsigned post", async () => {
    const wrong: string[] = [];
    for (const who of [SIGNED_OUT, ...PERSONA_NAMES]) {
      const { status } = await send(who, "POST", "/api/slack/commands", {});
      if (status !== 401) wrong.push(`${label(who as Who)}: got ${status}`);
    }
    assert.deepEqual(wrong, []);
  });
});

describe("Slack's Events API", () => {
  // Slack's signature is the only way in, as for the slash commands.
  test("refuses every session and an unsigned post", async () => {
    const wrong: string[] = [];
    for (const who of [SIGNED_OUT, ...PERSONA_NAMES]) {
      const { status } = await send(who, "POST", "/api/slack/events", {});
      if (status !== 401) wrong.push(`${label(who as Who)}: got ${status}`);
    }
    assert.deepEqual(wrong, []);
  });
});

describe("the Timed Jobs dispatcher's tick", () => {
  // Cloud Scheduler's OIDC token is the only way in: no session, and no token
  // that is not Google's, gets past it.
  test("refuses every session and a forged token", async () => {
    const wrong: string[] = [];
    const forged = { bearer: "not-a-google-token" };
    for (const who of [SIGNED_OUT, ...PERSONA_NAMES, forged]) {
      const { status } = await send(who, "POST", "/api/settings/timed-jobs/tick");
      if (status !== 401) wrong.push(`${who === forged ? "forged token" : label(who as Who)}: got ${status}`);
    }
    assert.deepEqual(wrong, []);
  });
});

describe("the production import's finish step", () => {
  // Called by QA's import job with runner-sa's OIDC token, after the restore
  // has emptied the sessions table. Nothing else gets past it.
  test("refuses every session and a forged token", async () => {
    const wrong: string[] = [];
    const forged = { bearer: "not-a-google-token" };
    for (const who of [SIGNED_OUT, ...PERSONA_NAMES, forged]) {
      const { status } = await send(who, "POST", "/api/backups/production/finish", {});
      if (status !== 401) wrong.push(`${who === forged ? "forged token" : label(who as Who)}: got ${status}`);
    }
    assert.deepEqual(wrong, []);
  });
});

describe("events over the API", () => {
  test("each persona reaches exactly the events their roles cover", async () => {
    const wrong: string[] = [];
    for (const p of PERSONA_NAMES) {
      const a = PERSONAS[p];
      for (const [which, runId, reachable] of [
        ["own", ownRun[p], canUseWorkshops(a)],
        ["alice's", aliceRun, canSeeAllWorkshops(a)],
      ] as const) {
        // Asking to end or retry a scheduled event is refused as "not running"
        // once it is found, so any answer but 404 means the lookup reached it.
        for (const [method, suffix] of [
          ["GET", ""],
          ["POST", "/retry"],
          ["POST", "/retry-teardown"],
        ] as const) {
          const { status } = await send(p, method, `/api/runs/${runId}${suffix}`);
          if ((status !== 404) !== reachable || status >= 500 || status === 401 || status === 403) {
            wrong.push(`${p} ${method} ${which}${suffix}: got ${status}, want reachable=${reachable}`);
          }
        }
      }
    }
    assert.deepEqual(wrong, []);
  });

  test("an event nobody has is 404 to everyone, platform administrators included", async () => {
    assert.equal((await send("platform", "GET", `/api/runs/${MISSING}`)).status, 404);
  });
});

describe("personal access tokens", () => {
  let contributorToken: string;
  let nobodyToken: string;

  before(async () => {
    const mint = async (p: Persona) => {
      const result = await mintToken(people[p].id, "e2e");
      assert.ok(result.ok);
      return result.token.token;
    };
    contributorToken = await mint("contributor");
    nobodyToken = await mint("nobody");
  });

  test("stand in for their owner on the routes that take one", async () => {
    assert.equal((await send({ bearer: contributorToken }, "GET", "/api/component-sets")).status, 200);
    const validate = await send({ bearer: contributorToken }, "POST", "/api/components/validate", {});
    assert.ok(![401, 403].includes(validate.status), `validate: ${validate.status}`);
  });

  test("carry their owner's roles, so a token is refused what its owner is", async () => {
    assert.equal((await send({ bearer: nobodyToken }, "GET", "/api/component-sets")).status, 403);
  });

  test("an unknown token is signed out", async () => {
    assert.equal((await send({ bearer: `wo_${"0".repeat(16)}_nope` }, "GET", "/api/component-sets")).status, 401);
  });

  test("are not accepted where only a browser session is", async () => {
    for (const [method, path] of [
      ["GET", "/api/tokens"],
      ["POST", "/api/tokens"],
      ["POST", "/api/backups"],
    ]) {
      const { status } = await send({ bearer: contributorToken }, method!, path!, method === "GET" ? undefined : {});
      assert.equal(status, 401, `${method} ${path}`);
    }
  });

  test("a revoked token is signed out at once", async () => {
    const minted = await mintToken(people.operator.id, "e2e revoke");
    assert.ok(minted.ok);
    const bearer = { bearer: minted.token.token };
    assert.equal((await send(bearer, "GET", "/api/runs")).status, 200);
    await revokeToken(people.operator.id, minted.token.id);
    assert.equal((await send(bearer, "GET", "/api/runs")).status, 401);
  });
});

// ─── Changing roles ─────────────────────────────────────────────────────────

describe("PATCH /api/users/:id", () => {
  const patch = (who: Persona, id: string, body: unknown) => send(who, "PATCH", `/api/users/${id}`, body);

  test("a workshop administrator sets workshop roles, and only workshop roles", async () => {
    const target = await scope.createUser("u_target1", PERSONAS.operator);
    assert.equal((await patch("workshopAdmin", target.id, { area: "workshop", role: "manager" })).status, 200);
    assert.equal((await readRoles(target.id))?.workshop, "manager");

    assert.equal((await patch("workshopAdmin", target.id, { area: "training", role: "viewer" })).status, 403);
    assert.equal((await patch("workshopAdmin", target.id, { area: "platform", value: true })).status, 403);
    assert.deepEqual(await readRoles(target.id), {
      workshop: "manager",
      training: null,
      assessments: null,
      platform: false,
      activeBootcampStaff: false,
      manager: false,
      participating: false,
      events: null,
      eventStaff: null,
      bootcampStaff: null,
    });
  });

  test("a training administrator sets training roles, and only training roles", async () => {
    const target = await scope.createUser("u_target2", PERSONAS.operator);
    assert.equal((await patch("trainingAdmin", target.id, { area: "training", role: "viewer" })).status, 200);
    assert.equal((await patch("trainingAdmin", target.id, { area: "workshop", role: "manager" })).status, 403);
    assert.equal((await patch("trainingAdmin", target.id, { area: "assessments", role: "viewer" })).status, 403);
    assert.deepEqual(await readRoles(target.id), {
      workshop: "operator",
      training: "viewer",
      assessments: null,
      platform: false,
      activeBootcampStaff: false,
      manager: false,
      participating: false,
      events: null,
      eventStaff: null,
      bootcampStaff: null,
    });
  });

  test("an eVals administrator sets eVals roles, and only eVals roles", async () => {
    const target = await scope.createUser("u_target6", PERSONAS.operator);
    assert.equal((await patch("assessmentsAdmin", target.id, { area: "assessments", role: "viewer" })).status, 200);
    assert.equal((await patch("assessmentsAdmin", target.id, { area: "workshop", role: "manager" })).status, 403);
    assert.equal((await patch("assessmentsAdmin", target.id, { area: "training", role: "viewer" })).status, 403);
    assert.deepEqual(await readRoles(target.id), {
      workshop: "operator",
      training: null,
      assessments: "viewer",
      platform: false,
      activeBootcampStaff: false,
      manager: false,
      participating: false,
      events: null,
      eventStaff: null,
      bootcampStaff: null,
    });
  });

  test("an Events administrator sets Events roles, and only Events roles", async () => {
    const target = await scope.createUser("u_target_events", PERSONAS.operator);
    assert.equal((await patch("eventsAdmin", target.id, { area: "events", role: "manager" })).status, 200);
    assert.equal((await patch("eventsAdmin", target.id, { area: "workshop", role: "manager" })).status, 403);
    assert.equal((await patch("eventsAdmin", target.id, { area: "training", role: "viewer" })).status, 403);
    assert.equal((await patch("workshopAdmin", target.id, { area: "events", role: "administrator" })).status, 403);
    assert.deepEqual(await readRoles(target.id), {
      workshop: "operator",
      training: null,
      assessments: null,
      events: "manager",
      platform: false,
      activeBootcampStaff: false,
      manager: false,
      participating: false,
      eventStaff: null,
      bootcampStaff: null,
    });
  });

  test("Diagnostic is no longer an area of its own: a Diagnostic role is refused, and the assessments role carries it", async () => {
    const target = await scope.createUser("u_target7", PERSONAS.operator);
    assert.equal((await patch("assessmentsAdmin", target.id, { area: "iris", role: "taker" })).status, 400);
    assert.equal((await patch("platform", target.id, { area: "iris", role: "administrator" })).status, 400);
    assert.equal((await patch("assessmentsAdmin", target.id, { area: "assessments", role: "viewer" })).status, 200);
    assert.equal((await readRoles(target.id))?.assessments, "viewer");
  });

  test("a platform administrator sets anything, on anyone", async () => {
    const target = await scope.createUser("u_target3", PERSONAS.nobody);
    for (const body of [
      { area: "workshop", role: "administrator" },
      { area: "training", role: "administrator" },
      { area: "assessments", role: "administrator" },
      { area: "events", role: "administrator" },
      { area: "platform", value: true },
    ]) {
      assert.equal((await patch("platform", target.id, body)).status, 200, JSON.stringify(body));
    }
    assert.deepEqual(await readRoles(target.id), {
      workshop: "administrator",
      training: "administrator",
      assessments: "administrator",
      platform: true,
      activeBootcampStaff: false,
      manager: false,
      participating: false,
      events: "administrator",
      eventStaff: null,
      bootcampStaff: null,
    });
  });

  test("only a platform administrator touches another one", async () => {
    const target = await scope.createUser("u_target4", PERSONAS.platform);
    assert.equal((await patch("workshopAdmin", target.id, { area: "workshop", role: "none" })).status, 403);
    assert.equal((await patch("trainingAdmin", target.id, { area: "training", role: null })).status, 403);
    assert.equal((await patch("assessmentsAdmin", target.id, { area: "assessments", role: null })).status, 403);
    assert.deepEqual(await readRoles(target.id), PERSONAS.platform);
  });

  test("nobody changes their own roles", async () => {
    for (const p of ["workshopAdmin", "trainingAdmin", "assessmentsAdmin", "platform"] as const) {
      const body =
        p === "trainingAdmin"
          ? { area: "training", role: null }
          : p === "assessmentsAdmin"
            ? { area: "assessments", role: null }
            : { area: "workshop", role: "none" };
      assert.equal((await patch(p, people[p].id, body)).status, 409, p);
      assert.deepEqual(await readRoles(people[p].id), PERSONAS[p]);
    }
  });

  test("a SITE_ADMIN_EMAILS address keeps platform administration", async () => {
    const target = await scope.createUser("u_boot", PERSONAS.platform, E2E_BOOTSTRAP_EMAILS[0]);
    assert.equal((await patch("platform", target.id, { area: "platform", value: false })).status, 409);
    assert.equal((await readRoles(target.id))?.platform, true);
  });

  test("an unknown user is 404, and a malformed change is 400", async () => {
    assert.equal((await patch("platform", MISSING, { area: "workshop", role: "manager" })).status, 404);
    const target = await scope.createUser("u_target5", PERSONAS.operator);
    for (const body of [
      { area: "workshop", role: "owner" },
      { area: "assessments", role: "manager" },
      { area: "iris", role: "taker" },
      { area: "platform" },
      { role: "manager" },
      null,
    ]) {
      assert.equal((await patch("platform", target.id, body)).status, 400, JSON.stringify(body));
    }
  });
});

describe("a Diagnostic sitting, over HTTP", () => {
  // Grading is on the server, and only an Assessments Administrator is told the level.
  async function sit(who: Persona) {
    assert.equal((await send(who, "PUT", "/api/diagnostic/me/track", { track: "AE" })).status, 200);
    const started = await send(who, "POST", "/api/diagnostic/sittings", { subject: "pipegen" });
    assert.equal(started.status, 201, started.body);
    let sitting = JSON.parse(started.body).sitting as { attemptId: string; number: number; question: object };
    for (let guard = 0; guard < 20; guard++) {
      assert.deepEqual(Object.keys(sitting.question).sort(), ["kind", "options", "stem"], "no id, answer or level is sent");
      const res = await send(who, "POST", `/api/diagnostic/sittings/${sitting.attemptId}/answers`, {
        number: sitting.number,
        choice: -1,
      });
      assert.equal(res.status, 200, res.body);
      assert.doesNotMatch(res.body, /-l[123]-|"level"|"answer"/, "nothing sent spells a question's level");
      const body = JSON.parse(res.body);
      if (body.done) return body as Record<string, unknown>;
      sitting = body.sitting;
    }
    throw new Error("the sitting never finished");
  }

  const pipegen = async (who: Persona) =>
    (
      JSON.parse((await send(who, "GET", "/api/diagnostic/me")).body).subjects as { key: string; status?: string; placement?: number }[]
    ).find((s) => s.key === "pipegen");

  test("a taker is told the sitting is over, never their level", async () => {
    assert.equal((await send("assessmentsAdmin", "POST", "/api/diagnostic/questions/approve-drafts", { subject: "pipegen" })).status, 200);
    const done = await sit("participant");
    assert.ok(!("placement" in done) && !("confidence" in done), JSON.stringify(done));
    assert.ok(!("placement" in (await pipegen("participant"))!));
  });

  test("a Diagnostic administrator added as a Participant sits like anyone, never sees their level, and loses the tests when removed", async () => {
    const email = { email: people.assessmentsAdmin.email };
    const unassigned = async () =>
      (await send("assessmentsAdmin", "GET", "/diagnostic/tests")).body.includes("No Tests currently assigned to you.");
    assert.equal(await unassigned(), true, "not a Participant yet");
    assert.equal((await send("assessmentsAdmin", "POST", "/api/diagnostic/participants", email)).status, 201);
    try {
      assert.equal(await unassigned(), false);
      const done = await sit("assessmentsAdmin");
      assert.ok(!("placement" in done) && !("confidence" in done), "an administrator is told no level either");
      assert.equal((await pipegen("assessmentsAdmin"))?.status, "completed");
      assert.ok(!("placement" in (await pipegen("assessmentsAdmin"))!));
    } finally {
      assert.equal((await send("assessmentsAdmin", "DELETE", "/api/diagnostic/participants", email)).status, 200);
    }
    assert.equal(await unassigned(), true);
  });
});

describe("invite links", () => {
  const create = (who: Persona, grant: unknown) => send(who, "POST", "/api/users/invites", grant);
  const accept = (cookie: string, token: string) => send({ cookie }, "POST", "/api/invites/accept", { token });

  async function link(who: Persona, grant: unknown) {
    const res = await create(who, grant);
    assert.equal(res.status, 201, res.body);
    const { path } = JSON.parse(res.body) as { path: string };
    assert.match(path, /^\/invite\/[A-Za-z0-9_-]{32}$/);
    return path;
  }

  test("someone with no access signs in, opens the link, and gets its roles", async () => {
    const path = await link("workshopAdmin", { workshopRole: "manager", trainingRole: null });
    const newcomer = await scope.createUser("inv_newcomer", PERSONAS.nobody);
    const cookie = await createSession(newcomer.id);

    const page = await send({ cookie }, "GET", path);
    assert.equal(page.status, 200);
    assert.deepEqual(await readRoles(newcomer.id), PERSONAS.nobody, "opening the page grants nothing");

    const res = await accept(cookie, path.split("/").pop()!);
    assert.equal(res.status, 200, res.body);
    assert.deepEqual(JSON.parse(res.body), { applied: true, home: "/workshops" });
    assert.deepEqual(await readRoles(newcomer.id), {
      workshop: "manager",
      training: null,
      assessments: null,
      platform: false,
      activeBootcampStaff: false,
      manager: false,
      participating: false,
      events: null,
      eventStaff: null,
      bootcampStaff: null,
    });
    assert.equal((await send({ cookie }, "GET", "/workshops")).status, 200);
  });

  test("signed out, the link goes through sign-in and back", async () => {
    const path = await link("workshopAdmin", { workshopRole: "operator", trainingRole: null });
    const res = await fetch(`${server.baseUrl}${path}`, { redirect: "manual" });
    assert.ok(isRedirect(res.status), String(res.status));
    const to = new URL(res.headers.get("location")!, server.baseUrl);
    assert.equal(to.pathname, "/signin");
    assert.equal(to.searchParams.get("callbackUrl"), path);
  });

  test("someone who already has access keeps what they have", async () => {
    const path = await link("platform", { workshopRole: "administrator", trainingRole: "administrator" });
    const res = await accept(cookies.operator, path.split("/").pop()!);
    assert.equal(res.status, 200, res.body);
    assert.equal(JSON.parse(res.body).applied, false);
    assert.deepEqual(await readRoles(people.operator.id), PERSONAS.operator);
  });

  test("an administrator links only the areas they administer", async () => {
    assert.equal((await create("trainingAdmin", { workshopRole: "operator", trainingRole: null })).status, 403);
    assert.equal((await create("workshopAdmin", { workshopRole: null, trainingRole: "viewer" })).status, 403);
    assert.equal((await create("trainingAdmin", { workshopRole: null, trainingRole: "viewer" })).status, 201);
    assert.equal((await create("trainingAdmin", { workshopRole: null, trainingRole: null, assessmentsRole: "viewer" })).status, 403);
    assert.equal((await create("assessmentsAdmin", { workshopRole: null, trainingRole: null, assessmentsRole: "viewer" })).status, 201);
  });

  test("an eVals link lands its newcomer on eVals", async () => {
    const path = await link("assessmentsAdmin", { workshopRole: null, trainingRole: null, assessmentsRole: "viewer" });
    const newcomer = await scope.createUser("inv_evals", PERSONAS.nobody);
    const cookie = await createSession(newcomer.id);
    const res = await accept(cookie, path.split("/").pop()!);
    assert.equal(res.status, 200, res.body);
    assert.deepEqual(JSON.parse(res.body), { applied: true, home: "/evals" });
    assert.equal((await readRoles(newcomer.id))?.assessments, "viewer");
    assert.equal((await send({ cookie }, "GET", EVALS_TABS[0]!.href)).status, 200);
  });

  test("an assessments link does not open Diagnostic: only being a Participant does", async () => {
    const path = await link("assessmentsAdmin", { workshopRole: null, trainingRole: null, assessmentsRole: "viewer" });
    const newcomer = await scope.createUser("inv_iris", PERSONAS.nobody);
    const cookie = await createSession(newcomer.id);
    const res = await accept(cookie, path.split("/").pop()!);
    assert.equal(res.status, 200, res.body);
    assert.equal((await send({ cookie }, "GET", "/diagnostic/tests")).status, 404);
  });

  test("a link that grants nothing, or platform administration, is not made", async () => {
    for (const body of [
      { workshopRole: "none", trainingRole: null },
      { workshopRole: null, trainingRole: null },
      { workshopRole: null, trainingRole: null, assessmentsRole: null },
      // Diagnostic has no role of its own to grant any more.
      { workshopRole: null, trainingRole: null, assessmentsRole: null, irisRole: "taker" },
      { workshopRole: "operator", trainingRole: null, platform: true },
    ]) {
      const res = await create("platform", body);
      if ("platform" in body) {
        // An unknown key is dropped, never honoured: the link grants the rest.
        const token = JSON.parse(res.body).path.split("/").pop();
        const newcomer = await scope.createUser("inv_plat", PERSONAS.nobody);
        await accept(await createSession(newcomer.id), token);
        assert.equal((await readRoles(newcomer.id))?.platform, false);
      } else {
        assert.equal(res.status, 400, JSON.stringify(body));
      }
    }
  });

  test("an unknown link is 404", async () => {
    assert.equal((await accept(cookies.nobody, "A".repeat(32))).status, 404);
  });
});

describe("the audit trail", () => {
  /** Rows the matrix wrote are the platform persona's too; a marker finds only this test's. */
  async function find(marker: string) {
    const res = await send("platform", "GET", `/api/audit?q=${marker}`);
    assert.equal(res.status, 200, res.body);
    return JSON.parse(res.body) as {
      events: {
        actorId: string | null;
        via: string;
        action: string;
        outcome: string;
        status: number;
        detail: { body?: Record<string, unknown>; error?: string } | null;
      }[];
      page: number;
      hasMore: boolean;
    };
  }

  test("records a change, a refusal and a failure, with secrets redacted, and not a 401", async () => {
    const marker = `wo_test_audit_${randomUUID().slice(0, 8)}`;
    const body = { title: 1, list: "nope", domain: 1, note: marker, password: "hunter2" };
    assert.equal((await send({ bearer: tokens.platform }, "POST", "/api/evals/titles", body)).status, 400);
    assert.equal((await send("nobody", "POST", "/api/evals/titles", body)).status, 403);
    assert.equal((await send(SIGNED_OUT, "POST", "/api/evals/titles", body)).status, 401);
    // Session-only: it calls auth() itself, so the wrapper has to find the caller afterwards.
    assert.equal((await send("platform", "POST", "/api/settings/domains", body)).status, 400);

    const { events, page, hasMore } = await find(marker);
    assert.deepEqual([page, hasMore], [1, false]);
    assert.deepEqual(events.map((e) => [e.via, e.action, e.outcome, e.status]).sort(), [
      ["session", "POST /api/evals/titles", "denied", 403],
      ["session", "POST /api/settings/domains", "failed", 400],
      ["token", "POST /api/evals/titles", "failed", 400],
    ]);
    for (const e of events) {
      assert.equal(e.detail?.body?.password, "[redacted]");
      assert.equal(e.detail?.body?.note, marker);
    }
    assert.ok(
      events.every((e) => e.actorId),
      "every row names its account",
    );
  });

  test("a read-only POST and a GET leave nothing behind", async () => {
    const marker = `wo_test_audit_${randomUUID().slice(0, 8)}`;
    await send("platform", "POST", "/api/components/validate", { note: marker });
    await send("platform", "GET", `/api/runs?note=${marker}`);
    assert.deepEqual((await find(marker)).events, []);
  });

  test("pages at 100 and sorts on any column", async () => {
    for (const sort of ["at", "actor", "action", "target", "outcome"]) {
      for (const dir of ["asc", "desc"]) {
        const res = await send("platform", "GET", `/api/audit?sort=${sort}&dir=${dir}&page=2`);
        assert.equal(res.status, 200, `${sort} ${dir}: ${res.body}`);
        const { events, page } = JSON.parse(res.body);
        assert.equal(page, 2);
        assert.ok(events.length <= 100);
      }
    }
  });
});

describe("a session carries the roles as they are now", () => {
  test("a demotion takes effect on the next request", async () => {
    const user = await scope.createUser("demote", PERSONAS.operator);
    const cookie = await createSession(user.id);
    assert.equal((await send({ cookie }, "GET", "/workshops")).status, 200);

    await scope.createUser("demote", PERSONAS.nobody);
    const after = await send({ cookie }, "GET", "/workshops");
    assert.deepEqual([after.status, after.location], [307, "/welcome"]);
    assert.equal((await send({ cookie }, "GET", "/api/runs")).status, 403);
  });

  test("a SITE_ADMIN_EMAILS address is made a platform administrator when it signs in", async () => {
    const user = await scope.createUser("pending", PERSONAS.nobody, E2E_BOOTSTRAP_EMAILS[1]);
    const cookie = await createSession(user.id);
    assert.equal((await send({ cookie }, "GET", "/backups")).status, 200);
    assert.equal((await readRoles(user.id))?.platform, true);
  });

  test("signing in returns to a page on this site, and never to another", async () => {
    const land = async (callbackUrl: string) => {
      const res = await fetch(`${server.baseUrl}/signin?callbackUrl=${encodeURIComponent(callbackUrl)}`, {
        headers: { cookie: `authjs.session-token=${cookies.operator}` },
        redirect: "manual",
      });
      assert.ok(isRedirect(res.status), `${callbackUrl}: ${res.status}`);
      const to = new URL(res.headers.get("location")!, server.baseUrl);
      return to.origin === new URL(server.baseUrl).origin ? to.pathname : to.origin;
    };
    assert.equal(await land("/runs"), "/runs");
    for (const evil of ["//evil.example", "/\\evil.example", "/\t/evil.example", "https://evil.example"]) {
      assert.equal(await land(evil), "/workshops", JSON.stringify(evil));
    }
  });

  test("a signed-out cookie is signed out", async () => {
    const res = await send({ cookie: `wo_test_${randomUUID()}` }, "GET", "/workshops");
    assert.ok(isRedirect(res.status) && res.location === "/signin", JSON.stringify(res));
  });
});

describe("viewing the app as an employee", () => {
  const start = (cookie: string, email: string) => send({ cookie }, "POST", "/api/me/impersonation", { email });
  const stop = (cookie: string) => send({ cookie }, "DELETE", "/api/me/impersonation");
  const me = async (cookie: string) => JSON.parse((await send({ cookie }, "GET", "/api/me")).body) as { id: string; access: Access };

  test("shows the app as the employee, changes nothing, and ends", async () => {
    const admin = await scope.createUser("impersonator", PERSONAS.platform);
    const cookie = await createSession(admin.id);
    const viewed = await scope.createUser("viewed", PERSONAS.operator);
    await scope.createEmployee("viewed", viewed.email);

    assert.equal((await start(cookie, viewed.email.toUpperCase())).status, 200);
    assert.deepEqual(await me(cookie), {
      ...(await me(cookies.operator)),
      id: viewed.id,
      email: viewed.email,
      nameOnRecord: "viewed employee",
    });
    assert.equal((await send({ cookie }, "GET", "/backups")).status, 404);
    const page = await send({ cookie }, "GET", "/workshops");
    assert.equal(page.status, 200);
    assert.ok(page.body.includes("Viewing as"), "the header says whom the app is shown as");

    // Nothing is changed in their name, session-only routes included, and the
    // trail says who really asked.
    const marker = `wo_test_imp_${randomUUID().slice(0, 8)}`;
    for (const [method, path, body] of [
      ["PATCH", "/api/me", { themePreference: "dark", note: marker }],
      ["POST", "/api/tokens", { name: marker }],
      ["POST", "/api/runs", { note: marker }],
    ] as const) {
      const res = await send({ cookie }, method, path, body);
      assert.deepEqual([res.status, JSON.parse(res.body).error], [403, "impersonating"], `${method} ${path}`);
    }
    const trail = JSON.parse((await send("platform", "GET", `/api/audit?q=${marker}`)).body) as {
      events: { actorId: string | null; detail: { impersonating?: string } | null }[];
    };
    assert.equal(trail.events.length, 3);
    for (const e of trail.events) assert.deepEqual([e.actorId, e.detail?.impersonating], [admin.id, viewed.email]);

    assert.deepEqual(JSON.parse((await stop(cookie)).body), { impersonating: null, impersonator: null });
    assert.equal((await me(cookie)).id, admin.id);
    assert.equal((await send({ cookie }, "GET", "/backups")).status, 200);
  });

  test("someone who has never signed in is shown as a new account, with the way back", async () => {
    const admin = await scope.createUser("impersonator", PERSONAS.platform);
    const cookie = await createSession(admin.id);
    const email = await scope.createEmployee("newcomer");

    assert.equal((await start(cookie, email)).status, 200);
    const shown = await me(cookie);
    assert.ok(shown.id.startsWith("employee:"), shown.id);
    assert.deepEqual(shown.access, PERSONAS.nobody);
    const events = await send({ cookie }, "GET", "/workshops");
    assert.deepEqual([events.status, events.location], [307, "/welcome"]);
    const welcome = await send({ cookie }, "GET", "/welcome");
    assert.equal(welcome.status, 200);
    assert.ok(welcome.body.includes("Viewing as"), "the account menu is there to stop it");
    assert.equal((await stop(cookie)).status, 200);
  });

  test("refuses yourself, a platform administrator, and anyone not on the list", async () => {
    const admin = await scope.createUser("impersonator", PERSONAS.platform);
    const cookie = await createSession(admin.id);
    await scope.createEmployee("impersonator", admin.email);
    await scope.createEmployee("platform", people.platform.email);

    for (const [email, status, error] of [
      [admin.email, 409, "self"],
      [people.platform.email, 409, "platform_admin"],
      ["nobody@roles.test", 404, "not_found"],
    ] as const) {
      const res = await start(cookie, email);
      assert.deepEqual([res.status, JSON.parse(res.body).error], [status, error], email);
    }
    assert.equal((await me(cookie)).id, admin.id);
  });

  // The server under test reads as production, so this is production's side:
  // test accounts are refused at every step. What they may do elsewhere is in
  // test/db/test-accounts.test.ts and test/unit/test-accounts.test.ts.
  test("production makes no test account, finds none, and changes nothing as one", async () => {
    const admin = await scope.createUser("impersonator", PERSONAS.platform);
    const cookie = await createSession(admin.id);
    const made = await send({ cookie }, "POST", "/api/users/test-accounts", { name: "e2e" });
    assert.deepEqual([made.status, JSON.parse(made.body).error], [409, "production"]);

    // One that reached production anyway, in a restored backup, say.
    const account = await scope.createUser("testaccount", PERSONAS.assessmentsViewer);
    await db.update(users).set({ isTestAccount: true }).where(eq(users.id, account.id));
    const found = JSON.parse((await send({ cookie }, "GET", "/api/users/test-accounts")).body);
    assert.deepEqual(found, { enabled: false, testAccounts: [], suggestedName: null });
    const viewed = await start(cookie, account.email);
    assert.deepEqual([viewed.status, JSON.parse(viewed.body).error], [404, "not_found"]);
    const reset = await send({ cookie }, "POST", `/api/users/test-accounts/${account.id}/reset`);
    assert.deepEqual([reset.status, JSON.parse(reset.body).error], [409, "production"]);
  });

  test("ends the moment the administrator loses the flag", async () => {
    const admin = await scope.createUser("impersonator", PERSONAS.platform);
    const cookie = await createSession(admin.id);
    const email = await scope.createEmployee("newcomer");
    assert.equal((await start(cookie, email)).status, 200);

    await scope.createUser("impersonator", PERSONAS.nobody);
    const after = await me(cookie);
    assert.deepEqual([after.id, after.access], [admin.id, PERSONAS.nobody]);
    await scope.createUser("impersonator", PERSONAS.platform);
    assert.equal((await stop(cookie)).status, 200);
  });
});

describe("what the browser can read about its session", () => {
  // GET /api/auth/session answers any script on the page. The cookie is
  // httpOnly so that a script cannot read the session token; this must not
  // hand it over either, nor the stored user row behind it.
  const read = async (cookie: string) => {
    const res = await send({ cookie }, "GET", "/api/auth/session");
    assert.equal(res.status, 200);
    return { raw: res.body, body: JSON.parse(res.body) as Record<string, unknown> & { user: Record<string, unknown> } };
  };

  test("is who they are and their roles, and never the session token", async () => {
    const { raw, body } = await read(cookies.operator);
    assert.ok(!raw.includes(cookies.operator), "the session token is in the body");
    assert.deepEqual(Object.keys(body).sort(), ["expires", "user"]);
    assert.deepEqual(Object.keys(body.user).sort(), ["access", "email", "id", "image", "name"]);
    assert.deepEqual([body.user.id, body.user.access], [people.operator.id, PERSONAS.operator]);
  });

  test("while viewing as someone, adds who is really signed in and nothing else", async () => {
    const admin = await scope.createUser("payload", PERSONAS.platform);
    const cookie = await createSession(admin.id);
    const email = await scope.createEmployee("payload");
    assert.equal((await send({ cookie }, "POST", "/api/me/impersonation", { email })).status, 200);

    const { raw, body } = await read(cookie);
    assert.ok(!raw.includes(cookie), "the session token is in the body");
    assert.deepEqual(Object.keys(body).sort(), ["expires", "impersonator", "user"]);
    assert.deepEqual(Object.keys(body.user).sort(), ["access", "email", "id", "image", "name"]);
    assert.deepEqual(body.impersonator, { id: admin.id, name: "payload", email: admin.email });
    assert.equal(body.user.email, email);

    assert.equal((await send({ cookie }, "DELETE", "/api/me/impersonation")).status, 200);
  });
});

describe("the preferred name on /api/me", () => {
  test("is read, set, shown as the name on record, and cleared", async () => {
    const user = await scope.createUser("prefname", PERSONAS.operator);
    const cookie = await createSession(user.id);
    await scope.createEmployee("prefname", user.email);
    const read = async () =>
      JSON.parse((await send({ cookie }, "GET", "/api/me")).body) as { preferredName: string | null; nameOnRecord: string | null };

    assert.deepEqual(await read(), { ...(await read()), preferredName: null, nameOnRecord: "prefname employee" });

    // Only the first word is kept, and it replaces the first name on record.
    assert.equal((await send({ cookie }, "PATCH", "/api/me", { preferredName: "  Zed Extra " })).status, 200);
    assert.deepEqual(await read(), { ...(await read()), preferredName: "Zed", nameOnRecord: "Zed employee" });

    assert.equal((await send({ cookie }, "PATCH", "/api/me", { preferredName: "" })).status, 200);
    // The seeded employee has no HiBob record to take their official name from, so only the choice is checked.
    assert.equal((await read()).preferredName, null);
  });

  test("refuses a name that is not a short string, and an account with no employee record", async () => {
    for (const preferredName of [5, null, "x".repeat(101)]) {
      const res = await send("operator", "PATCH", "/api/me", { preferredName });
      assert.deepEqual([res.status, JSON.parse(res.body).error], [400, "invalid"], String(preferredName).slice(0, 5));
    }
    const lone = await scope.createUser("noemployee", PERSONAS.operator);
    const res = await send({ cookie: await createSession(lone.id) }, "PATCH", "/api/me", { preferredName: "Zed" });
    assert.deepEqual([res.status, JSON.parse(res.body).error], [409, "not_an_employee"]);
  });
});
