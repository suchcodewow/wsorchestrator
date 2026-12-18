/** The functional areas, the roles within each, and what each one may do. */

import {
  ASSESSMENTS_ROLES,
  EVENTS_ROLES,
  WORKSHOP_ROLES,
  TRAINING_ROLES,
  type AssessmentsRole,
  type EventAccessLevel,
  type EventsRole,
  type StaffLevel,
  type WorkshopRole,
  type TrainingRole,
} from "@/db/schema";

/**
 * Everything a signed-in user may do, one entry per functional area. A
 * platform administrator counts as an administrator in every area, whatever
 * their stored per-area roles say — so read roles through `workshopRoleOf`,
 * `trainingRoleOf` and `assessmentsRoleOf`, never off this object directly.
 * Diagnostic is part of the assessments area, not an area of its own.
 */
export type Access = {
  workshop: WorkshopRole;
  training: TrainingRole | null;
  assessments: AssessmentsRole | null;
  events: EventsRole | null;
  platform: boolean;
  /**
   * On the active bootcamp's Additional Staff, at either level. Not a role:
   * the Scheduler grants it per bootcamp, and it lets them score assessments.
   */
  activeBootcampStaff: boolean;
  /**
   * The most they may do on any one bootcamp's Additional Staff, whatever its
   * status. Not a role either: each bootcamp grants it, and it opens the
   * Scheduler with those bootcamps in it and nothing else.
   */
  bootcampStaff: StaffLevel | null;
  /**
   * Someone the HiBob sync has anyone reporting to. Not a role either: HiBob
   * decides it (`lib/evals/managers.ts`), and it opens Reporting → Canary Wire.
   */
  manager: boolean;
  /**
   * A Participant in the Diagnostic. Not a role either: Diagnostic Settings
   * adds them by hand or by bootcamp auto-enroll (`lib/iris/participants.ts`),
   * and it opens the Diagnostic's tests and nothing else.
   */
  participating: boolean;
  /**
   * The most they may do on any one event's Additional Staff. Not a role
   * either: each event grants it, and it opens Events
   * with those events in it and nothing else.
   */
  eventStaff: EventAccessLevel | null;
};

/** An area whose roles are granted by that area's own administrators. */
export type Area = "workshop" | "training" | "assessments" | "events";

export const WORKSHOP_ROLE_LABELS: Record<WorkshopRole, string> = {
  none: "No workshop access",
  contributor: "Workshop Contributor",
  operator: "Workshop Operator",
  manager: "Workshop Manager",
  administrator: "Workshop Administrator",
};

export const WORKSHOP_ROLE_DESCRIPTIONS: Record<WorkshopRole, string> = {
  none: "Cannot see or run workshops.",
  contributor: "Writes Harness components but cannot run workshops.",
  operator: "Schedules and runs their own workshops.",
  manager: "Also sees every user's workshops, can delete any of them, and writes the lab guides.",
  administrator: "Also manages workshop settings and everyone's workshop role.",
};

export const TRAINING_ROLE_LABELS: Record<TrainingRole, string> = {
  viewer: "Training Viewer",
  administrator: "Training Administrator",
};

export const TRAINING_ROLE_DESCRIPTIONS: Record<TrainingRole, string> = {
  viewer: "Sees the training.",
  administrator: "Also manages training settings and everyone's training role.",
};

export const NO_TRAINING_ACCESS_LABEL = "No training access";

export const ASSESSMENTS_ROLE_LABELS: Record<AssessmentsRole, string> = {
  viewer: "Assessments Viewer",
  administrator: "Assessments Administrator",
};

export const ASSESSMENTS_ROLE_DESCRIPTIONS: Record<AssessmentsRole, string> = {
  viewer: "Sees assessments, eVals among them, without scoring them.",
  administrator:
    "Also scores assessments, manages eVals settings, Google meetings and Coach Canary's settings, chooses the Diagnostic's Participants, sees their results and reviews its questions, and manages everyone's assessments role.",
};

export const NO_ASSESSMENTS_ACCESS_LABEL = "No assessments access";

export const EVENTS_ROLE_LABELS: Record<EventsRole, string> = {
  manager: "Events Manager",
  administrator: "Events Administrator",
};

export const EVENTS_ROLE_DESCRIPTIONS: Record<EventsRole, string> = {
  manager:
    "Sees every event, its schedule, roster and RSVPs, without the answers marked sensitive, and creates events, with administrator access to each one they create.",
  administrator: "Also changes and removes any event, manages Event Settings, reads sensitive answers, and manages everyone's events role.",
};

export const NO_EVENTS_ACCESS_LABEL = "No events access";

export const PLATFORM_ADMIN_LABEL = "Platform Administrator";

export const PLATFORM_ADMIN_DESCRIPTION =
  "An administrator in every area. Also runs backups and sign-in domains, and grants platform administration.";

export function workshopRoleOf(access: Access): WorkshopRole {
  return access.platform ? "administrator" : access.workshop;
}

export function trainingRoleOf(access: Access): TrainingRole | null {
  return access.platform ? "administrator" : access.training;
}

export function assessmentsRoleOf(access: Access): AssessmentsRole | null {
  return access.platform ? "administrator" : access.assessments;
}

export function eventsRoleOf(access: Access): EventsRole | null {
  return access.platform ? "administrator" : access.events;
}

function workshopAtLeast(access: Access, minimum: WorkshopRole): boolean {
  return WORKSHOP_ROLES.indexOf(workshopRoleOf(access)) >= WORKSHOP_ROLES.indexOf(minimum);
}

function trainingAtLeast(access: Access, minimum: TrainingRole): boolean {
  const role = trainingRoleOf(access);
  return role !== null && TRAINING_ROLES.indexOf(role) >= TRAINING_ROLES.indexOf(minimum);
}

function assessmentsAtLeast(access: Access, minimum: AssessmentsRole): boolean {
  const role = assessmentsRoleOf(access);
  return role !== null && ASSESSMENTS_ROLES.indexOf(role) >= ASSESSMENTS_ROLES.indexOf(minimum);
}

function eventsAtLeast(access: Access, minimum: EventsRole): boolean {
  const role = eventsRoleOf(access);
  return role !== null && EVENTS_ROLES.indexOf(role) >= EVENTS_ROLES.indexOf(minimum);
}

// The workshop area.

export const canUseWorkshops = (access: Access) => workshopAtLeast(access, "contributor");

export const canCreateWorkshops = (access: Access) => workshopAtLeast(access, "operator");

export const canContributeComponents = (access: Access) => workshopAtLeast(access, "contributor");

export const canPublishComponents = (access: Access) => workshopAtLeast(access, "manager");

export const canSeeAllWorkshops = (access: Access) => workshopAtLeast(access, "manager");

export const canManageAnyWorkshop = (access: Access) => workshopAtLeast(access, "manager");

export const canManageLabGuides = (access: Access) => workshopAtLeast(access, "manager");

export const canManageWorkshopSettings = (access: Access) => workshopAtLeast(access, "administrator");

export const canAuditProjects = (access: Access) => workshopAtLeast(access, "administrator");

// The training area.

export const canUseTraining = (access: Access) => trainingAtLeast(access, "viewer");

export const canManageTrainingSettings = (access: Access) => trainingAtLeast(access, "administrator");

/**
 * The Scheduler: a Training Viewer or above, and anyone on a bootcamp's
 * Additional Staff, who sees the bootcamps they are on and nothing else in it
 * (see `mayReadBootcamp` in `lib/scheduler/staff-access.ts`).
 */
export const canSeeScheduler = (access: Access) => canUseTraining(access) || access.activeBootcampStaff || access.bootcampStaff !== null;

/**
 * the active bootcamp's Cohort tab: a Training Viewer or above, and the active bootcamp's
 * Additional Staff, who read it and mark participation from it but change nothing
 * else on it and see none of Cohorts' other tabs.
 */
export const canSeeCurrentCohort = (access: Access) => canUseTraining(access) || access.activeBootcampStaff;

/** Mimir's library and coach are for everyone who can sign in, whatever their roles. */
export const canUseMimir: (access: Access) => boolean = () => true;

// The assessments area, of which eVals and Coach Canary are a part.

export const canUseEvals = (access: Access) => assessmentsAtLeast(access, "viewer");

export const canManageEvalsSettings = (access: Access) => assessmentsAtLeast(access, "administrator");

/** Coach Canary Settings: the content the coach serves, and its coaching settings. It sits in Assessments, so it is theirs. */
export const canManageMimir = (access: Access) => canManageEvalsSettings(access);

/**
 * Reporting → Canary Wire names ~300 people and who is behind on training:
 * for people managers, who use it to follow up with their org, platform
 * administrators, and Assessments Viewers and above, who already see everyone
 * on Reporting → Bootcamp. A manager opens on their own org and can switch to
 * everyone; the others see everyone.
 */
export const canSeeCanaryWire = (access: Access) => access.manager || canUseEvals(access);

/** Starts a Canary Wire pull by hand. It pulls every two hours on its own; this is for testing. */
export const canRefreshCanaryWire = (access: Access) => access.platform;

/**
 * Reporting → Bootcamp: everyone who can sign in. What it lists narrows by
 * who is reading (see `src/lib/reporting/bootcamp.ts`): an Assessments Viewer
 * sees everyone, anyone else the people below them in HiBob.
 */
export const canSeeBootcampRecords: (access: Access) => boolean = () => true;

/** Releases the active bootcamp's BTC or INT scores to managers, and corrects any assessment. */
export const canManageBootcampRecords = (access: Access) => canManageEvalsSettings(access);

/** The Reporting section: anyone who can see one of its tabs, which with Bootcamp is everyone. */
export const canSeeReporting = (access: Access) => canSeeBootcampRecords(access) || canSeeCanaryWire(access);

/** Reads the eVals pages and every submission on them: anyone in eVals, and the active bootcamp's Additional Staff. */
export const canSeeEvals = (access: Access) => canUseEvals(access) || access.activeBootcampStaff;

/**
 * Submits scores, records and transcribes, and moves participation marks on
 * the eVals page: an Assessments Administrator and the active bootcamp's guest
 * judges. An Assessments Viewer reads them and changes nothing.
 */
export const canScoreAssessments = (access: Access) => canManageEvalsSettings(access) || access.activeBootcampStaff;

/**
 * Searches the employee list: eVals administrators for their settings, Training administrators to add judges,
 * and Events Managers (who create events and add people straight away), Events administrators and anyone who can
 * change an event, to add people to its roster and Additional Staff.
 */
export const canSearchEmployees = (access: Access) =>
  canManageEvalsSettings(access) ||
  canManageTrainingSettings(access) ||
  canCreateEvents(access) ||
  access.eventStaff === "edit" ||
  access.eventStaff === "admin";

/**
 * Mimir Studio: uploads a new slide deck for a new concept map, and makes a
 * concept's video again. It sits in Coach Canary Settings, so it is an
 * Assessments Administrator's.
 */
export const canRunMimirStudio = (access: Access) => canManageMimir(access);

// Diagnostic, part of the assessments area.

/** Takes the placement tests: a Participant, and nobody else, whatever their roles. */
export const canTakeIris = (access: Access) => access.participating;

/**
 * Opens Diagnostic: a Participant, to take the tests, and an Assessments
 * Administrator, who can open its settings, even when they have none assigned.
 */
export const canSeeIris = (access: Access) => canTakeIris(access) || canManageIris(access);

/** Carries on a sitting: a Participant's live ones, or an Assessments Administrator's previews. */
export const canSitIris = (access: Access) => canTakeIris(access) || canManageIris(access);

/** Diagnostic Settings: the Participants and their results, the answer key, and question review. An Assessments Administrator. */
export const canManageIris = (access: Access) => assessmentsAtLeast(access, "administrator");

// The events area. What someone may do on one event is `eventLevelFor` in `lib/events/access.ts`.

/** Opens Events: an Events Manager or above, who sees every event, and anyone named on one, who sees those. */
export const canUseEvents = (access: Access) => eventsAtLeast(access, "manager") || access.eventStaff !== null;

/** Sees every event, whether or not they are named on it. */
export const canSeeAllEvents = (access: Access) => eventsAtLeast(access, "manager");

/** Creates events. An Events Manager is made Admin of each event they create. */
export const canCreateEvents = (access: Access) => eventsAtLeast(access, "manager");

/** Removes events, grants an event's admin level, and changes any event. */
export const canManageEvents = (access: Access) => eventsAtLeast(access, "administrator");

/** Event Settings: the RSVP templates and the rule groups. */
export const canManageEventSettings = (access: Access) => eventsAtLeast(access, "administrator");

// The platform: whatever reaches past a single area.

export const canManageBackups = (access: Access) => access.platform;

export const canManageSignInDomains = (access: Access) => access.platform;

/**
 * Admin Settings → External Connectors: the Google, Zoom and Slack accounts the app acts as. Each
 * is signed in with a tightly held service account, so only a platform administrator connects one.
 */
export const canManageConnectors = (access: Access) => access.platform;

/** Admin Settings → Timed Jobs: switching a scheduled job off stops it for everyone, so only a platform administrator may. */
export const canManageTimedJobs = (access: Access) => access.platform;

/**
 * Admin Settings → HiBob, Employees, Workday, Workday Employees, Automation and Organization: where the
 * employee list comes from and how its people are sorted into cohorts, which every area reads.
 */
export const canManagePeopleSources = (access: Access) => access.platform;

/** Admin Settings → Enabled Pages: hiding a page's sidebar entry changes the menu for everyone, so only a platform administrator may. */
export const canManageEnabledPages = (access: Access) => access.platform;

/** The cohort test group sends real Slack and calendar traffic, so only a platform administrator turns it on or off. */
export const canManageTestGroup = (access: Access) => access.platform;

/** The audit trail records everyone's actions in every area, so only a platform administrator reads it. */
export const canViewAuditTrail = (access: Access) => access.platform;

/** Viewing the app as any employee sees into every area, so only a platform administrator may. */
export const canImpersonate = (access: Access) => access.platform;

/** Finds test accounts: to view the app as, or to add as a Diagnostic Participant. */
export const canSearchTestAccounts = (access: Access) => canImpersonate(access) || canManageIris(access);

/** Whether `access` may set other people's role in `area`, or the platform flag. */
export function canManageRoles(access: Access, area: Area | "platform"): boolean {
  switch (area) {
    case "workshop":
      return workshopAtLeast(access, "administrator");
    case "training":
      return trainingAtLeast(access, "administrator");
    case "assessments":
      return assessmentsAtLeast(access, "administrator");
    case "events":
      return eventsAtLeast(access, "administrator");
    case "platform":
      return access.platform;
  }
}

export const canManageUsers = (access: Access) =>
  canManageRoles(access, "workshop") ||
  canManageRoles(access, "training") ||
  canManageRoles(access, "assessments") ||
  canManageRoles(access, "events");

export const canDeleteUsers = (access: Access) => access.platform;

/** Adding an employee as an account, with any roles including platform administration, is a platform administrator's. */
export const canAddUsers = (access: Access) => access.platform;

/** The labels worth showing beside someone's name; an ordinary operator has none. */
export function accessBadges(access: Access): string[] {
  if (access.platform) return [PLATFORM_ADMIN_LABEL];

  const badges: string[] = [];
  if (access.workshop !== "none" && access.workshop !== "operator") {
    badges.push(WORKSHOP_ROLE_LABELS[access.workshop]);
  }
  if (access.training) badges.push(TRAINING_ROLE_LABELS[access.training]);
  if (access.assessments) badges.push(ASSESSMENTS_ROLE_LABELS[access.assessments]);
  if (access.events) badges.push(EVENTS_ROLE_LABELS[access.events]);
  return badges;
}

/**
 * No role in any area — someone who has signed in and been given nothing. A
 * someone on the active bootcamp's Additional Staff, or someone named on an event, may still have nothing by this
 * measure: neither is a role.
 */
export const hasNoAccess = (access: Access) =>
  !access.platform && access.workshop === "none" && access.training === null && access.assessments === null && access.events === null;

/** Where a signed-in user lands: the first area they can use. */
export function homePath(access: Access): string {
  if (canUseWorkshops(access)) return "/workshops";
  if (canUseTraining(access)) return "/scheduler";
  if (canSeeEvals(access)) return "/evals";
  if (canSeeCanaryWire(access)) return "/reporting/canary-wire";
  if (canUseEvents(access)) return "/events";
  return "/welcome";
}

export function asWorkshopRole(value: unknown): WorkshopRole | null {
  return WORKSHOP_ROLES.includes(value as WorkshopRole) ? (value as WorkshopRole) : null;
}

export function asTrainingRole(value: unknown): TrainingRole | null {
  return TRAINING_ROLES.includes(value as TrainingRole) ? (value as TrainingRole) : null;
}

export function asAssessmentsRole(value: unknown): AssessmentsRole | null {
  return ASSESSMENTS_ROLES.includes(value as AssessmentsRole) ? (value as AssessmentsRole) : null;
}

export function asEventsRole(value: unknown): EventsRole | null {
  return EVENTS_ROLES.includes(value as EventsRole) ? (value as EventsRole) : null;
}
