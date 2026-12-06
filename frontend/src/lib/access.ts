/**
 * What a stored user may do, as a sign-in reads it (`src/auth.ts`) and as Val
 * reads it for someone asking in Slack (`lib/val/`), so the two cannot drift.
 */

import "server-only";

import type { AssessmentsRole, EventsRole, TrainingRole, WorkshopRole } from "@/db/schema";
import { isManagerNow } from "@/lib/evals/managers";
import { eventStaffNow } from "@/lib/events/access";
import { isParticipantNow } from "@/lib/iris/participants";
import type { Access } from "@/lib/roles";
import { bootcampStaffNow, onActiveBootcampStaff } from "@/lib/scheduler/staff-access";

export type UserRow = {
  workshopRole?: WorkshopRole;
  trainingRole?: TrainingRole | null;
  assessmentsRole?: AssessmentsRole | null;
  eventsRole?: EventsRole | null;
  isPlatformAdmin?: boolean;
};

/** What a stored user may do; an empty row is an account that has none. */
export async function accessOf(row: UserRow, email: string | null | undefined): Promise<Access> {
  return {
    workshop: row.workshopRole ?? "none",
    training: row.trainingRole ?? null,
    assessments: row.assessmentsRole ?? null,
    events: row.eventsRole ?? null,
    platform: row.isPlatformAdmin ?? false,
    activeBootcampStaff: await onActiveBootcampStaff(email),
    bootcampStaff: await bootcampStaffNow(email),
    manager: await isManagerNow(email),
    participating: await isParticipantNow(email),
    eventStaff: await eventStaffNow(email),
  };
}
