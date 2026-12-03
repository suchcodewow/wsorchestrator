/**
 * What copying a schedule brings across: the sessions, and with them who runs each, its rooms and (on a
 * bootcamp) its eVals assessment; and the checklists. Without sessions the schedule's own are kept as they are.
 * Shared by the copy dialog and `copyOwnedSchedule`.
 */

export type CopyParts = { sessions: boolean; staff: boolean; rooms: boolean; assessments: boolean; checklists: boolean };

export const COPY_ALL: CopyParts = { sessions: true, staff: true, rooms: true, assessments: true, checklists: true };

export const COPY_NONE: CopyParts = { sessions: false, staff: false, rooms: false, assessments: false, checklists: false };
