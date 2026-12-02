/**
 * Every combination of roles a person can hold, and a named handful of them.
 *
 * `EVERY_ACCESS` is what makes the role tests exhaustive rather than
 * illustrative: 5 workshop roles × 3 training states × 3 assessments states ×
 * 3 events states × the platform flag × judging or not, with the levels of a
 * bootcamp's Additional Staff it can come with (none, View or Edit; a judge is
 * always one of the last two) × managing people or not × a Diagnostic
 * Participant or not × 4 levels of being named on an event is 21,600 people,
 * few enough to check each one. A new role added to
 * `WORKSHOP_ROLES`, `TRAINING_ROLES`, `ASSESSMENTS_ROLES` or `EVENTS_ROLES` is
 * picked up here without anyone remembering to. Diagnostic has no roles of its own: it is part of assessments,
 * and who takes it is its Participants.
 */

import { ASSESSMENTS_ROLES, EVENT_ACCESS_LEVELS, EVENTS_ROLES, STAFF_LEVELS, WORKSHOP_ROLES, TRAINING_ROLES } from "@/db/schema";
import type { Access } from "@/lib/roles";

export const EVERY_ACCESS: Access[] = WORKSHOP_ROLES.flatMap((workshop) =>
  [null, ...TRAINING_ROLES].flatMap((training) =>
    [null, ...ASSESSMENTS_ROLES].flatMap((assessments) =>
      [null, ...EVENTS_ROLES].flatMap((events) =>
        [false, true].flatMap((platform) =>
          [false, true].flatMap((judging) =>
            // Judging is being on the active bootcamp's staff, so it always comes with a staff level.
            (judging ? STAFF_LEVELS : [null, ...STAFF_LEVELS]).flatMap((bootcampStaff) =>
              [false, true].flatMap((manager) =>
                [false, true].flatMap((participating) =>
                  [null, ...EVENT_ACCESS_LEVELS].map((eventAccess) => ({
                    workshop,
                    training,
                    assessments,
                    events,
                    platform,
                    judging,
                    bootcampStaff,
                    manager,
                    participating,
                    eventAccess,
                  })),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  ),
);

export const PERSONAS = {
  nobody: {
    workshop: "none",
    training: null,
    assessments: null,
    events: null,
    platform: false,
    judging: false,
    bootcampStaff: null,
    manager: false,
    participating: false,
    eventAccess: null,
  },
  contributor: {
    workshop: "contributor",
    training: null,
    assessments: null,
    events: null,
    platform: false,
    judging: false,
    bootcampStaff: null,
    manager: false,
    participating: false,
    eventAccess: null,
  },
  operator: {
    workshop: "operator",
    training: null,
    assessments: null,
    events: null,
    platform: false,
    judging: false,
    bootcampStaff: null,
    manager: false,
    participating: false,
    eventAccess: null,
  },
  manager: {
    workshop: "manager",
    training: null,
    assessments: null,
    events: null,
    platform: false,
    judging: false,
    bootcampStaff: null,
    manager: false,
    participating: false,
    eventAccess: null,
  },
  workshopAdmin: {
    workshop: "administrator",
    training: null,
    assessments: null,
    events: null,
    platform: false,
    judging: false,
    bootcampStaff: null,
    manager: false,
    participating: false,
    eventAccess: null,
  },
  trainingViewer: {
    workshop: "none",
    training: "viewer",
    assessments: null,
    events: null,
    platform: false,
    judging: false,
    bootcampStaff: null,
    manager: false,
    participating: false,
    eventAccess: null,
  },
  trainingAdmin: {
    workshop: "none",
    training: "administrator",
    assessments: null,
    events: null,
    platform: false,
    judging: false,
    bootcampStaff: null,
    manager: false,
    participating: false,
    eventAccess: null,
  },
  assessmentsViewer: {
    workshop: "none",
    training: null,
    assessments: "viewer",
    events: null,
    platform: false,
    judging: false,
    bootcampStaff: null,
    manager: false,
    participating: false,
    eventAccess: null,
  },
  assessmentsAdmin: {
    workshop: "none",
    training: null,
    assessments: "administrator",
    events: null,
    platform: false,
    judging: false,
    bootcampStaff: null,
    manager: false,
    participating: false,
    eventAccess: null,
  },
  /** Both areas' administrator, which is still not a platform administrator. */
  bothAdmins: {
    workshop: "administrator",
    training: "administrator",
    assessments: null,
    events: null,
    platform: false,
    judging: false,
    bootcampStaff: null,
    manager: false,
    participating: false,
    eventAccess: null,
  },
  /** A guest judge on the active bootcamp, with no role anywhere. */
  guestJudge: {
    workshop: "none",
    training: null,
    assessments: null,
    events: null,
    platform: false,
    judging: true,
    bootcampStaff: "view",
    manager: false,
    participating: false,
    eventAccess: null,
  },
  /** Someone HiBob has people reporting to, with no role anywhere. */
  peopleManager: {
    workshop: "none",
    training: null,
    assessments: null,
    events: null,
    platform: false,
    judging: false,
    bootcampStaff: null,
    manager: true,
    participating: false,
    eventAccess: null,
  },
  /** A Participant in the Diagnostic, with no role anywhere. */
  participant: {
    workshop: "none",
    training: null,
    assessments: null,
    events: null,
    platform: false,
    judging: false,
    bootcampStaff: null,
    manager: false,
    participating: true,
    eventAccess: null,
  },
  /** Stored roles of nothing: the flag alone has to carry everything. */
  platform: {
    workshop: "none",
    training: null,
    assessments: null,
    events: null,
    platform: true,
    judging: false,
    bootcampStaff: null,
    manager: false,
    participating: false,
    eventAccess: null,
  },
  eventsViewer: {
    workshop: "none",
    training: null,
    assessments: null,
    events: "viewer",
    platform: false,
    judging: false,
    bootcampStaff: null,
    manager: false,
    participating: false,
    eventAccess: null,
  },
  eventsAdmin: {
    workshop: "none",
    training: null,
    assessments: null,
    events: "administrator",
    platform: false,
    judging: false,
    bootcampStaff: null,
    manager: false,
    participating: false,
    eventAccess: null,
  },
  /** Named on one event's Access controls with Edit, with no role anywhere; an outside guest can be one. */
  eventEditor: {
    workshop: "none",
    training: null,
    assessments: null,
    events: null,
    platform: false,
    judging: false,
    bootcampStaff: null,
    manager: false,
    participating: false,
    eventAccess: "edit",
  },
  /** Named on one event's Access controls with View, with no role anywhere. */
  eventGuest: {
    workshop: "none",
    training: null,
    assessments: null,
    events: null,
    platform: false,
    judging: false,
    bootcampStaff: null,
    manager: false,
    participating: false,
    eventAccess: "view",
  },
} as const satisfies Record<string, Access>;

export type Persona = keyof typeof PERSONAS;

export const PERSONA_NAMES = Object.keys(PERSONAS) as Persona[];

/** `workshop=manager training=viewer assessments=- platform judging` — for test names and failure output. */
export function describeAccess(a: Access): string {
  return [
    `workshop=${a.workshop}`,
    `training=${a.training ?? "-"}`,
    `assessments=${a.assessments ?? "-"}`,
    `events=${a.events ?? "-"}`,
    ...(a.platform ? ["platform"] : []),
    ...(a.judging ? ["judging"] : []),
    ...(a.bootcampStaff ? [`bootcamp-staff-${a.bootcampStaff}`] : []),
    ...(a.manager ? ["manager"] : []),
    ...(a.participating ? ["participating"] : []),
    ...(a.eventAccess ? [`event-${a.eventAccess}`] : []),
  ].join(" ");
}
