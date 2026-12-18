/** The shape of an entry in the API reference catalog. */

import { ASSESSMENTS_ROLE_LABELS, EVENTS_ROLE_LABELS, WORKSHOP_ROLE_LABELS, PLATFORM_ADMIN_LABEL, TRAINING_ROLE_LABELS } from "@/lib/roles";

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * Who may call it:
 *   public       anyone, signed in or not
 *   signedIn     any signed-in account (things that are only ever your own)
 *   contributor  Workshop Contributor or above            (canUseWorkshops / canContributeComponents)
 *   operator     Workshop Operator or above               (canCreateWorkshops)
 *   workshopOwner   the workshop's owner, or Workshop Manager or above
 *   manager      Workshop Manager or above                (canSeeAllWorkshops, canManageLabGuides, canPublishComponents)
 *   workshopAdmin   Workshop Administrator                   (canManageWorkshopSettings, canAuditProjects)
 *   trainingViewer Training Viewer or above           (canUseTraining)
 *   scheduleReader Training Viewer or above, or anyone on that bootcamp's Additional Staff (canSeeScheduler, mayReadBootcamp)
 *   scheduleEditor Training Administrator, or Edit on that bootcamp's Additional Staff (mayEditBootcamp)
 *   cohortReader Training Viewer or above, or anyone on the active bootcamp's Additional Staff (canSeeCurrentCohort)
 *   trainingAdmin Training Administrator              (canManageTrainingSettings)
 *   assessmentsViewer Assessments Viewer or above      (canUseEvals, canTakeIris)
 *   assessmentsAdmin Assessments Administrator         (canManageEvalsSettings, canManageIris)
 *   employeeSearch Assessments or Training Administrator, Events Manager or above, or Edit/Admin on an event (canSearchEmployees)
 *   mimirStudio  Assessments Administrator             (canRunMimirStudio)
 *   evalsReader  Assessments Viewer or above, or anyone on the active bootcamp's Additional Staff (canSeeEvals)
 *   scorer       Assessments Administrator, or anyone on the active bootcamp's Additional Staff (canScoreAssessments)
 *   videoFeedback Assessments Administrator for Coach Canary's videos, Training Administrator for the async recordings
 *   canaryWire   a people manager (by HiBob), or Assessments Viewer or above (canSeeCanaryWire)
 *   eventsUser   an Events Manager or above, or anyone named on an event (canUseEvents)
 *   eventsCreator an Events Manager or above (canCreateEvents)
 *   eventReader  View on that event, an Events Manager or above (eventLevelFor)
 *   eventEditor  Edit on that event, or an Events Administrator (eventLevelFor)
 *   eventsAdmin  Events Administrator                   (canManageEvents, canManageEventSettings)
 *   rosterMember someone on that event's roster, for their own RSVP
 *   eventLeader  someone in a Leader Choice of one of that event's tracks, for their own org
 *   userAdmin    an administrator in any area          (canManageUsers)
 *   pageAdmin    the administrator of the page a tour belongs to (canEditTour)
 *   platform     Platform Administrator                (canManageBackups, canManageSignInDomains, canDeleteUsers)
 *   internal     not for people: Cloud Scheduler or runner OIDC, or Auth.js
 * A platform administrator passes every check, so no entry says so.
 */
export type AccessKey =
  | "public"
  | "signedIn"
  | "contributor"
  | "operator"
  | "workshopOwner"
  | "manager"
  | "workshopAdmin"
  | "trainingViewer"
  | "scheduleReader"
  | "scheduleEditor"
  | "cohortReader"
  | "trainingAdmin"
  | "assessmentsViewer"
  | "assessmentsAdmin"
  | "participant"
  | "diagnosticSitter"
  | "employeeSearch"
  | "mimirStudio"
  | "evalsReader"
  | "scorer"
  | "videoFeedback"
  | "canaryWire"
  | "eventsUser"
  | "eventsCreator"
  | "eventReader"
  | "eventEditor"
  | "eventsAdmin"
  | "rosterMember"
  | "eventLeader"
  | "teamLeader"
  | "userAdmin"
  | "pageAdmin"
  | "platform"
  | "internal";

export const ACCESS_LABELS: Record<AccessKey, string> = {
  public: "Anyone",
  signedIn: "Any signed-in account",
  contributor: `${WORKSHOP_ROLE_LABELS.contributor} or above`,
  operator: `${WORKSHOP_ROLE_LABELS.operator} or above`,
  workshopOwner: `The workshop's owner, or ${WORKSHOP_ROLE_LABELS.manager} or above`,
  manager: `${WORKSHOP_ROLE_LABELS.manager} or above`,
  workshopAdmin: WORKSHOP_ROLE_LABELS.administrator,
  trainingViewer: `${TRAINING_ROLE_LABELS.viewer} or above`,
  scheduleReader: `${TRAINING_ROLE_LABELS.viewer} or above, or anyone on that bootcamp's Additional Staff, for that bootcamp alone`,
  scheduleEditor: `${TRAINING_ROLE_LABELS.administrator}, or Edit on that bootcamp's Additional Staff, for that bootcamp alone`,
  cohortReader: `${TRAINING_ROLE_LABELS.viewer} or above, or anyone on the active bootcamp's Additional Staff`,
  trainingAdmin: TRAINING_ROLE_LABELS.administrator,
  assessmentsViewer: `${ASSESSMENTS_ROLE_LABELS.viewer} or above`,
  assessmentsAdmin: ASSESSMENTS_ROLE_LABELS.administrator,
  participant: "A Participant in the Diagnostic, whatever their roles",
  diagnosticSitter: `A Diagnostic Participant for a live sitting, or an ${ASSESSMENTS_ROLE_LABELS.administrator} for a preview`,
  employeeSearch: `${ASSESSMENTS_ROLE_LABELS.administrator}, ${TRAINING_ROLE_LABELS.administrator}, ${EVENTS_ROLE_LABELS.manager} or above, or anyone at Edit or Admin on an event`,
  mimirStudio: ASSESSMENTS_ROLE_LABELS.administrator,
  evalsReader: `${ASSESSMENTS_ROLE_LABELS.viewer} or above, or anyone on the active bootcamp's Additional Staff`,
  scorer: `${ASSESSMENTS_ROLE_LABELS.administrator}, or anyone on the active bootcamp's Additional Staff`,
  videoFeedback: `${ASSESSMENTS_ROLE_LABELS.administrator} for Coach Canary's videos, or ${TRAINING_ROLE_LABELS.administrator} for the async recordings`,
  canaryWire: `A people manager (someone HiBob has reporting to them), or an ${ASSESSMENTS_ROLE_LABELS.viewer} or above`,
  eventsUser: `${EVENTS_ROLE_LABELS.manager} or above, or anyone named on an event's Additional Staff`,
  eventsCreator: `${EVENTS_ROLE_LABELS.manager} or above; the creator is made Admin of the event`,
  eventReader: `View or above on that event's Additional Staff, or ${EVENTS_ROLE_LABELS.manager} or above`,
  eventEditor: `Edit or above on that event's Additional Staff, or ${EVENTS_ROLE_LABELS.administrator}`,
  eventsAdmin: EVENTS_ROLE_LABELS.administrator,
  rosterMember: "Someone on that event's roster, for their own RSVP",
  eventLeader: "Someone in a Leader Choice of one of that event's tracks, for their own org",
  teamLeader: "A people manager on that event's roster, for their own org on their own tracks",
  userAdmin: "An administrator in any area",
  pageAdmin: "The administrator of the page: whoever can open the settings its sidebar entry leads to, else its area's administrator",
  platform: PLATFORM_ADMIN_LABEL,
  internal: "Internal",
};

export type Field = {
  name: string;
  type: string;
  required?: boolean;
  note?: string;
};

export type Endpoint = {
  method: Method;
  /** With {braces} for path params: "/api/runs/{id}". */
  path: string;
  summary: string;
  access: AccessKey;
  /** False only where the handler calls auth() directly and so refuses a personal access token. */
  token: boolean;
  /**
   * True for a POST that only computes an answer — a preview, a lookup, a
   * validation — and stores nothing. Every other non-GET handler is wrapped
   * in `audited` and writes a row to the audit trail; these are not.
   */
  changesNothing?: true;
  notes?: string;
  params?: Field[];
  query?: Field[];
  body?: { kind: "json" | "multipart"; fields: Field[] };
  /** Shape of a success body, short: "{ runs: Run[] }", "204 No Content". */
  returns: string;
  /** Status codes past the 401/403 gate. */
  errors?: { status: number; error?: string; when: string }[];
};

export type EndpointGroup = {
  id: string;
  title: string;
  intro?: string;
  endpoints: Endpoint[];
};

/** The anchor an endpoint is linked by: "get-api-runs-id". */
export function endpointAnchor(e: Pick<Endpoint, "method" | "path">): string {
  return `${e.method}-${e.path}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}
