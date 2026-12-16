/**
 * Who may do what, checked for every combination of roles a person can hold.
 *
 * `POLICY` below is the specification, written out a second time on purpose
 * rather than derived from `roles.ts`: a test that computes its expectations
 * with the code under test agrees with any change to it. Moving a permission
 * from one role to another therefore means editing both, which is the point —
 * it is a decision about who can reach backups or sign-in domains, and it
 * should not happen as a side effect.
 *
 * The rules it encodes:
 * - Workshop roles are ranked none < contributor < operator < manager <
 *   administrator, and each includes the ones below it.
 * - Training roles are ranked viewer < administrator; no training role is no
 *   training access.
 * - eVals roles are ranked the same way, and are independent of the training area's.
 * - Diagnostic has no roles of its own: an assessments administrator runs it,
 *   and only its Participants take it, whatever roles anyone holds.
 * - Events roles are ranked viewer < administrator too. Being named on one
 *   event's Access controls is not a role: it opens Events for that event,
 *   and at edit or admin lets them search employees to add.
 * - A platform administrator is an administrator in every area whatever their
 *   stored roles say, and alone runs backups and sign-in domains, and grants
 *   platform administration.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import {
  ASSESSMENTS_ROLES,
  EVENT_ACCESS_LEVELS,
  STAFF_LEVELS,
  EVENTS_ROLES,
  WORKSHOP_ROLES,
  TRAINING_ROLES,
  type AssessmentsRole,
  type EventsRole,
  type WorkshopRole,
  type TrainingRole,
} from "@/db/schema";
import * as roles from "@/lib/roles";
import type { Access } from "@/lib/roles";
import { EVERY_ACCESS, PERSONAS, describeAccess } from "../support/access";

const WORKSHOP_RANK: Record<WorkshopRole, number> = {
  none: 0,
  contributor: 1,
  operator: 2,
  manager: 3,
  administrator: 4,
};

const TRAINING_RANK: Record<TrainingRole, number> = { viewer: 1, administrator: 2 };

const EVALS_RANK: Record<AssessmentsRole, number> = { viewer: 1, administrator: 2 };

const EVENTS_RANK: Record<EventsRole, number> = { manager: 1, administrator: 2 };

const event = (min: WorkshopRole) => (a: Access) => a.platform || WORKSHOP_RANK[a.workshop] >= WORKSHOP_RANK[min];

const training = (min: TrainingRole) => (a: Access) =>
  a.platform || (a.training !== null && TRAINING_RANK[a.training] >= TRAINING_RANK[min]);

const evals = (min: AssessmentsRole) => (a: Access) =>
  a.platform || (a.assessments !== null && EVALS_RANK[a.assessments] >= EVALS_RANK[min]);

const events = (min: EventsRole) => (a: Access) => a.platform || (a.events !== null && EVENTS_RANK[a.events] >= EVENTS_RANK[min]);

const platformOnly = (a: Access) => a.platform;

type Check = (a: Access) => boolean;

const POLICY: Record<string, { actual: Check; expected: Check }> = {
  canUseWorkshops: { actual: roles.canUseWorkshops, expected: event("contributor") },
  canContributeComponents: { actual: roles.canContributeComponents, expected: event("contributor") },
  canCreateWorkshops: { actual: roles.canCreateWorkshops, expected: event("operator") },
  canPublishComponents: { actual: roles.canPublishComponents, expected: event("manager") },
  canSeeAllWorkshops: { actual: roles.canSeeAllWorkshops, expected: event("manager") },
  canManageAnyWorkshop: { actual: roles.canManageAnyWorkshop, expected: event("manager") },
  canManageLabGuides: { actual: roles.canManageLabGuides, expected: event("manager") },
  canManageWorkshopSettings: { actual: roles.canManageWorkshopSettings, expected: event("administrator") },
  canAuditProjects: { actual: roles.canAuditProjects, expected: event("administrator") },

  canUseTraining: { actual: roles.canUseTraining, expected: training("viewer") },
  canManageTrainingSettings: {
    actual: roles.canManageTrainingSettings,
    expected: training("administrator"),
  },
  // The active bootcamp's guest judges see its schedule, and no other bootcamp's.
  canSeeScheduler: {
    actual: roles.canSeeScheduler,
    expected: (a) => training("viewer")(a) || a.activeBootcampStaff || a.bootcampStaff !== null,
  },
  // The active bootcamp's guest judges read the active bootcamp's Cohort tab, to mark participation from it.
  canSeeCurrentCohort: { actual: roles.canSeeCurrentCohort, expected: (a) => training("viewer")(a) || a.activeBootcampStaff },
  // Mimir is for everyone signed in, with or without a role anywhere.
  canUseMimir: { actual: roles.canUseMimir, expected: () => true },
  // Coach Canary sits in Assessments, so its settings are an Assessments Administrator's.
  canManageMimir: { actual: roles.canManageMimir, expected: evals("administrator") },

  canUseEvals: { actual: roles.canUseEvals, expected: evals("viewer") },
  canManageEvalsSettings: {
    actual: roles.canManageEvalsSettings,
    expected: evals("administrator"),
  },
  canSeeCanaryWire: { actual: roles.canSeeCanaryWire, expected: (a) => a.manager || evals("viewer")(a) },
  canRefreshCanaryWire: { actual: roles.canRefreshCanaryWire, expected: platformOnly },
  canSeeBootcampRecords: { actual: roles.canSeeBootcampRecords, expected: () => true },
  canManageBootcampRecords: { actual: roles.canManageBootcampRecords, expected: evals("administrator") },
  canSeeReporting: { actual: roles.canSeeReporting, expected: () => true },
  // An Assessments Viewer reads eVals; only an administrator or a guest judge scores in it.
  canSeeEvals: { actual: roles.canSeeEvals, expected: (a) => evals("viewer")(a) || a.activeBootcampStaff },
  canScoreAssessments: { actual: roles.canScoreAssessments, expected: (a) => evals("administrator")(a) || a.activeBootcampStaff },
  canSearchEmployees: {
    actual: roles.canSearchEmployees,
    expected: (a) =>
      evals("administrator")(a) ||
      training("administrator")(a) ||
      events("administrator")(a) ||
      a.eventStaff === "edit" ||
      a.eventStaff === "admin",
  },
  canRunMimirStudio: { actual: roles.canRunMimirStudio, expected: evals("administrator") },

  // Diagnostic is part of the assessments area: an administrator runs it, and only a Participant takes it.
  canTakeIris: { actual: roles.canTakeIris, expected: (a) => a.participating },
  canSitIris: { actual: roles.canSitIris, expected: (a) => a.participating || evals("administrator")(a) },
  // Whoever can open Diagnostic Settings opens Diagnostic too.
  canSeeIris: { actual: roles.canSeeIris, expected: (a) => a.participating || evals("administrator")(a) },
  canManageIris: { actual: roles.canManageIris, expected: evals("administrator") },

  // Anyone named on an event opens Events, to see the events they are on.
  canUseEvents: { actual: roles.canUseEvents, expected: (a) => events("manager")(a) || a.eventStaff !== null },
  canSeeAllEvents: { actual: roles.canSeeAllEvents, expected: events("manager") },
  canCreateEvents: { actual: roles.canCreateEvents, expected: events("manager") },
  canManageEvents: { actual: roles.canManageEvents, expected: events("administrator") },
  canManageEventSettings: { actual: roles.canManageEventSettings, expected: events("administrator") },

  canManageBackups: { actual: roles.canManageBackups, expected: platformOnly },
  canManageSignInDomains: { actual: roles.canManageSignInDomains, expected: platformOnly },
  canManageConnectors: { actual: roles.canManageConnectors, expected: platformOnly },
  canManageTestGroup: { actual: roles.canManageTestGroup, expected: platformOnly },
  canManageTimedJobs: { actual: roles.canManageTimedJobs, expected: platformOnly },
  canManageEnabledPages: { actual: roles.canManageEnabledPages, expected: platformOnly },
  canManagePeopleSources: { actual: roles.canManagePeopleSources, expected: platformOnly },
  canViewAuditTrail: { actual: roles.canViewAuditTrail, expected: platformOnly },
  canImpersonate: { actual: roles.canImpersonate, expected: platformOnly },
  canSearchTestAccounts: {
    actual: roles.canSearchTestAccounts,
    expected: (a) => platformOnly(a) || evals("administrator")(a),
  },

  "canManageRoles(event)": {
    actual: (a) => roles.canManageRoles(a, "workshop"),
    expected: event("administrator"),
  },
  "canManageRoles(training)": {
    actual: (a) => roles.canManageRoles(a, "training"),
    expected: training("administrator"),
  },
  "canManageRoles(assessments)": {
    actual: (a) => roles.canManageRoles(a, "assessments"),
    expected: evals("administrator"),
  },
  "canManageRoles(events)": {
    actual: (a) => roles.canManageRoles(a, "events"),
    expected: events("administrator"),
  },
  "canManageRoles(platform)": {
    actual: (a) => roles.canManageRoles(a, "platform"),
    expected: platformOnly,
  },
  canManageUsers: {
    actual: roles.canManageUsers,
    expected: (a) => event("administrator")(a) || training("administrator")(a) || evals("administrator")(a) || events("administrator")(a),
  },
  canDeleteUsers: { actual: roles.canDeleteUsers, expected: platformOnly },
  canAddUsers: { actual: roles.canAddUsers, expected: platformOnly },
};

test("the combinations cover every role", () => {
  // 5 workshop × (none + 2 training) × (none + 2 assessments) × (none + 2 events) × platform on/off × judging or not,
  // with its Additional Staff levels (2 when judging, none + 2 when not) × managing or not × a Diagnostic Participant or
  // not × (not named + 3 levels on an event).
  assert.equal(
    EVERY_ACCESS.length,
    WORKSHOP_ROLES.length *
      (TRAINING_ROLES.length + 1) *
      (ASSESSMENTS_ROLES.length + 1) *
      (EVENTS_ROLES.length + 1) *
      2 *
      (STAFF_LEVELS.length + (STAFF_LEVELS.length + 1)) *
      2 *
      2 *
      (EVENT_ACCESS_LEVELS.length + 1),
  );
  assert.equal(new Set(EVERY_ACCESS.map(describeAccess)).size, EVERY_ACCESS.length);
});

describe("every permission, for every combination of roles", () => {
  for (const [name, { actual, expected }] of Object.entries(POLICY)) {
    test(name, () => {
      const wrong = EVERY_ACCESS.filter((a) => actual(a) !== expected(a)).map(
        (a) => `${describeAccess(a)}: got ${actual(a)}, want ${expected(a)}`,
      );
      assert.deepEqual(wrong, []);
    });
  }

  test("no exported can* check is missing from the policy", () => {
    // A new permission added to roles.ts without a line above would otherwise go
    // untested, and this is the file that says who holds what.
    const exported = Object.keys(roles).filter((k) => /^can[A-Z]/.test(k) && k !== "canManageRoles");
    const covered = new Set(Object.keys(POLICY));
    assert.deepEqual(
      exported.filter((k) => !covered.has(k)),
      [],
    );
  });
});

describe("the areas are independent", () => {
  test("a workshop administrator has no training access and no platform powers", () => {
    const a = PERSONAS.workshopAdmin;
    assert.equal(roles.canUseTraining(a), false);
    assert.equal(roles.canManageRoles(a, "training"), false);
    assert.equal(roles.canManageRoles(a, "platform"), false);
    assert.equal(roles.canManageBackups(a), false);
    assert.equal(roles.canManageSignInDomains(a), false);
    assert.equal(roles.canManageConnectors(a), false);
    assert.equal(roles.canDeleteUsers(a), false);
  });

  test("a workshop administrator keeps the event settings, cloud status and user management", () => {
    const a = PERSONAS.workshopAdmin;
    assert.equal(roles.canManageWorkshopSettings(a), true);
    assert.equal(roles.canAuditProjects(a), true);
    assert.equal(roles.canManageUsers(a), true);
  });

  test("a training administrator has no event access", () => {
    const a = PERSONAS.trainingAdmin;
    assert.equal(roles.canUseWorkshops(a), false);
    assert.equal(roles.canManageRoles(a, "workshop"), false);
    assert.equal(roles.canManageUsers(a), true);
  });

  test("a training administrator has no eVals access, and an eVals administrator no training access", () => {
    assert.equal(roles.canUseEvals(PERSONAS.trainingAdmin), false);
    assert.equal(roles.canManageRoles(PERSONAS.trainingAdmin, "assessments"), false);
    assert.equal(roles.canUseTraining(PERSONAS.assessmentsAdmin), false);
    assert.equal(roles.canManageRoles(PERSONAS.assessmentsAdmin, "training"), false);
  });

  test("an eVals administrator has no event access", () => {
    const a = PERSONAS.assessmentsAdmin;
    assert.equal(roles.canUseWorkshops(a), false);
    assert.equal(roles.canManageRoles(a, "workshop"), false);
    assert.equal(roles.canManageUsers(a), true);
  });

  test("an Assessments Administrator runs Diagnostic, and previews its questions, but does not take its tests", () => {
    const a = PERSONAS.assessmentsAdmin;
    assert.equal(roles.canTakeIris(a), false);
    assert.equal(roles.canSitIris(a), true);
    assert.equal(roles.canManageIris(a), true);
  });

  test("a Participant takes Diagnostic but cannot see its settings or manage anyone", () => {
    const a = PERSONAS.participant;
    assert.equal(roles.canTakeIris(a), true);
    assert.equal(roles.canManageIris(a), false);
    assert.equal(roles.canManageUsers(a), false);
    assert.equal(roles.canSeeEvals(a), false);
  });

  test("no role makes someone a Participant", () => {
    for (const p of [
      "assessmentsViewer",
      "assessmentsAdmin",
      "platform",
      "workshopAdmin",
      "trainingAdmin",
      "activeBootcampStaff",
      "peopleManager",
    ] as const) {
      assert.equal(roles.canTakeIris(PERSONAS[p]), false, p);
    }
  });

  test("administering both areas does not make someone a platform administrator", () => {
    const a = PERSONAS.bothAdmins;
    assert.equal(roles.canManageRoles(a, "platform"), false);
    assert.equal(roles.canManageBackups(a), false);
  });
});

describe("workshopRoleOf / trainingRoleOf / assessmentsRoleOf", () => {
  test("return the stored role for everyone but a platform administrator", () => {
    for (const a of EVERY_ACCESS.filter((a) => !a.platform)) {
      assert.equal(roles.workshopRoleOf(a), a.workshop, describeAccess(a));
      assert.equal(roles.trainingRoleOf(a), a.training, describeAccess(a));
      assert.equal(roles.assessmentsRoleOf(a), a.assessments, describeAccess(a));
    }
  });

  test("make a platform administrator an administrator in every area, whatever is stored", () => {
    for (const a of EVERY_ACCESS.filter((a) => a.platform)) {
      assert.equal(roles.workshopRoleOf(a), "administrator", describeAccess(a));
      assert.equal(roles.trainingRoleOf(a), "administrator", describeAccess(a));
      assert.equal(roles.assessmentsRoleOf(a), "administrator", describeAccess(a));
    }
  });
});

describe("homePath", () => {
  test("is the first area someone can use", () => {
    for (const a of EVERY_ACCESS) {
      const want = event("contributor")(a)
        ? "/workshops"
        : training("viewer")(a)
          ? "/scheduler"
          : evals("viewer")(a) || a.activeBootcampStaff
            ? "/evals"
            : a.manager
              ? "/reporting/canary-wire"
              : events("manager")(a) || a.eventStaff !== null
                ? "/events"
                : "/welcome";
      assert.equal(roles.homePath(a), want, describeAccess(a));
    }
  });

  test("sends someone with no access anywhere to the welcome page", () => {
    assert.equal(roles.homePath(PERSONAS.nobody), "/welcome");
  });

  test("sends a guest judge with no role to eVals, where they score", () => {
    assert.equal(roles.homePath(PERSONAS.activeBootcampStaff), "/evals");
  });
});

describe("accessBadges", () => {
  test("a platform administrator shows only that, never their stored roles", () => {
    for (const a of EVERY_ACCESS.filter((a) => a.platform)) {
      assert.deepEqual(roles.accessBadges(a), [roles.PLATFORM_ADMIN_LABEL], describeAccess(a));
    }
  });

  test("an ordinary operator, or someone with no access, shows nothing", () => {
    assert.deepEqual(roles.accessBadges(PERSONAS.operator), []);
    assert.deepEqual(roles.accessBadges(PERSONAS.nobody), []);
  });

  test("shows the workshop role, then the training role, then the assessments role", () => {
    assert.deepEqual(
      roles.accessBadges({
        workshop: "manager",
        training: "viewer",
        assessments: "viewer",
        platform: false,
        activeBootcampStaff: false,
        manager: false,
        participating: false,
        events: null,
        eventStaff: null,
        bootcampStaff: null,
      }),
      ["Workshop Manager", "Training Viewer", "Assessments Viewer"],
    );
    assert.deepEqual(roles.accessBadges(PERSONAS.trainingAdmin), ["Training Administrator"]);
    assert.deepEqual(roles.accessBadges(PERSONAS.assessmentsAdmin), ["Assessments Administrator"]);
    assert.deepEqual(roles.accessBadges(PERSONAS.contributor), ["Workshop Contributor"]);
  });
});

describe("labels", () => {
  test("every event, training and assessments role has a label and a description", () => {
    for (const r of WORKSHOP_ROLES) {
      assert.ok(roles.WORKSHOP_ROLE_LABELS[r], r);
      assert.ok(roles.WORKSHOP_ROLE_DESCRIPTIONS[r], r);
    }
    for (const r of TRAINING_ROLES) {
      assert.ok(roles.TRAINING_ROLE_LABELS[r], r);
      assert.ok(roles.TRAINING_ROLE_DESCRIPTIONS[r], r);
    }
    for (const r of ASSESSMENTS_ROLES) {
      assert.ok(roles.ASSESSMENTS_ROLE_LABELS[r], r);
      assert.ok(roles.ASSESSMENTS_ROLE_DESCRIPTIONS[r], r);
    }
  });

  test("the assessments role is named for assessments, and eVals is spelled eVals wherever it is shown", () => {
    for (const label of Object.values(roles.ASSESSMENTS_ROLE_LABELS)) {
      assert.match(label, /^Assessments /, label);
    }
    assert.equal(roles.NO_ASSESSMENTS_ACCESS_LABEL, "No assessments access");

    const shown = [
      ...Object.values(roles.ASSESSMENTS_ROLE_LABELS),
      ...Object.values(roles.ASSESSMENTS_ROLE_DESCRIPTIONS),
      roles.NO_ASSESSMENTS_ACCESS_LABEL,
    ];
    for (const text of shown) {
      assert.doesNotMatch(text, /\b(?!eVals)[eE][vV][aA][lL][sS]\b/, text);
    }
  });

  test("the lowest workshop role reads as no access", () => {
    assert.equal(roles.WORKSHOP_ROLE_LABELS.none, "No workshop access");
  });
});

describe("asWorkshopRole / asTrainingRole / asAssessmentsRole", () => {
  test("accept exactly the stored values", () => {
    for (const r of WORKSHOP_ROLES) assert.equal(roles.asWorkshopRole(r), r);
    for (const r of TRAINING_ROLES) assert.equal(roles.asTrainingRole(r), r);
    for (const r of ASSESSMENTS_ROLES) assert.equal(roles.asAssessmentsRole(r), r);
  });

  test("reject anything else", () => {
    for (const bad of ["", "Administrator", "admin", "viewer ", null, undefined, 3, {}, ["manager"]]) {
      assert.equal(roles.asWorkshopRole(bad), null, JSON.stringify(bad));
    }
    for (const bad of ["", "none", "Viewer", "manager", null, undefined, 1]) {
      assert.equal(roles.asTrainingRole(bad), null, JSON.stringify(bad));
      assert.equal(roles.asAssessmentsRole(bad), null, JSON.stringify(bad));
    }
  });

  test("a workshop role is not a training role, even where the names match", () => {
    // "administrator" is both, which is fine; "none" and "manager" are event only.
    assert.equal(roles.asTrainingRole("none"), null);
    assert.equal(roles.asTrainingRole("administrator"), "administrator");
  });
});
