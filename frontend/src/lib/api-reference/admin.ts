import {
  FOOD_ORDER_LIST,
  RECORDING_LIST,
  GUEST_JUDGE_LIST,
  INTAKE_RESPONSE_LIST,
  JUDGE_PROSPECT_LIST,
  ASSESSMENT_ATTENDEE_LIST,
  ASSESSMENT_LIST,
  AUDIT_LIST,
  BOOTCAMP_COHORT_LIST,
  BOOTCAMP_MEETING_CHANGE_LIST,
  BOOTCAMP_MEETING_RUN_LIST,
  BOOTCAMP_LIST,
  BOOTCAMP_RECORD_LIST,
  CURRENT_COHORT_LIST,
  EXEMPT_LIST,
  DOMAIN_LIST,
  EMPLOYEE_LIST,
  FRAME_DOMAIN_LIST,
  VAL_CHANNEL_LIST,
  HIBOB_SYNC_LIST,
  WORKDAY_EMPLOYEE_LIST,
  WORKDAY_SYNC_LIST,
  HISTORY_STATUSES,
  STAFF_LIST,
  LIVE_SESSIONS_SHOWS,
  ORGANIZATION_LIST,
  PREVIOUS_SESSION_LIST,
  RELEASE_NOTICE_LIST,
  RELEASE_NOTICE_MESSAGE_LIST,
  SESSION_COMMENT_LIST,
  SESSION_TYPE_LIST,
  MEETING_SELECTION_LIST,
  MEETING_SYNC_CHANGE_LIST,
  MEETING_SYNC_LIST,
  SLACK_CONTACT_LIST,
  SLACK_SYNC_CHANGE_LIST,
  SLACK_SYNC_LIST,
  CHANNEL_CONTACT_LIST,
  SURVEY_RESPONSE_LIST,
  SURVEY_RESULT_LIST,
  TITLE_LIST,
  USER_LIST,
  FACILITY_LIST,
  VIDEO_FEEDBACK_LIST,
  VIDEO_FEEDBACK_SUMMARY_LIST,
} from "@/lib/list-specs";
import {
  ASSESSMENT_WEIGHT,
  BOOTCAMP_EXAM,
  BOOTCAMP_PG,
  BOOTCAMP_LIMITS,
  BOOTCAMP_SCORE,
  CHECKLIST_LIMITS,
  EVALS_ASSESSMENT_LIMITS,
  FACILITY_LIMITS,
  FOOD_ORDER_LIMITS,
  INTAKE_LIMITS,
  MEETING_SELECTION_LIMITS,
  RECORDING_LIMITS,
  SCHEDULE_LIMITS,
  SUPERLATIVE_LIMITS,
  SURVEY_LIMITS,
  VIDEO_FEEDBACK_LIMITS,
} from "@/db/schema";
import { PAGE_SIZE } from "@/lib/paging";
import { RECORDING_RETENTION_DAYS, UPLOAD_STALLED_MS, UPLOAD_URL_BATCH } from "@/lib/recording/video";
import { CHECKLIST_ITEM_ROW } from "./account";
import { GUEST_JUDGE_DEPARTMENTS, GUEST_SPEAKER_LIMITS } from "@/lib/logistics/guest-judge-values";
import { PAGE_FIELDS, listQuery } from "./paging";
import { ACCESS_LABELS, type Endpoint, type EndpointGroup, type Field } from "./types";

type EndpointError = NonNullable<Endpoint["errors"]>[number];

const STAFF_FIELD: Field = {
  name: "staff",
  type: '(string | { email, level: "view" | "edit" })[]',
  note: `its whole Additional Staff, up to ${BOOTCAMP_LIMITS.staff}, each in the employee list: an email keeps their level (View when new), an object sets it; replaces the set, left out keeps it, and only a Training Administrator may send it. Still taken under its old name, judges`,
};

const COMPLETE_ACTIVE_FIELD: Field = {
  name: "completeActive",
  type: "string",
  note: "with status active, the id of the bootcamp active now, to mark complete in the same write",
};

const FACILITY_FIELD: Field = {
  name: "facilityId",
  type: "string | null",
  note: "the facility it is held at, or null for none yet; changing it takes every room off its sessions",
};

const UNKNOWN_FACILITY_ERROR: EndpointError = {
  status: 400,
  error: "unknown_facility",
  when: "facilityId names no facility",
};

const BOOTCAMP_ID: Field = { name: "id", type: "string", required: true, note: "the bootcamp's id" };
const SESSION_ID: Field = { name: "sessionId", type: "string", required: true, note: "the session's id" };
const CHECKLIST_ITEM_ID: Field = { name: "itemId", type: "string", required: true, note: "the checklist item's id" };
const CHECKLIST_DAY_PARAMS: Field[] = [
  BOOTCAMP_ID,
  { name: "track", type: `"btc" | "int" | "btc_se" | "int_se"`, required: true, note: "the track; each keeps its own checklist" },
  { name: "day", type: "number", required: true, note: "1-based, as a session's; 0 is Prep Day, before the bootcamp starts, on btc only" },
];

const COMMENT_SHAPE = "{ id, body, authorId: string | null, authorName, authorEmail, createdAt, mentions: { email, fullName }[] }";

const TRACK_TYPE = `"btc" | "int" | "btc_se" | "int_se"`;
const KIND_TYPE = `"main" | "breakout" | "unstructured"`;
const AUDIENCE_TYPE = `"both" | "sales" | "engineers"`;
const COLOR_TYPE = `"slate" | "red" | "orange" | "amber" | "green" | "teal" | "blue" | "violet" | "pink"`;
const RECORDING_TAKE_SHAPE = `{ takeId, contributor, startedAt, durationMs: number | null, bytes: number, kinds: ("camera" | "screen")[], status: "uploading" | "assembling" | "ready" | "failed", stalled: boolean }`;
const VIDEO_FEEDBACK_SHAPE = `{ id, rating: "up" | "down", video: { kind: "mimir_concept" | "recording", id, label }, positionSeconds: number, language: "en" | "es", videoObject: string | null, comment: string | null, status: "pending" | "accepted" | "ignored" | "applied", user: { id, name, email } | null, createdAt }`;
const RECORDING_TRACK_SHAPE = `{ id, takeId, kind: "camera" | "screen", mimeType, startedAt, offsetMs: number, contributor, status: "uploading" | "assembling" | "ready" | "failed", chunks: number | null, durationMs: number | null, fileBytes: number | null, error: string | null, lastChunkAt: string | null, stalled: boolean }`;

const MINUTES_NOTE = `a multiple of ${SCHEDULE_LIMITS.slot} from ${SCHEDULE_LIMITS.slot} to ${SCHEDULE_LIMITS.maxMinutes}`;

const SESSION_SHAPE = `{ id, track: ${TRACK_TYPE}, day: number, start: number, minutes: number, lane: number, kind, audience: ${AUDIENCE_TYPE}, typeId: string | null, name, description, emoji, color, roomId: string | null, assessmentId: string | null, noAssessment: boolean, staff: { email, fullName, leader: boolean, roomId: string | null }[], comments: number, largestGroup: number, assigned: string[], updatedAt }`;

const CLASH_SHAPE = `{ sessionId, name, track, day, start: number, end: number, what: { kind: "person", email, fullName } | { kind: "room", roomId } | { kind: "audience", group: "sales" | "engineers" }, where?: string }`;

const GROUP_ATTENDEE_SHAPE = `{ email, fullName, title, track: "sales" | "engineer" }`;

const GROUP_SHAPE = "{ email, fullName, instructorEmail, track: string | null }";

export const SESSION_TYPE_SHAPE = `{ id, name, kind: ${KIND_TYPE}, emoji, color, minutes: number, description, position: number }`;

export const SESSION_LOOK_FIELDS: Field[] = [
  {
    name: "kind",
    type: KIND_TYPE,
    required: true,
    note: "main: one room; breakout: a room per instructor; unstructured: no one and no room",
  },
  { name: "name", type: "string", required: true, note: `up to ${SCHEDULE_LIMITS.name} characters` },
  { name: "minutes", type: "number", required: true, note: MINUTES_NOTE },
  { name: "emoji", type: "string", note: `up to ${SCHEDULE_LIMITS.emoji} characters; default none` },
  { name: "color", type: COLOR_TYPE, note: "default slate" },
  { name: "description", type: "string", note: `up to ${SCHEDULE_LIMITS.description} characters` },
];

const SESSION_STAFF_FIELDS: Field[] = [
  {
    name: "audience",
    type: AUDIENCE_TYPE,
    note: "who it is taught to; left out of a new session, engineers on an SE track and both on a class. Ignored for an unstructured session",
  },
  { name: "typeId", type: "string | null", note: "the session type it was started from" },
  { name: "roomId", type: "string | null", note: "a main session's room, from the bootcamp's facility" },
  {
    name: "assessmentId",
    type: "string | null",
    note: "a breakout's eVals assessment, of the stage its track is taught to: its instructors score their groups on it, and each finds theirs under mine on GET /api/evals/scoring/{assessmentId}. Ignored for any other kind",
  },
  {
    name: "noAssessment",
    type: "boolean",
    note: "a breakout with No assessment picked on purpose: nothing is scored, and the schedule and eVals settings stop warning that it has none. An assessmentId given drops it; ignored for any other kind",
  },
  {
    name: "staff",
    type: "{ email, leader?: boolean, roomId?: string | null }[]",
    note: `up to ${SCHEDULE_LIMITS.staff}, exactly one the leader; each a Training administrator or on the bootcamp's Additional Staff; roomId is a breakout instructor's room`,
  },
];

const SESSION_ERRORS: EndpointError[] = [
  { status: 400, error: "invalid", when: "the body is not that shape" },
  { status: 400, error: "no_leader", when: "staff is not empty and does not mark exactly one leader" },
  {
    status: 400,
    error: "not_instructor",
    when: "someone added is neither a Training administrator nor on the bootcamp's Additional Staff; email names them",
  },
  { status: 400, error: "unknown_room", when: "a room is not one of the bootcamp's facility's" },
  { status: 400, error: "shared_room", when: "two breakout instructors are given the same room" },
  { status: 400, error: "unknown_type", when: "typeId names no session type" },
  { status: 400, error: "unknown_assessment", when: "assessmentId names no assessment, or one of the other stage" },
  { status: 404, error: "not_found", when: "no such bootcamp or session" },
];

const FILL_ERRORS: EndpointError[] = [
  { status: 404, error: "not_found", when: "no such bootcamp" },
  { status: 409, error: "has_sessions", when: "it has a schedule already and replace is not true" },
];

const NOT_EMPLOYEE_ERROR: EndpointError = {
  status: 400,
  error: "not_employee",
  when: "someone on its Additional Staff is not at Harness, in the employee list; email names them",
};

const ACTIVE_EXISTS_ERROR: EndpointError = {
  status: 409,
  error: "active_exists",
  when: "status is active, another bootcamp already is, and completeActive does not name it; active names it",
};

const SURVEY_DAY_SHAPE = `{ stage: "bootcamp" | "intermediate", day: number, audiences: ("sales" | "engineer")[], assigned: number, answered: number }`;
const SURVEY_SESSION_SHAPE = `{ id, track: ${TRACK_TYPE}, name, emoji, start: number, minutes: number, leader?: string }`;
const MY_SURVEY_SHAPE = `{ id, stage: "bootcamp" | "intermediate" | null, audience: "sales" | "engineer" | null, context, day: number, date, sessions: ${SURVEY_SESSION_SHAPE}[], answers: { sessions: Record<string, { rating: number, feedback }>, dayRating: number, dayChange } | null, submittedAt: string | null }`;
const SURVEY_CARD_SHAPE = `{ id, bootcampId, startDate, stage: "bootcamp" | "intermediate", audience: "sales" | "engineer", day: number, date, sessions: number, assigned: number, responses: number, average: number }`;
const SUPERLATIVE_SHAPE = "{ id, title }";
const SUPERLATIVE_LIST_SHAPE = `{ superlatives: ${SUPERLATIVE_SHAPE}[], updatedAt: string | null }`;
const SUPERLATIVE_STATUS_SHAPE = "{ assigned: number, answered: number } | null";
const MY_SUPERLATIVES_SHAPE = `{ id, startDate, title, context, superlatives: ${SUPERLATIVE_SHAPE}[], ballot: { email, fullName }[], votes: Record<string, string> | null, submittedAt: string | null }`;
const SURVEY_RESULT_SHAPE = `{ id, bootcampId: string | null, eventId: string | null, startDate, stage: string | null, audience: string | null, day: number, date, group, title, assigned: number, responses: number, average: number | null, summarizedAt: string | null, sessions: (${SURVEY_SESSION_SHAPE} & { average: number | null, ratings: number, comments: number, breakdown: [number, number, number, number, number], summary: string | null })[] }`;

const INTAKE_QUESTION_SHAPE = `{ id, kind: "short" | "paragraph" | "choice" | "checkboxes" | "dropdown", title, description, required: boolean, options: string[], other: boolean }`;

const INTAKE_FORM_FIELDS: Field[] = [
  {
    name: "introduction",
    type: "string",
    note: `up to ${INTAKE_LIMITS.introduction} characters, shown above the first question with its line breaks kept; left out, none`,
  },
  {
    name: "questions",
    type: `${INTAKE_QUESTION_SHAPE}[]`,
    required: true,
    note: `0 to ${INTAKE_LIMITS.questions}, in the order asked, each id distinct; with none, nobody is asked the form or reminded of it. A question's title is up to ${INTAKE_LIMITS.title} characters and its description up to ${INTAKE_LIMITS.description}. A choice, checkboxes or dropdown question needs 1 to ${INTAKE_LIMITS.options} distinct options of up to ${INTAKE_LIMITS.option} characters; other adds a free-text "Other" to choice and checkboxes, and is ignored on the rest`,
  },
];

const INTAKE_FORM_PARAM: Field = {
  name: "form",
  type: '"bootcamp" | "intermediate"',
  required: true,
  note: "Pre-Bootcamp or Pre-Intermediate",
};

const FOOD_ORDER_SHAPE = "{ id, vendor, arrivesAt, needs, fileName: string | null, fileBytes: number | null, arrived: boolean, updatedAt }";

const FOOD_ORDER_FIELDS: Field[] = [
  { name: "vendor", type: "string", required: true, note: `who it is from, up to ${FOOD_ORDER_LIMITS.vendor} characters` },
  { name: "arrivesAt", type: "string", required: true, note: "when it arrives, an ISO 8601 date and time with an offset" },
  {
    name: "needs",
    type: "string",
    note: `what the training team needs from it, up to ${FOOD_ORDER_LIMITS.needs} characters; one thing a line prints as a checklist`,
  },
  { name: "file", type: "File", note: `the vendor's PDF, under ${FOOD_ORDER_LIMITS.bytes / (1024 * 1024)} MB` },
];

const FOOD_ORDER_FORM_ERRORS: EndpointError[] = [
  { status: 400, error: "invalid", when: "vendor or arrivesAt is missing or malformed" },
  { status: 413, error: "too_large", when: `the file is ${FOOD_ORDER_LIMITS.bytes / (1024 * 1024)} MB or more` },
  { status: 415, error: "not_pdf", when: "the file is not a PDF" },
];

export const ADMIN_GROUPS: EndpointGroup[] = [
  {
    id: "page-tours",
    title: "Page tours",
    intro:
      "The walk-through a page plays the first time someone opens it, and again from the question mark in the header. A tour is written against a path pattern, where a [name] segment stands for any one segment: /workshops/[id] serves every workshop's page. When several patterns match a page, the one with the most written-out segments wins.",
    endpoints: [
      {
        method: "GET",
        path: "/api/tours/match",
        summary: "The tour of the page at a path, the version of it the caller last saw, and whether they may edit it.",
        access: "signedIn",
        token: true,
        query: [
          { name: "path", type: "string", required: true, note: "the page's path, starting with /; a query or trailing slash is ignored" },
        ],
        returns: `{ tour: { id, pathPattern, version: number, updatedAt, steps: { id, title, body, placement: "auto" | "top" | "bottom" | "left" | "right", target: { tour?, id?, role?, name?, path?, label } }[] } | null, seenVersion: number, canEdit: boolean }`,
        errors: [{ status: 400, error: "invalid_path", when: "path is missing or does not start with /" }],
      },
      {
        method: "PUT",
        path: "/api/tours",
        summary: "Writes the tour of a path pattern in full, creating it if there is none.",
        access: "pageAdmin",
        token: true,
        notes:
          "Every step is replaced and the version goes up by one, which plays the tour again for everyone who saw an earlier version. A target needs at least one way of finding its element: tour (a data-tour attribute), id, role with name, or path (a CSS selector).",
        query: [{ name: "pattern", type: "string", required: true, note: "a path pattern: /workshops/[id]" }],
        body: {
          kind: "json",
          fields: [
            {
              name: "version",
              type: "number",
              note: "the version the edit started from; omit to create, or to overwrite whatever is there",
            },
            {
              name: "steps",
              type: `{ title, body, placement?: "auto" | "top" | "bottom" | "left" | "right", target: { tour?, id?, role?, name?, path?, label? } }[]`,
              required: true,
              note: "1–30; title up to 120 characters, body up to 1000",
            },
          ],
        },
        returns: "{ tour }, as GET /api/tours/match returns it",
        errors: [
          { status: 400, error: "invalid_pattern", when: "pattern is missing or not a path pattern" },
          { status: 400, error: "invalid", when: "the body does not parse, or a target has no way of finding its element" },
          { status: 409, error: "conflict", when: "version is not the tour's current one; the body also carries the current version" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/tours",
        summary: "Removes the tour of a path pattern, and the record of who saw it.",
        access: "pageAdmin",
        token: true,
        query: [{ name: "pattern", type: "string", required: true, note: "a path pattern: /workshops/[id]" }],
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid_pattern", when: "pattern is missing or not a path pattern" },
          { status: 404, error: "not_found", when: "no tour is written against that pattern" },
        ],
      },
      {
        method: "POST",
        path: "/api/tours/seen",
        summary: "Records that the caller finished or skipped a version of a tour, so it does not play for them by itself again.",
        access: "signedIn",
        token: true,
        notes: "A version newer than the tour's own counts as its own; a version older than one already recorded changes nothing.",
        body: {
          kind: "json",
          fields: [
            { name: "tourId", type: "string", required: true, note: "UUID" },
            { name: "version", type: "number", required: true },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid", when: "the body does not parse" },
          { status: 404, error: "not_found", when: "no such tour" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/tours/seen",
        summary: "Forgets every tour the caller has seen, so each plays for them by itself again.",
        access: "signedIn",
        token: true,
        returns: "{ ok: true, reset: number }",
        notes: "reset is how many tours were forgotten.",
      },
    ],
  },
  {
    id: "users",
    title: "Users and invites",
    endpoints: [
      {
        method: "GET",
        path: "/api/users",
        summary: "Lists accounts a page at a time, as the Users page shows them.",
        access: "userAdmin",
        token: true,
        notes:
          "Test accounts come first, then everyone else, each in the order asked for. pendingAdmins lists the SITE_ADMIN_EMAILS addresses that have not signed in yet, whichever page is asked for.",
        query: listQuery(USER_LIST.sorts, "the name or email"),
        returns: `{ users: { id, name, email, workshopRole, trainingRole, assessmentsRole, eventsRole, isPlatformAdmin, isBootstrapAdmin, isTestAccount, workshopCount }[], ${PAGE_FIELDS}, pendingAdmins: string[] }`,
      },
      {
        method: "POST",
        path: "/api/users",
        summary: "Adds an employee as an account, with the roles given, before they first sign in.",
        access: "platform",
        token: false,
        notes:
          "The address must be on the employee list (GET /api/evals/employees); the account takes the employee's name. Their first Google sign-in links to it by address. It does not let them sign in from a domain that is not allowed. Change its roles afterwards with PATCH /api/users/{id}.",
        body: {
          kind: "json",
          fields: [
            { name: "email", type: "string", required: true, note: "an employee's address" },
            {
              name: "workshopRole",
              type: `"none" | "contributor" | "operator" | "manager" | "administrator"`,
              note: `defaults to "none"`,
            },
            { name: "trainingRole", type: `"viewer" | "administrator" | null`, note: "defaults to null" },
            { name: "assessmentsRole", type: `"viewer" | "administrator" | null`, note: "defaults to null" },
            { name: "eventsRole", type: `"manager" | "administrator" | null`, note: "defaults to null" },
            { name: "isPlatformAdmin", type: "boolean", note: "defaults to false" },
          ],
        },
        returns: "201 { user: { id, name, email } }",
        errors: [
          { status: 400, error: "invalid_body", when: "email is missing, or a role is not one of those listed" },
          { status: 404, error: "not_employee", when: "nobody on the employee list has that address" },
          { status: 409, error: "exists", when: "an account already has that address" },
        ],
      },
      {
        method: "PATCH",
        path: "/api/users/{id}",
        summary: "Sets one of a user's roles, or their platform administrator flag.",
        access: "userAdmin",
        token: false,
        notes:
          "Any area's administrator passes the gate, but may set only that area's role; setting `platform` needs a platform administrator. Nobody changes their own roles. Only a platform administrator may change anything on another platform administrator. Platform administration cannot be removed from someone listed in SITE_ADMIN_EMAILS, since sign-in would grant it back.",
        params: [{ name: "id", type: "string", required: true, note: "the user's id" }],
        body: {
          kind: "json",
          fields: [
            {
              name: "area",
              type: `"workshop" | "training" | "assessments" | "events" | "platform"`,
              required: true,
              note: "picks which of the fields below applies",
            },
            {
              name: "role",
              type: `"none" | "contributor" | "operator" | "manager" | "administrator"`,
              note: "required when area is workshop",
            },
            {
              name: "role",
              type: `"viewer" | "administrator" | "manager" | null`,
              note: "required when area is training, assessments or events (events takes manager or administrator, the others viewer or administrator); null removes access. An Assessments Administrator also runs Diagnostic; who takes it is set by its Participants, not a role.",
            },
            { name: "value", type: "boolean", note: "required when area is platform" },
          ],
        },
        returns: '{ ok: true, area, role } or { ok: true, area: "platform", value }',
        errors: [
          { status: 400, error: "invalid_body", when: "the body does not match one of the five shapes" },
          { status: 403, error: "forbidden", when: "you do not administer that area" },
          { status: 403, error: "platform_target", when: "the target is a platform administrator and you are not" },
          { status: 404, error: "not_found", when: "no such user" },
          { status: 409, error: "self", when: "the target is you" },
          { status: 409, error: "bootstrap", when: "removing platform administration from a SITE_ADMIN_EMAILS address" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/users/{id}",
        summary: "Deletes an account.",
        access: "platform",
        token: false,
        notes:
          "Removes the account, its sessions and its own settings. What they authored stays, unattributed. Irreversible. Refused while the user owns any workshop, because workshops are torn down through the workshop, not by deleting a person.",
        params: [{ name: "id", type: "string", required: true, note: "the user's id" }],
        returns: "{ ok: true }",
        errors: [
          { status: 404, error: "not_found", when: "no such user" },
          { status: 409, error: "self", when: "the target is you" },
          { status: 409, error: "bootstrap", when: "the user is in SITE_ADMIN_EMAILS, so sign-in would recreate them" },
          { status: 409, error: "owns_workshops", when: "the user owns one or more workshops" },
        ],
      },
      {
        method: "POST",
        path: "/api/users/invites",
        summary: "Creates an invite link that grants roles to whoever follows it.",
        access: "userAdmin",
        token: false,
        notes:
          "You may grant only roles in areas you administer. The link works for anyone, any number of times, for 15 minutes. It never grants platform administration. It is checked again on use, so it stops working if you lose the role.",
        body: {
          kind: "json",
          fields: [
            {
              name: "workshopRole",
              type: `"none" | "contributor" | "operator" | "manager" | "administrator" | null`,
              required: true,
              note: `null or "none" grants no workshop access`,
            },
            {
              name: "trainingRole",
              type: `"viewer" | "administrator" | null`,
              required: true,
            },
            {
              name: "assessmentsRole",
              type: `"viewer" | "administrator" | null`,
              note: "defaults to null",
            },
            {
              name: "eventsRole",
              type: `"manager" | "administrator" | null`,
              note: "defaults to null",
            },
          ],
        },
        returns: '201 { path: "/invite/{token}", expiresAt: ISO 8601 string }',
        errors: [
          { status: 400, error: "invalid_body", when: "the body does not parse" },
          { status: 400, error: "empty", when: "the link would grant nothing" },
          { status: 403, error: "forbidden", when: "it grants a role in an area you do not administer" },
        ],
      },
      {
        method: "POST",
        path: "/api/invites/accept",
        summary: "Takes up an invite link as the signed-in user.",
        access: "signedIn",
        token: false,
        notes:
          "The roles apply only if you have no access in any area; anyone who already has access is left as they are and gets applied: false.",
        body: {
          kind: "json",
          fields: [{ name: "token", type: "string", required: true, note: "the token from the invite path; 1–200 characters" }],
        },
        returns: "{ applied: boolean, home: string }",
        errors: [
          { status: 400, error: "invalid_body", when: "token is missing or too long" },
          { status: 404, error: "not_found", when: "no such link" },
          { status: 410, error: "expired", when: "the link is past its 15 minutes" },
          { status: 410, error: "revoked", when: "its creator no longer administers an area it grants" },
        ],
      },
      {
        method: "GET",
        path: "/api/users/test-accounts",
        summary: "Finds test accounts to view the app as, or to add as Diagnostic Participants, by name or address.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "A test account is an account made to test the app as, outside production. Viewing as one (POST /api/me/impersonation with its email), changes go through, except on session-only routes. suggestedName is a famous film or television character's name that no account has yet, for a new one to start with; it is null once all 100 are taken, and on production. On production enabled is false and testAccounts is always empty. At most 8 are returned.",
        query: [
          { name: "q", type: "string", note: "matched against the name and the address; empty matches every one" },
          { name: "skip", type: "string", note: "a name suggestedName must not be, to ask for a different one" },
        ],
        returns: "{ enabled: boolean, testAccounts: { id, name, email }[], suggestedName: string | null }",
      },
      {
        method: "POST",
        path: "/api/users/test-accounts",
        summary: "Makes a test account, with no roles or as a copy of an employee's account.",
        access: "platform",
        token: false,
        notes:
          "Its address is generated on test-account.invalid, which no Google account can have, so nobody can sign in as it. With copyFrom it starts with the roles in each area, theme and calendar settings, and Diagnostic track of the account with that address, copied once; an employee who has never signed in has no account, so it starts with no roles, as they would. Their Diagnostic sittings, Coach Canary progress and Harness credentials are not copied, nor being a manager or on Additional Staff, which follow from their own address. Change its roles afterwards with PATCH /api/users/{id}, and delete it with DELETE /api/users/{id}.",
        body: {
          kind: "json",
          fields: [
            { name: "name", type: "string", required: true, note: "1–80 characters" },
            {
              name: "copyFrom",
              type: "string",
              note: "the email of an employee, from GET /api/evals/employees, or of any account; not a platform administrator",
            },
          ],
        },
        returns: "201 { testAccount: { id, name, email } }",
        errors: [
          { status: 400, error: "invalid_body", when: "name is missing or longer than 80 characters, or copyFrom is blank" },
          { status: 400, error: "invalid", when: "name is blank" },
          { status: 404, error: "source_not_found", when: "neither an employee nor an account has the copyFrom address" },
          { status: 409, error: "platform_source", when: "the copyFrom account is a platform administrator" },
          { status: 409, error: "production", when: "this deployment is production" },
        ],
      },
      {
        method: "POST",
        path: "/api/users/test-accounts/{id}/reset",
        summary: "Gives a test account a fresh start.",
        access: "platform",
        token: false,
        notes:
          "Everything that is the account's own goes, as if it were deleted, Diagnostic sittings and track included, and it comes back with the same id, name, address and roles. What it authored elsewhere stays, unattributed.",
        params: [{ name: "id", type: "string", required: true, note: "the test account's id" }],
        returns: "{ ok: true }",
        errors: [
          { status: 404, error: "not_found", when: "no test account has that id; a real account is never reset" },
          { status: 409, error: "owns_workshops", when: "the account owns one or more workshops" },
          { status: 409, error: "production", when: "this deployment is production" },
        ],
      },
    ],
  },
  {
    id: "cohorts",
    title: "Cohorts",
    endpoints: [
      {
        method: "GET",
        path: "/api/cohorts/current",
        summary:
          "Lists the org members still to train — bootcamp and intermediate candidates — narrowed to a stage and a track, a page at a time. The deferred are left out; GET /api/cohorts/deferred lists them.",
        access: "cohortReader",
        token: true,
        notes:
          "A bootcamp candidate is anyone under the Organization Leader, on the sales, engineer or deferred track or on none, who has attended no BTC; an intermediate candidate has attended a BTC and no INT. Someone attended a class when they were assessed in it at a bootcamp whose class has since been released (POST /api/reporting/bootcamp/release). Either must also pass the date cutoffs in GET /api/evals/candidate-cutoffs, which cutoffs echoes. The ignored and exempt tracks are left out. A track is, first, one an administrator set by hand with PUT /api/cohorts/current/track, which overridden marks, exempt among them; then ignored for a title on the Ignored list; then deferred when their HiBob start date is fewer than deferral.days before deferral.bootcampStart, or after it; then the Sales or Engineer list their title is on. undecided is a title on no list. members includes anyone deferred only with deferred=show, which only a Training Viewer or above may ask for (403 otherwise), and track cannot ask for them alone; GET /api/cohorts/deferred lists them alone. deferral echoes GET /api/evals/deferral-days. counts gives each stage on each track, deferred included; each stage's counts ignore the track filter, each track's ignore the stage filter, and neither depends on the search. unanswered is the same counts of only those who have not RSVP'd: registered for the next class of their stage by saving its registration form (with no class active or scheduled, saved any answers to it). Answers saved for an earlier class do not count. activeBootcamp is the one active bootcamp, or null. No scores are returned, to anyone; GET /api/reporting/bootcamp/people/{key} and the eVals routes have them. meetings lists where each member stands with each Google meeting picked for their stage and track (GET /api/evals/google-meetings): attended, by Zoom or an administrator's mark; accepted or pending on the invite they hold, startsAt and endsAt being when it runs (on a meeting without allOccurrences, one they declined is not the invite they hold); uninvited until the next sync invites them, startsAt and endsAt then being the occurrence it would pick, as the sync picks it, with predicted true (null on a meeting with nothing to offer yet); or none_left with no occurrence left in their window: before the active bootcamp, or, for an Intermediate meeting they will take after it, from the day after its last day to the next intermediate class; or finished in place of none_left on a meeting with allOccurrences, where having none left needs nothing more. marked is an administrator's mark, or null when Zoom decides. timezone is the member's own, or null when the app has none. outOfHours is true when that occurrence is still to come and, in their time zone, starts before 9:00, ends after 17:00 or ends on a later day; it is false for anyone with no time zone. instances is null unless the meeting invites to every occurrence; then it lists, soonest first, each occurrence they hold an invite to, attended or missed once Zoom has been read and accepted or pending before, leaving when the next sync would take them off it, and each the next sync would add them to, uninvited, and outOfHours is true when any of them is. leaving is null unless the next sync would take them off an invite it added; then occurrences lists those, soonest first, why says they attended, the meeting is no longer for them (not_for_them, the one case where a meeting not picked for their stage and track is listed), or it is one more invite than they should hold (extra), and dryRun is true while the sync only logs what it would do. It is null with no active bootcamp or with the test group on, when no sync changes these invites. mark is leaving when that leaves them with no invite still to come. recordKey is the key of their page on GET /api/reporting/bootcamp/people/{key} once they have attended a BTC, and null before. btcDate is the day of the latest BTC they attended.",
        query: [
          { name: "stage", type: `"bootcamp" | "intermediate"`, note: "only that stage; both if omitted" },
          { name: "track", type: `"sales" | "engineer" | "undecided"`, note: "only that track; all three if omitted" },
          { name: "rsvp", type: `"none"`, note: "only those not registered for the next class of their stage" },
          { name: "deferred", type: `"show"`, note: "the deferred too, when no track is given; a Training Viewer or above only" },
          ...listQuery(CURRENT_COHORT_LIST.sorts, "the name, email, title or track"),
        ],
        returns: `{ stage: string | null, track: string | null, rsvp: "none" | null, deferred: boolean, members: { id, email, fullName, title, department, site, reportsToEmail, reportsToName, startDate: "YYYY-MM-DD" | null, activeEffectiveDate: "YYYY-MM-DD" | null, track: "sales" | "engineer" | "other" | "undecided", overridden: boolean, added: boolean, stage: "bootcamp" | "intermediate", recordKey: string | null, btcDate: "YYYY-MM-DD" | null, meetings: { meetingId, name, mark: "leaving" | "attended" | "accepted" | "pending" | "uninvited" | "none_left" | "finished", marked: boolean | null, startsAt: ISO 8601 string | null, endsAt: ISO 8601 string | null, predicted: boolean, timezone: string | null, outOfHours: boolean, instances: { startsAt: ISO 8601 string, endsAt: ISO 8601 string, mark: "attended" | "missed" | "accepted" | "pending" | "uninvited" | "leaving", outOfHours: boolean }[] | null, leaving: { why: "attended" | "not_for_them" | "extra", dryRun: boolean, occurrences: { startsAt: ISO 8601 string, endsAt: ISO 8601 string }[] } | null }[] }[], ${PAGE_FIELDS}, counts: Record<"bootcamp" | "intermediate", { sales: number, engineer: number, undecided: number, deferred: number }>, unanswered: the same as counts, syncedAt: ISO 8601 string | null, cutoffs: { startDateOnOrAfter: "YYYY-MM-DD" | null, activeEffectiveDateAfter: "YYYY-MM-DD" | null }, deferral: { days: number, bootcampStart: "YYYY-MM-DD" | null }, activeBootcamp: { id, startDate, btcDays, intDays } | null }`,
        errors: [
          { status: 400, error: "invalid_stage", when: "stage is neither bootcamp nor intermediate" },
          { status: 400, error: "invalid_track", when: "track is not sales, engineer or undecided" },
          { status: 400, error: "invalid_rsvp", when: "rsvp is given and is not none" },
          { status: 400, error: "invalid_deferred", when: "deferred is given and is not show" },
          {
            status: 403,
            error: "forbidden",
            when: "deferred=show from someone below Training Viewer, such as the active bootcamp's Additional Staff",
          },
        ],
      },
      {
        method: "GET",
        path: "/api/cohorts/current/emails",
        summary:
          "Lists the email address of everyone GET /api/cohorts/current would show for the same filters and search, across every page.",
        access: "cohortReader",
        token: true,
        notes:
          "Takes stage, track, rsvp, deferred and q as GET /api/cohorts/current does, and draws the same people, so the list matches the table however many pages it has. emails is in the table's default name order, one address per person, with no names or other fields. The Cohort tab's copy button calls it.",
        query: [
          { name: "stage", type: `"bootcamp" | "intermediate"`, note: "only that stage; both if omitted" },
          { name: "track", type: `"sales" | "engineer" | "undecided"`, note: "only that track; all three if omitted" },
          { name: "rsvp", type: `"none"`, note: "only those not registered for the next class of their stage" },
          { name: "deferred", type: `"show"`, note: "the deferred too, when no track is given; a Training Viewer or above only" },
          { name: "q", type: "string", note: "only those whose name, email, title or track matches" },
        ],
        returns: `{ stage: string | null, track: string | null, rsvp: "none" | null, deferred: boolean, emails: string[] }`,
        errors: [
          { status: 400, error: "invalid_stage", when: "stage is neither bootcamp nor intermediate" },
          { status: 400, error: "invalid_track", when: "track is not sales, engineer or undecided" },
          { status: 400, error: "invalid_rsvp", when: "rsvp is given and is not none" },
          { status: 400, error: "invalid_deferred", when: "deferred is given and is not show" },
          {
            status: 403,
            error: "forbidden",
            when: "deferred=show from someone below Training Viewer, such as the active bootcamp's Additional Staff",
          },
        ],
      },
      {
        method: "GET",
        path: "/api/cohorts/deferred",
        summary: "Lists the bootcamp and intermediate candidates on the deferred track, narrowed to a stage, a page at a time.",
        access: "trainingViewer",
        token: true,
        notes:
          "A candidate is drawn as for GET /api/cohorts/current, which says who is deferred: their HiBob start date is fewer than deferral.days before deferral.bootcampStart, or after it, or an administrator deferred them with PUT /api/cohorts/current/track, which overridden marks. Any other track takes them off this list and onto GET /api/cohorts/current. counts gives how many are deferred in each stage, whatever the stage filter or the search. deferral echoes GET /api/evals/deferral-days; bootcampStart is the active bootcamp's start, or else the next scheduled one's, or null when there is neither, when no one is deferred by the rule. activeBootcamp is the one active bootcamp, or null. No scores are returned, to anyone.",
        query: [
          { name: "stage", type: `"bootcamp" | "intermediate"`, note: "only that stage; both if omitted" },
          ...listQuery(CURRENT_COHORT_LIST.sorts, "the name, email, title or track"),
        ],
        returns: `{ stage: string | null, members: { id, email, fullName, title, department, site, reportsToEmail, reportsToName, startDate: "YYYY-MM-DD" | null, activeEffectiveDate: "YYYY-MM-DD" | null, track: "deferred", overridden: boolean, added: boolean, stage: "bootcamp" | "intermediate", recordKey: string | null, btcDate: "YYYY-MM-DD" | null }[], ${PAGE_FIELDS}, counts: { bootcamp: number, intermediate: number }, syncedAt: ISO 8601 string | null, cutoffs: { startDateOnOrAfter: "YYYY-MM-DD" | null, activeEffectiveDateAfter: "YYYY-MM-DD" | null }, deferral: { days: number, bootcampStart: "YYYY-MM-DD" | null }, activeBootcamp: { id, startDate, btcDays, intDays } | null }`,
        errors: [
          { status: 400, error: "invalid_stage", when: "stage is neither bootcamp nor intermediate" },
          { status: 400, error: "invalid_track", when: "track is neither sales nor engineer" },
        ],
      },
      {
        method: "GET",
        path: "/api/cohorts/exempt",
        summary: "Lists everyone an administrator exempted from Bootcamp by hand, a page at a time.",
        access: "trainingViewer",
        token: true,
        notes:
          "Anyone pinned to the exempt track with PUT /api/cohorts/current/track, in the org or not; GET /api/cohorts/current leaves them out. stage is the one they would be in were they not exempt: bootcamp until they have attended a released BTC class, then intermediate. total counts everyone exempt, whatever the search.",
        query: listQuery(EXEMPT_LIST.sorts, "the name, email or title"),
        returns: `{ people: { id, email, fullName, title, department, startDate: "YYYY-MM-DD" | null, active: boolean, stage: "bootcamp" | "intermediate" }[], ${PAGE_FIELDS}, total: number }`,
      },
      {
        method: "DELETE",
        path: "/api/cohorts/exempt",
        summary: "Takes one person off Exempt and hands them back to the rules.",
        access: "trainingAdmin",
        token: true,
        notes:
          "Removes the pin, as automatic does on PUT /api/cohorts/current/track, but for anyone exempt, whether or not they are in the org. track is the one the rules give them now, or undecided for a title on no list.",
        body: { kind: "json", fields: [{ name: "email", type: "string", required: true, note: "an exempt person's" }] },
        returns: `{ email: string, track: "sales" | "engineer" | "ignored" | "deferred" | "undecided" | "other" }`,
        errors: [
          { status: 400, error: "invalid", when: "the body has no email" },
          { status: 404, error: "not_exempt", when: "that person is not exempt" },
        ],
      },
      {
        method: "GET",
        path: "/api/cohorts/previous",
        summary: "Lists each day BTC or INT was held, with how many people attended each, a page at a time.",
        access: "trainingViewer",
        token: true,
        notes:
          "A day is a session when it is the start of a bootcamp whose BTC or INT class has been released and someone was assessed in it. bootcamp and intermediate count the people assessed in each class. total and first count every session, whatever page is asked for; first is null when there are none.",
        query: listQuery(PREVIOUS_SESSION_LIST.sorts, "nothing", "desc").filter((f) => f.name !== "q"),
        returns: `{ sessions: { date: "YYYY-MM-DD", bootcamp: number, intermediate: number }[], ${PAGE_FIELDS}, total: number, first: "YYYY-MM-DD" | null }`,
      },
      {
        method: "GET",
        path: "/api/cohorts/previous/{date}",
        summary: "Lists who attended BTC and who attended INT on one day, each side a page at a time.",
        access: "trainingViewer",
        token: true,
        notes:
          "Each side is ordered by name, from the employee list, with anyone it has no name for last by email; fullName is null for them. active is false for anyone the last HiBob sync did not send: someone who has left, or whom HiBob never sent. key addresses their page, for GET /api/reporting/bootcamp/people/{key}.",
        params: [{ name: "date", type: "string", required: true, note: "YYYY-MM-DD" }],
        query: [
          {
            name: "bootcamp.page",
            type: "integer",
            note: `The bootcamp side's page, from 1. Default 1. A page holds at most ${PAGE_SIZE}.`,
          },
          { name: "intermediate.page", type: "integer", note: `The intermediate side's page, the same way.` },
        ],
        returns: `{ date: "YYYY-MM-DD", bootcamp: { rows: { key, email, fullName: string | null, active: boolean }[], ${PAGE_FIELDS} }, intermediate: the same }`,
        errors: [
          { status: 400, error: "invalid_date", when: "date is not a real YYYY-MM-DD day" },
          { status: 404, error: "not_found", when: "no released class was held that day" },
        ],
      },
      {
        method: "PUT",
        path: "/api/cohorts/current/track",
        summary:
          "Sets one org member's track by hand, or an added attendee's; sales, engineer and ignored put an org member's title on that list.",
        access: "trainingAdmin",
        token: true,
        notes:
          "sales, engineer and ignored put the person's title on that list, moving it off another list if it is on one, and re-track everyone in the org who holds it, compared as the lists compare titles; title says where it went, and is null when it was on that list already or the person has no title. Anyone else with the title whose track was set by hand keeps it. The person is also pinned to the choice where the rules still give them something else, such as a late start, and always when they have no title. undecided, deferred and exempt pin just this person; deferred takes them off the Cohort tab unless Show Deferred is on. A pin holds through every later sync, title-list change and bootcamp change, until automatic hands the person back to the rules; a Deferred pin also ends when the active bootcamp is marked complete. ignored and exempt take people off the Cohort tab. Someone added to the cohort by hand (POST /api/cohorts/current/attendees), inside the org or not, is pinned to every choice with no title moved, and automatic gives them back the track they were added on. track in the response is the one the person has now, overridden whether they are pinned, and retracked how many people's tracks changed, the person included.",
        body: {
          kind: "json",
          fields: [
            {
              name: "email",
              type: "string",
              required: true,
              note: "anyone under the Organization Leader, or anyone added to the cohort by hand",
            },
            {
              name: "track",
              type: `"sales" | "engineer" | "undecided" | "deferred" | "ignored" | "exempt" | "automatic"`,
              required: true,
            },
          ],
        },
        returns: `{ email, track: "sales" | "engineer" | "deferred" | "ignored" | "exempt" | null, overridden: boolean, title: { title: string, list: "sales" | "engineer" | "ignored", from: "sales" | "engineer" | "ignored" | null } | null, retracked: number }`,
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 404, error: "not_found", when: "no one under the Organization Leader has that email" },
        ],
      },
      {
        method: "POST",
        path: "/api/cohorts/current/attendees",
        summary:
          "Adds someone from the employee list to the current cohort by hand, to Bootcamp or Intermediate on the Sales or Engineer track.",
        access: "trainingAdmin",
        token: true,
        notes:
          "For a one-off attendee the cohort's rules leave out: someone outside the org, past the start-date cutoffs, or on a track that skips them. They then count as a candidate everywhere the cohort is drawn (Cohorts, the registration form and its reminders, Dietary needs, name cards, the Slack channel sync, eVals, Reporting, the Google Meetings) as anyone else on that track is, until they attend an INT class: someone added to Bootcamp moves on to Intermediate after attending its class, as anyone else does. Their track is pinned as PUT /api/cohorts/current/track pins it, which can set it to another later; the HiBob sync keeps it. Adding someone already added replaces their stage and track. members on GET /api/cohorts/current mark them added. With notify, they are sent their registration form in Slack at once, as POST /api/cohorts/current/registration-link does, and notified says what became of it.",
        body: {
          kind: "json",
          fields: [
            { name: "email", type: "string", required: true, note: "their email in the employee list" },
            { name: "stage", type: '"bootcamp" | "intermediate"', required: true },
            { name: "track", type: '"sales" | "engineer"', required: true },
            { name: "notify", type: "boolean", note: "send them their registration form in Slack now; default false" },
          ],
        },
        returns:
          '201 { ok: true, email, fullName, stage: "bootcamp" | "intermediate", track: "sales" | "engineer", notified: { sent: true } | { sent: false, reason, detail? } | null }',
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 404, error: "not_an_employee", when: "no one active in the employee list has that email" },
          { status: 409, error: "already_attended", when: "they have attended a class of that stage; date says the latest" },
          { status: 409, error: "no_bootcamp", when: "stage is intermediate and they have not attended a Bootcamp class" },
          { status: 409, error: "already_in_cohort", when: "the cohort's rules already put them in it on the Sales or Engineer track" },
        ],
      },
      {
        method: "POST",
        path: "/api/cohorts/current/registration-link",
        summary: "Sends someone in the current cohort their registration form in Slack now, rather than in the next morning's reminders.",
        access: "trainingAdmin",
        token: true,
        notes:
          "The same direct message the daily reminder sends, worded as an invitation, and logged on Scheduler → Active bootcamp → Slack as a run of its own. The daily reminder then follows each day they have not answered. Sent only where the reminders would be: to someone in the cohort whose stage's form asks something and who has not answered it, while the Slack sync is live and the cohort test group is off. In dry run, as QA is, it is logged rather than sent, and reason says not_live.",
        body: { kind: "json", fields: [{ name: "email", type: "string", required: true }] },
        returns:
          '{ sent: true } | { sent: false, reason: "not_in_cohort" | "no_questions" | "answered" | "test_group" | "not_live" | "not_configured" | "missing_scopes" | "not_in_slack" | "busy" | "slack_error", detail?: string }',
        errors: [{ status: 400, error: "invalid", when: "the body is not that shape" }],
      },
      {
        method: "DELETE",
        path: "/api/cohorts/current/attendees",
        summary: "Takes someone added by hand off the current cohort.",
        access: "trainingAdmin",
        token: true,
        notes:
          "Their track, and any track set by hand, goes back to what the rules give them; someone the rules include stays in the cohort.",
        query: [{ name: "email", type: "string", required: true, note: "the email they were added under" }],
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "no one was added under that email" }],
      },
      {
        method: "POST",
        path: "/api/cohorts/current/track",
        summary: "Decides an undecided candidate's track by putting their title on the Sales, Engineer or Ignored list.",
        access: "trainingAdmin",
        token: true,
        notes:
          "The Cohort tab uses PUT instead, which also moves a title that is already on another list. Everyone in the org who holds the same title, compared as the lists compare titles, has their track reset at once rather than at the next sync; on the ignored list, they leave the Cohort tab. A title already on a list stays where it is, and that list decides.",
        body: {
          kind: "json",
          fields: [
            { name: "email", type: "string", required: true, note: "the candidate's" },
            { name: "list", type: `"sales" | "engineer" | "ignored"`, required: true },
          ],
        },
        returns: `{ title: string, list: "sales" | "engineer" | "ignored", added: boolean, retracked: number }`,
        errors: [
          { status: 400, error: "invalid", when: "the body is not one of those shapes" },
          { status: 400, error: "no_title", when: "HiBob gives the person no title to put on a list" },
          { status: 404, error: "not_found", when: "no one under the Organization Leader has that email" },
          { status: 409, error: "not_undecided", when: "the person already has a track" },
        ],
      },
      {
        method: "GET",
        path: "/api/cohorts/channel-contacts",
        summary: "Lists one kind of Additional Channel Contact, a page at a time.",
        access: "trainingAdmin",
        token: true,
        notes:
          "Bootcamp Contacts (kind sales) are added to the active bootcamp's sales- Slack channels and Engineer Contacts (kind se) to its se- ones, beside the cohort. fullName is their name in the employee list now, and empty only if it has none. total counts every contact of that kind, whatever the search.",
        query: [
          { name: "kind", type: `"sales" | "se"`, required: true, note: "which list" },
          ...listQuery(CHANNEL_CONTACT_LIST.sorts, "the name, the email or who added them"),
        ],
        returns: `{ contacts: { id, kind: "sales" | "se", email, fullName, createdAt, addedBy: string | null }[], ${PAGE_FIELDS}, total: number }`,
        errors: [{ status: 400, error: "invalid", when: "kind is missing or not sales or se" }],
      },
      {
        method: "POST",
        path: "/api/cohorts/channel-contacts",
        summary: "Adds one Additional Channel Contact.",
        access: "trainingAdmin",
        token: true,
        notes:
          "The email is lowercased and must belong to someone at Harness, in the employee list from the last HiBob sync: anyone the app reaches in Slack is in HiBob. fullName is their name there. The next Slack sync invites them.",
        body: {
          kind: "json",
          fields: [
            { name: "kind", type: `"sales" | "se"`, required: true, note: "sales for a Bootcamp Contact, se for an Engineer Contact" },
            { name: "email", type: "string", required: true, note: "up to 320 characters" },
          ],
        },
        returns: `{ id, kind: "sales" | "se", email, fullName }`,
        errors: [
          { status: 400, error: "invalid", when: "the body does not parse, or email is not an email address" },
          { status: 400, error: "not_employee", when: "nobody at Harness in the employee list has that email" },
          { status: 409, error: "duplicate", when: "that email is already a contact of that kind" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/cohorts/channel-contacts/{id}",
        summary: "Removes one Additional Channel Contact.",
        access: "trainingAdmin",
        token: true,
        notes: "If the Slack sync invited them as a contact, its next run removes them from those channels unless they still belong there.",
        params: [{ name: "id", type: "string", required: true, note: "UUID" }],
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "id is not a UUID, or no such contact" }],
      },
      {
        method: "GET",
        path: "/api/evals/google-meetings",
        summary:
          "Lists the meetings picked from the Revenue Enablement calendar, a page at a time, with the connected accounts and the sync's state.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "A picked meeting is a name on the calendar, matched to its events whatever their case or spacing, and whom in the active bootcamp's Cohort tab it is for: a stage (bootcamp or intermediate) and a track (sales, engineer or both), and optionally a range of UTC offsets, timezoneFrom to timezoneTo in whole hours (both null for every time zone), and minDaysAfterStart, how many days after a person's start date the meeting suits them: the sync invites each person to the first occurrence in their window on or after their start date plus that many days, or to the last one in it when none is. A person's window is before the active bootcamp starts. An intermediate meeting is also for bootcamp candidates registered for the next Bootcamp class (by saving its registration form), and for intermediate candidates whose latest BTC is the active bootcamp's; their window runs from the day after the bootcamp's last day (its start plus the longer of its BTC and INT days) until the next scheduled bootcamp with an intermediate class starts, with no end when none is scheduled. allOccurrences false invites each person to one occurrence, and to the next one only after they miss it; true invites them to that first occurrence and every one after it in their window, until they attend. syncedAt is when a live sync last read its events, or null before one has; nextStartsAt and upcoming are as of the last sync, live or dry, and invited and attended as of the last live one: when the next occurrence starts, how many are still to start, how many of the cohort are on one still to start, and how many attended one, by Zoom or by an administrator's mark. connection and zoom.connection are null until each is connected, and never include a token. facilitators are the people added to every occurrence a cohort member is on (GET /api/evals/google-meetings/facilitators). live says whether a sync changes the calendar (PUT /api/settings/google-meetings-mode). testGroup is the Cohorts page's test group (GET /api/cohorts/test-group). cutoff is the active bootcamp's start date, before which each person is invited, or null with none active. legacyMeetings counts the old create-a-meeting invites the next live sync cancels. meetingCount is every picked meeting, whatever the search.",
        query: listQuery(MEETING_SELECTION_LIST.sorts, "the name"),
        returns: `{ meetings: { id, name, stage: "bootcamp" | "intermediate", track: "sales" | "engineer" | "both", timezoneFrom: number | null, timezoneTo: number | null, minDaysAfterStart: number, allOccurrences: boolean, syncedAt: string | null, nextStartsAt: string | null, upcoming: number, invited: number, attended: number, addedBy: string | null, createdAt }[], ${PAGE_FIELDS}, connection: { email, connectedAt, connectedBy: string | null } | null, zoom: { configured: boolean, connection: { email, connectedAt, connectedBy: string | null } | null }, facilitators: { email, fullName }[], live: boolean, running: boolean, testGroup: { on: boolean, suffix: string, members: number }, cutoff: "YYYY-MM-DD" | null, lastLiveSync: { finishedAt, status: "running" | "succeeded" | "skipped" | "failed", error: string | null } | null, legacyMeetings: number, meetingCount: number }`,
      },
      {
        method: "POST",
        path: "/api/evals/google-meetings",
        summary: "Picks a meeting from the Revenue Enablement calendar, for a stage and a track. Nothing is sent until a sync.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "name need not be on the calendar now; GET /api/evals/google-meetings/calendar lists the names that are. A name already picked, in any case or spacing, is refused. With a time zone range, only people whose time zone on record has a UTC offset inside it today (half hours round toward the east) are invited; anyone with no time zone on record is left out.",
        body: {
          kind: "json",
          fields: [
            {
              name: "name",
              type: "string",
              required: true,
              note: `1 to ${MEETING_SELECTION_LIMITS.name} characters; trimmed, with runs of spaces made one`,
            },
            { name: "stage", type: `"bootcamp" | "intermediate"`, required: true },
            { name: "track", type: `"sales" | "engineer" | "both"`, required: true },
            {
              name: "timezoneFrom",
              type: "integer | null",
              note: "-12 to 14: the first UTC offset, in whole hours, the meeting covers; give it with timezoneTo, or both null (the default) for every time zone",
            },
            {
              name: "timezoneTo",
              type: "integer | null",
              note: "-12 to 14; before timezoneFrom it runs the long way round, so 9 to -6 covers +9 east through the date line to -6",
            },
            {
              name: "minDaysAfterStart",
              type: "integer",
              note: "0 to 365, 0 by default: the days after a person's start date before an occurrence suits them; when none left in their window does, they are invited to the last one",
            },
            {
              name: "allOccurrences",
              type: "boolean",
              note: "false by default: one occurrence at a time; true for every occurrence in their window from the first that suits them",
            },
          ],
        },
        returns: "{ id, name }",
        errors: [
          { status: 400, error: "invalid", when: "the body does not parse, or a field is out of range" },
          { status: 409, error: "duplicate", when: "that name is picked already" },
        ],
      },
      {
        method: "PATCH",
        path: "/api/evals/google-meetings/{id}",
        summary: "Changes a picked meeting's name, stage or track.",
        access: "assessmentsAdmin",
        token: true,
        params: [{ name: "id", type: "string", required: true, note: "UUID" }],
        notes:
          "Any field left out is kept. A new name first takes everyone the sync invited to the old name's upcoming occurrences off them, without emailing them, and forgets its occurrences; the next sync reads the new name's. A new stage, track or time zone range changes nothing until the next sync, which takes off anyone the meeting is no longer for. Allows 60 seconds.",
        body: {
          kind: "json",
          fields: [
            {
              name: "name",
              type: "string",
              note: `1 to ${MEETING_SELECTION_LIMITS.name} characters; trimmed, with runs of spaces made one`,
            },
            { name: "stage", type: `"bootcamp" | "intermediate"` },
            { name: "track", type: `"sales" | "engineer" | "both"` },
            {
              name: "timezoneFrom",
              type: "integer | null",
              note: "-12 to 14; send it with timezoneTo, and null for both to cover every time zone again",
            },
            {
              name: "timezoneTo",
              type: "integer | null",
              note: "-12 to 14; before timezoneFrom it runs the long way round, so 9 to -6 covers +9 east through the date line to -6",
            },
            {
              name: "minDaysAfterStart",
              type: "integer",
              note: "0 to 365: the days after a person's start date before an occurrence suits them",
            },
            { name: "allOccurrences", type: "boolean", note: "true for every occurrence in their window, false for one at a time" },
          ],
        },
        returns: "{ id, name }",
        errors: [
          { status: 400, error: "invalid", when: "the body does not parse, or a field is out of range" },
          { status: 404, error: "not_found", when: "id is not a UUID, or no such meeting" },
          { status: 409, error: "duplicate", when: "the new name is picked already" },
          { status: 409, error: "running", when: "the name changes while a sync is under way" },
          {
            status: 409,
            error: "not_connected",
            when: "the name changes, there are invites to take back, and no working Google account is connected; detail says why",
          },
          { status: 502, error: "remote_failed", when: "Google refused to take an invite back; detail has its answer" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/evals/google-meetings/{id}",
        summary: "Deletes a picked meeting, first taking everyone the sync invited off its upcoming occurrences.",
        access: "assessmentsAdmin",
        token: true,
        params: [{ name: "id", type: "string", required: true, note: "UUID" }],
        notes:
          "Only guests the sync added are taken off, and no one is emailed; the calendar's events themselves stay, as do guests put there by hand. events counts the occurrences changed. Its attendance and marks go with it. Allows 60 seconds.",
        returns: "{ ok: true, events: number }",
        errors: [
          { status: 404, error: "not_found", when: "id is not a UUID, or no such meeting" },
          { status: 409, error: "running", when: "a sync is under way" },
          {
            status: 409,
            error: "not_connected",
            when: "there are invites to take back and no working Google account is connected; detail says why",
          },
          { status: 502, error: "remote_failed", when: "Google refused to take an invite back; detail has its answer" },
        ],
      },
      {
        method: "PUT",
        path: "/api/evals/google-meetings/{id}/attendance",
        summary: "Marks one person attended or missed for a picked meeting, over what Zoom said, or clears the mark.",
        access: "trainingAdmin",
        token: true,
        params: [{ name: "id", type: "string", required: true, note: "UUID" }],
        notes:
          "attended true counts them as done with the meeting: the next sync takes them off any upcoming occurrence of it. false counts every occurrence of it they were on that has begun as missed, so the next sync invites them to the next one in their window. null goes back to what Zoom says. The Cohort tab shows the result beside their name.",
        body: {
          kind: "json",
          fields: [
            { name: "email", type: "string", required: true, note: "lowercased" },
            { name: "attended", type: "boolean | null", required: true },
          ],
        },
        returns: "{ ok: true, email, attended: boolean | null }",
        errors: [
          { status: 400, error: "invalid", when: "the body does not parse" },
          { status: 404, error: "not_found", when: "id is not a UUID, or no such meeting" },
        ],
      },
      {
        method: "GET",
        path: "/api/evals/google-meetings/timezones",
        summary: "The people a stage and track cover, by UTC offset, for choosing a meeting's time zone range.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "Counts the Cohort tab's Sales and Engineer candidates in that stage and on that track, by the whole-hour UTC offset their time zone on record has at `at` (default now); half hours round toward the east. people has their names under the same offsets, sorted by name. unknown is those with no time zone on record, who a time zone range leaves out.",
        query: [
          { name: "stage", type: `"bootcamp" | "intermediate"`, required: true },
          { name: "track", type: `"sales" | "engineer" | "both"`, required: true },
          {
            name: "at",
            type: "ISO 8601 timestamp",
            note: "when to read each time zone's UTC offset, which daylight saving moves; the picked meeting's start. Default: now",
          },
        ],
        returns: "{ byHour: { [offset: string]: number }, people: { [offset: string]: string[] }, unknown: number, total: number }",
        errors: [{ status: 400, error: "invalid", when: "stage or track is missing or not one of the values" }],
      },
      {
        method: "GET",
        path: "/api/evals/google-meetings/calendar",
        summary: "The names of the meetings on the Revenue Enablement calendar in the next 60 days, each once, to pick from.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "Read as the connected Google account. Names that differ only in case or spacing are one. next is when the first of them starts; occurrences counts them in the 60 days. Sorted by name.",
        returns: "{ names: { name, next, occurrences: number }[] }",
        errors: [
          { status: 409, error: "not_connected", when: "no Google account is connected" },
          { status: 409, error: "not_configured", when: "AUTH_GOOGLE_ID or AUTH_GOOGLE_SECRET is unset" },
          { status: 409, error: "revoked", when: "Google no longer accepts the account's token; connect it again" },
          {
            status: 502,
            error: "google_error",
            when: "Google refused, such as an account that cannot see the calendar; detail has its answer",
          },
        ],
      },
      {
        method: "GET",
        path: "/api/evals/google-meetings/facilitators",
        summary: "Lists the meeting facilitators, whom the Google Meetings sync adds to each occurrence a cohort member is on.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "They are picked here, not by role: holding the Assessments Administrator role neither adds anyone nor is needed. Each email is lowercased and listed once, in email order, up to 100.",
        returns: "{ facilitators: { email, fullName }[] }",
      },
      {
        method: "PUT",
        path: "/api/evals/google-meetings/facilitators",
        summary: "Replaces the meeting facilitators, whom the Google Meetings sync adds to each occurrence a cohort member is on.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "The whole list, up to 100 people; an email given twice keeps its last entry. Nothing reaches the calendar until the next live sync, which adds whoever joined the list and takes off whoever left it.",
        body: { kind: "json", fields: [{ name: "facilitators", type: "{ email: string, fullName: string }[]", required: true }] },
        returns: "{ facilitators: { email, fullName }[] }",
        errors: [{ status: 400, error: "invalid", when: "the body does not parse, or holds more than 100 people" }],
      },
      {
        method: "GET",
        path: "/api/evals/google-meetings/sync",
        summary: "Lists the Google Meetings sync's log a page at a time, newest first.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "A run is skipped when it had nothing to do, with error saying why. dryRun marks a run that changed nothing, testGroup one that invited the test group in place of the cohort. unfinished marks a run that stopped at its deadline before every meeting was done; the next picks up the rest. running says whether a run is under way now, live whether a run started now would change the calendar.",
        query: listQuery(MEETING_SYNC_LIST.sorts, "who started it, the status or the error"),
        returns: `{ runs: { id, trigger: "schedule" | "manual", triggeredBy: string | null, status: "running" | "succeeded" | "skipped" | "failed", dryRun: boolean, testGroup: boolean, startedAt, finishedAt: string | null, invited, removed, attended, missed, noneLeft, failures: number, unfinished: boolean, error: string | null, notes: string[] }[], ${PAGE_FIELDS}, running: boolean, live: boolean }`,
      },
      {
        method: "POST",
        path: "/api/evals/google-meetings/sync",
        summary: "Syncs every picked meeting with the Revenue Enablement calendar: reads who attended, and invites the cohort.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "Runs as the connected Google account, in one logged run. It reads the calendar's next 60 days and stores each event of each picked meeting's name as an occurrence, with its guests' replies and the Zoom meeting in its link. For each occurrence over for 15 minutes whose attendance is not known, it asks the connected Zoom user's past-meeting report who joined, matching by email and then by full name, and marks those it lists attended; whoever it does not list is asked about again by each later run, and marked missed only once the occurrence has been over for 6 hours; one with no Zoom link, or no Zoom user connected, waits for an administrator's mark (PUT /api/evals/google-meetings/{id}/attendance). Then each person on the Cohort tab a meeting is for is invited to its next occurrence in their window (as GET /api/evals/google-meetings describes: before the active bootcamp, or after it for an intermediate meeting's bootcamp candidates registered for the next Bootcamp class and the bootcamp's own graduates); anyone who missed theirs is invited to the next one after it, and anyone with none left is logged as none_left and not invited. Someone who declines the occurrence they hold is invited to the next one after it in the same way, without waiting for it to pass, and stays on the event as a declined guest, so it is not offered to them again; if they then accept it, the later invite is taken off as one too many. A meeting with allOccurrences logs no one as none_left, and invites them to every occurrence in their window from the first that suits them, so a decline changes nothing there. Anyone holding more invites than the meeting's setting allows is taken off the extra ones. Someone who attended is taken off any later occurrence, as is anyone the meeting is no longer for. Every person on GET /api/evals/google-meetings/facilitators is added to each occurrence a cohort member is on, and taken off once they leave that list or no cohort member is left on it. The sync takes off only guests it added; an invite already right is left alone. Every change is sent to Google with sendUpdates=none, so no guest is emailed about an invite, a removal or a cancellation. With the test group on, its members stand in for the cohort and no facilitators are added. The first live run also cancels, once, the upcoming invites and Zoom meetings the old create-a-meeting flow made. With preview, or while the sync is not live, it is a dry run that logs what it would do. The run's changes are on GET /api/evals/google-meetings/sync/{id}. Allows 300 seconds.",
        body: {
          kind: "json",
          fields: [{ name: "preview", type: "boolean", note: "a dry run whether or not the sync is live; an empty body is a sync" }],
        },
        returns:
          '{ ok: true, runId, status: "succeeded" | "skipped", dryRun: boolean, testGroup: boolean, unfinished: boolean, notes: string[], invited, removed, attended, missed, noneLeft, failures: number }',
        errors: [
          { status: 400, error: "invalid", when: "the body does not parse" },
          { status: 409, error: "already_running", when: "another sync is under way" },
          { status: 409, error: "not_connected", when: "no Google account is connected; runId names the failed run" },
          { status: 409, error: "not_configured", when: "AUTH_GOOGLE_ID or AUTH_GOOGLE_SECRET is unset" },
          { status: 409, error: "revoked", when: "Google no longer accepts the account's token; connect it again" },
          { status: 502, error: "google_error", when: "Google refused before any meeting was synced; detail has its answer" },
        ],
      },
      {
        method: "GET",
        path: "/api/evals/google-meetings/sync/{id}",
        summary: "One Google Meetings sync run, how many of its changes are of each kind, and a page of them.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "One change per person invited to or taken off an occurrence (invited, removed), per attendance read (attended, missed), per person with no occurrence left in their window of a meeting taken one at a time (none_left), per old invite cancelled (cancelled), and per call Google or Zoom refused (failed, with their answer in detail). occurrenceStartsAt is the occurrence it was about, or null. In a dry run each says what would have happened. fullName is the employee list's name for the email now, or null. counts is by kind, whatever the search.",
        params: [{ name: "id", type: "string", required: true, note: "UUID" }],
        query: [
          {
            name: "kind",
            type: '"invites" | "attendance" | "problems"',
            note: "only invites sent, taken back or cancelled; only attendance read; or only refusals and people with none left. Every change if left out",
          },
          ...listQuery(MEETING_SYNC_CHANGE_LIST.sorts, "the meeting, the action, the email, the name or the detail"),
        ],
        returns: `{ run: <as in GET /api/evals/google-meetings/sync>, counts: { all, invites, attendance, problems: number }, changes: { id, meetingName, occurrenceStartsAt: string | null, action: "invited" | "removed" | "attended" | "missed" | "none_left" | "cancelled" | "failed", email, fullName: string | null, detail: string | null, at }[], ${PAGE_FIELDS} }`,
        errors: [{ status: 404, error: "not_found", when: "id is not a UUID, or no such run" }],
      },
      {
        method: "GET",
        path: "/api/evals/google-meetings/connect",
        summary:
          "Sends the browser to Google to connect the account Google Meetings reads the Revenue Enablement calendar and invites the cohort as.",
        access: "platform",
        token: false,
        notes:
          "A browser link, not an API call: it redirects to Google's consent screen, asking for calendar access and a refresh token, with GOOGLE_USER as the sign-in hint when it is set. Google then sends the browser to the shared OAuth callback, GET /api/auth/callback/google, the URI already registered for sign-in. It checks the state cookie, trades the code for a refresh token, seals it, and stores it with the account's email. Reconnecting the same account replaces its token; a different one is refused while the old create-a-meeting flow still has an invite on the first account's calendar, which only that account could cancel. The account needs permission to make changes to events on the Revenue Enablement calendar. It then redirects to Admin Settings → External Connectors with ?google= connected, denied, expired, failed, scope or different_account (with ?current= naming the account already connected), and writes an audit record either way.",
        returns: "a redirect to accounts.google.com",
        errors: [{ status: 503, error: "not_configured", when: "AUTH_GOOGLE_ID or AUTH_GOOGLE_SECRET is unset" }],
      },
      {
        method: "GET",
        path: "/api/evals/google-meetings/zoom/connect",
        summary: "Sends the browser to Zoom to connect the user whose past-meeting reports Google Meetings reads attendance from.",
        access: "platform",
        token: false,
        notes:
          "A browser link, not an API call: it redirects to Zoom's consent screen for the user-managed Zoom app (ZOOM_CLIENT_ID), which can reach only the signing-in user's own meetings, so it reads attendance only for the calendar's meetings that user hosts. Zoom then sends the browser to the shared OAuth callback, GET /api/auth/callback/google. It checks the state cookie, trades the code for tokens, reads the user's email, seals the tokens, and stores them; Zoom rotates the refresh token on every use, so each sync saves the new one. Reconnecting replaces the user. It then redirects to Admin Settings → External Connectors with ?zoom= connected, denied, expired, failed or scope (scope also when Zoom answers that the token lacks a scope, such as user:read:user), and writes an audit record either way.",
        returns: "a redirect to zoom.us",
        errors: [{ status: 503, error: "not_configured", when: "ZOOM_CLIENT_ID or ZOOM_CLIENT_SECRET is unset" }],
      },
      {
        method: "GET",
        path: "/api/cohorts/slack/sync",
        summary: "Lists the cohort Slack sync's log a page at a time, newest first, with the active bootcamp's channels.",
        access: "trainingAdmin",
        token: true,
        notes:
          "An event's syncs are left out: GET /api/events/{id}/slack/runs lists them. A run that has said running for over 10 minutes is shown as failed. scope says what a run set out to do: channels, the intake form reminders, or all of it. notes says why a part of it did nothing, such as no active bootcamp or reminders turned off. running says whether a sync is under way, whichever page is asked for; live whether syncs change Slack or are dry runs; configured whether there is a bot token to sync with, from the Slack app's install or the deployment's SLACK_BOT_TOKEN, which is never returned. active is null when no bootcamp is active; a channel's slackChannelId is null until a live sync has found or created it. reminders says whether the intake form's daily reminder is on, whether today's have gone out, and for each form how many in the current cohort are in its stage (asked), how many of them have answered, and how many questions it has; a form with none sends no reminders.",
        query: listQuery(SLACK_SYNC_LIST.sorts, "who started it, the trigger, the status or the error", "desc"),
        returns: `{ runs: { id, eventId: null, trigger: "schedule" | "manual", scope: "all" | "channels" | "reminders", triggeredBy: string | null, status: "running" | "succeeded" | "skipped" | "failed", dryRun: boolean, startedAt, finishedAt, invited, removed, messaged, notInSlack, failures: number, unfinished: boolean, error: string | null, notes: string[] }[], ${PAGE_FIELDS}, running: boolean, live: boolean, configured: boolean, active: { bootcampId, startDate: "YYYY-MM-DD", channels: { kind: "sales_bootcamp" | "se_bootcamp" | "sales_intermediate" | "se_intermediate", name, slackChannelId: string | null, created: boolean }[] } | null, reminders: { on: boolean, sentToday: boolean, counts: Record<"bootcamp" | "intermediate", { asked: number, answered: number, questions: number }> }, teamNotifications: { on: boolean, sentToday: boolean }, valAssistant: boolean }`,
      },
      {
        method: "POST",
        path: "/api/cohorts/slack/sync",
        summary: "Syncs the active bootcamp's Slack channels with the Cohort tab now, and sends the intake form reminders that are due.",
        access: "trainingAdmin",
        token: true,
        body: {
          kind: "json",
          fields: [
            {
              name: "preview",
              type: "boolean",
              note: "true for a dry run whether or not the sync is live, to see what it would change and send, and to whom; the body may be left out",
            },
          ],
        },
        notes:
          "Its channels also run after each scheduled HiBob sync, and its reminders once a day on their own. Channels: with no bootcamp active, none are synced. Otherwise it finds or creates the public channels sales-bootcamp-{mon}-{yyyy} and se-bootcamp-{mon}-{yyyy}, and the -intermediate- pair when the bootcamp holds an intermediate class, from its start date; joins each; invites the Cohort tab's Sales and Engineers at that stage, and the Bootcamp Contacts, to the sales- channel, and its Engineers and the Engineer Contacts to the se- one; and removes anyone it invited earlier who no longer belongs. Undecided people are left out, and no one it did not invite is ever removed. Once a class's scores are released (POST /api/reporting/bootcamp/release) its two channels are left as they are, neither invited to nor removed from, so its graduates stay; with both classes released none are synced. Anyone scored in the bootcamp's released BTC class is left out of its -intermediate- channels: their Intermediate class is the next bootcamp's. Reminders: while the daily reminder is on (PUT /api/cohorts/slack/settings) and today's have not gone out, a direct message, with a link to /intake, to everyone in the current cohort who has not answered their stage's intake form; a form with no questions sends nothing, and an app missing chat:write or im:write sends nothing and says so in notes. Team Notifications: while on (PUT /api/cohorts/slack/settings) and none has gone out in the last 20 hours (a manual sync always sends one), one message to #enablement-team (public or private), if the Slack app is in it, naming the current cohort's people on no track and those just sent their 5th, 10th, ... direct message who still have not answered their intake form; with no one to name, or while the test group is on, nothing is posted. A run with nothing to do in any part is skipped. In dry run (see PUT /api/settings/slack-mode), or with preview, it changes and sends nothing, and the counts and GET /api/cohorts/slack/sync/{id} say what it would do and send, and to whom. A dry run works with Slack not connected too: unable to see who is already anywhere, it lists every channel not yet created as one to create, everyone each should hold as one to add, and a message to everyone due a reminder, and says so in notes. Slack's rate limits can stop a run part-way, when unfinished is true and the next run carries on. Allows 300 seconds; every attempt is logged.",
        returns: `{ ok: true, runId, status: "succeeded" | "skipped", dryRun: boolean, invited, removed, messaged, notInSlack, failures: number, unfinished: boolean, notes: string[] }`,
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 409, error: "already_running", when: "another sync is running" },
          {
            status: 409,
            error: "not_configured",
            when: "a live run, with the Slack app not installed and no SLACK_BOT_TOKEN on the deployment",
          },
          {
            status: 502,
            error: "slack_error",
            when: "Slack refused the token or a call every member would need, such as a missing scope; detail says which",
          },
        ],
      },
      {
        method: "GET",
        path: "/api/cohorts/meetings",
        summary:
          "Reads the active bootcamp's Meetings tab: whether Google Meetings is on, whether Google emails guests, and each class's meeting title, description and hours.",
        access: "trainingAdmin",
        token: true,
        notes:
          "sendUpdates is whether Google emails guests about the invites and changes; false is silent. sessions is the Instructor Sessions switch: whether each Main and Breakout session also gets a meeting. classes lists the classes the bootcamp holds, Bootcamp (btc) and Intermediate (int); a class's title is blank while its meetings use the class's name, and its description is blank for none. firstDay and lastDay are the dates of the class's first and last day; firstDayStart is when the first day's meeting starts and lastDayEnd when the last day's ends, as HH:MM (24-hour) in timeZone, 07:00 and 17:00 until changed. timeZone is the IANA zone of the bootcamp's facility (PATCH /api/scheduler/facilities/{id}), America/New_York with no facility. live is whether the Google Meetings sync is live (the same switch as eVals Settings → Google Meetings); in dry run, Sync now only logs what it would do. running is whether one of the bootcamp's syncs is under way.",
        returns:
          '{ bootcampId, enabled: boolean, sendUpdates: boolean, sessions: boolean, timeZone: string, classes: { class: "btc" | "int", name, title, description, firstDay, lastDay, firstDayStart, lastDayEnd }[], live: boolean, running: boolean }',
        errors: [{ status: 409, error: "no_active_bootcamp", when: "no bootcamp is active" }],
      },
      {
        method: "PATCH",
        path: "/api/cohorts/meetings",
        summary:
          "Turns the active bootcamp's Google Meetings on or off, chooses silent or emailed updates, or sets classes' meeting titles, descriptions and hours.",
        access: "trainingAdmin",
        token: true,
        body: {
          kind: "json",
          fields: [
            { name: "enabled", type: "boolean", note: "off until turned on; Sync now does nothing while it is off" },
            { name: "sendUpdates", type: "boolean", note: "true for Google to email guests about invites and changes; false for silent" },
            {
              name: "sessions",
              type: "boolean",
              note: "Instructor Sessions: true to also make a meeting for each Main and Breakout session, inviting its leader and instructors; false to leave sessions alone (meetings already made stay)",
            },
            {
              name: "classes",
              type: '{ class: "btc" | "int", title?: string, description?: string, firstDayStart?: string, lastDayEnd?: string }[]',
              note: "the classes to change; a blank title is the class's name, up to 200; a description up to 8000, blank for none; firstDayStart and lastDayEnd as HH:MM, 24-hour, in the facility's time zone",
            },
          ],
        },
        returns: "As GET /api/cohorts/meetings.",
        errors: [
          { status: 400, error: "invalid", when: "no field is given, or one is not that shape" },
          { status: 400, error: "unknown_class", when: "a class in classes is not one the active bootcamp holds" },
          {
            status: 400,
            error: "invalid_times",
            when: "a day of a class would start at or after it ends: the first day starts at or after 17:00, or the last day ends at or before 07:00",
          },
          { status: 409, error: "no_active_bootcamp", when: "no bootcamp is active" },
        ],
      },
      {
        method: "POST",
        path: "/api/cohorts/meetings/sync",
        summary:
          "Sync now: makes a Google meeting on the Revenue Enablement calendar for each day of each class still to come, and invites the cohort at that stage.",
        access: "trainingAdmin",
        token: true,
        notes:
          "Each day is one timed meeting with a Google Meet link, titled and described as its class's fields say, in the time zone of the bootcamp's facility (Eastern with none). A class's first day starts at its firstDayStart and every other day at 07:00; its last day ends at its lastDayEnd and every other day at 17:00; a one-day class runs from firstDayStart to lastDayEnd. Bootcamp meetings invite everyone in the current cohort at the Bootcamp stage, Intermediate meetings those at the Intermediate stage; with the cohort test group on, the group stands in for the cohort. A later run adds anyone since put in the cohort, takes off anyone since gone (only those it invited), follows a changed title, description or hours, and takes off the calendar a meeting whose day or class has gone. With sessions on, each Main and Breakout session still to come that has anyone on its staff also gets a meeting, titled with its class and name, at its own day and hours (in the facility's time zone), inviting everyone leading or helping with it; with the test group on, the group is invited in their place. A later run follows a session's changed name, description, hours or staff, and takes off the calendar a meeting whose session was deleted or lost all its staff. Google emails guests only while sendUpdates is on. The run is logged, and GET /api/cohorts/meetings/runs/{runId} says what it did, and to whom. While the Google Meetings sync is in dry run, or with preview, it changes nothing and logs what it would do; with preview it runs whether or not the bootcamp's switch is on. The timed Google Meetings sync runs this for the active bootcamp while Meetings is on. Allows 300 seconds.",
        body: { kind: "json", fields: [{ name: "preview", type: "boolean", note: "true for a dry run whether or not the sync is live" }] },
        returns:
          '{ ok: true, runId: string | null, status: "succeeded" | "skipped", dryRun: boolean, unfinished: boolean, notes: string[], created, invited, removed, failures: number }',
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 409, error: "no_active_bootcamp", when: "no bootcamp is active" },
          { status: 409, error: "off", when: "the bootcamp's Meetings switch is off, and it is not a preview" },
          { status: 409, error: "already_running", when: "one of the bootcamp's syncs is under way" },
          { status: 409, error: "not_configured", when: "Google is not configured on this deployment" },
          { status: 409, error: "not_connected", when: "no Google account is connected, and the sync is live" },
          { status: 409, error: "revoked", when: "Google no longer accepts the connected account's token" },
          { status: 502, error: "google_error", when: "Google refused the sync; detail has its answer" },
        ],
      },
      {
        method: "GET",
        path: "/api/cohorts/meetings/runs",
        summary: "Lists the active bootcamp's Meetings syncs and previews, newest first, a page at a time.",
        access: "trainingAdmin",
        token: true,
        notes: "A run that has said running for over 10 minutes is shown as failed.",
        query: listQuery(BOOTCAMP_MEETING_RUN_LIST.sorts, "who started it, the trigger, the status or the error", "desc"),
        returns: `{ runs: { id, bootcampId, trigger: "schedule" | "manual", triggeredBy: string | null, status: "running" | "succeeded" | "failed", dryRun: boolean, startedAt, finishedAt, created, invited, removed, failures: number, error: string | null, notes: string[] }[], ${PAGE_FIELDS} }`,
        errors: [{ status: 409, error: "no_active_bootcamp", when: "no bootcamp is active" }],
      },
      {
        method: "GET",
        path: "/api/cohorts/meetings/runs/{runId}",
        summary: "One of the Meetings syncs and a page of what it did, and to whom.",
        access: "trainingAdmin",
        token: true,
        params: [{ name: "runId", type: "string", required: true, note: "the run's id" }],
        query: listQuery(BOOTCAMP_MEETING_CHANGE_LIST.sorts, "the class, the action, the email or the detail"),
        returns: `{ run: { id, bootcampId, trigger: "schedule" | "manual", triggeredBy: string | null, status: "running" | "succeeded" | "failed", dryRun: boolean, startedAt, finishedAt, created, invited, removed, failures: number, error: string | null, notes: string[] }, changes: { id, className, day: string | null, action: "created" | "updated" | "cancelled" | "invited" | "removed" | "failed", email, detail: string | null, at }[], ${PAGE_FIELDS} }`,
        errors: [{ status: 404, error: "not_found", when: "no such run" }],
      },
      {
        method: "GET",
        path: "/api/cohorts/slack/sync/{id}",
        summary: "One Slack sync run, how many of its changes are of each kind, and a page of what it did and sent, and to whom.",
        access: "trainingAdmin",
        token: true,
        notes:
          "One change per channel created or joined, per person invited, removed or refused, per direct message sent, and per email with no Slack account. A change to a channel names it in channelName; one to a person alone has an empty channelName: a message (messaged, its text in detail, as Slack mrkdwn), a message Slack refused (failed), or no Slack account (not_in_slack). In a dry run each says what would have happened. fullName is the employee list's name for the email now, or null. counts is by kind, whatever the search.",
        params: [{ name: "id", type: "string", required: true, note: "UUID" }],
        query: [
          {
            name: "kind",
            type: '"channels" | "messages" | "problems"',
            note: "only changes to a channel; only messages, sent or refused; or only refusals and emails with no Slack account. Every change if left out",
          },
          ...listQuery(SLACK_SYNC_CHANGE_LIST.sorts, "the channel, the action, the email, the name or the detail"),
        ],
        returns: `{ run: <as in GET /api/cohorts/slack/sync>, counts: { all, channels, messages, problems: number }, changes: { id, channelName, action: "created" | "joined" | "invited" | "removed" | "messaged" | "not_in_slack" | "failed", email, fullName: string | null, detail: string | null, at }[], ${PAGE_FIELDS} }`,
        errors: [{ status: 404, error: "not_found", when: "id is not a UUID, or no such run" }],
      },
      {
        method: "GET",
        path: "/api/cohorts/slack/settings",
        summary:
          "Whether Slack is live or a dry run (set with PUT /api/settings/slack-mode), and whether the cohort Slack sync sends the intake form's daily reminder and the daily Team Notifications message.",
        access: "trainingAdmin",
        token: true,
        returns: "{ live: boolean, reminders: boolean, teamNotifications: boolean, valAssistant: boolean }",
      },
      {
        method: "PUT",
        path: "/api/cohorts/slack/settings",
        summary: "Turns the cohort Slack sync's daily intake form reminder, or its daily Team Notifications message, on or off.",
        access: "trainingAdmin",
        token: true,
        notes:
          "The daily reminder starts off. While it is off, no run sends any; while it is on, the scheduled run and POST /api/cohorts/slack/sync send the reminders that are due, or log them while Slack is in dry run. Whether Slack is live is set with PUT /api/settings/slack-mode, and live is returned here only to read. Team Notifications also start off. While on, the same runs post at most one message a day to #enablement-team (a manual sync sends another) naming the current cohort's people on no track, and those just sent their 5th, 10th, ... reminder who still have not answered; nothing is posted on a day with neither, or while the test group is on. While on and live, a Training administrator's reply in the thread of a message posted in the last week that tags the app (POST /api/slack/events, with the Team Notifications replies timed job reading the threads every five minutes in case a delivery is missed) sets a listed person's track to any of Sales, Engineer, Undecided, Deferred, Ignored, Exempt or Automatic for that person alone, answered in the thread and audited as via slack. The Val assistant also starts off. While on and live, Val answers questions about anything in the app in a direct message, or when tagged in a channel on /api/settings/val-channels, showing each person only what they could see in the app (POST /api/slack/events). QA shares production's Slack workspace, so leave QA in dry run with all three off.",
        body: {
          kind: "json",
          fields: [
            { name: "reminders", type: "boolean", note: "true to send the intake form's daily reminder" },
            {
              name: "teamNotifications",
              type: "boolean",
              note: "true to post the daily Team Notifications message",
            },
            {
              name: "valAssistant",
              type: "boolean",
              note: "true to let Val answer questions in Slack; at least one of the three is required",
            },
          ],
        },
        returns: "{ live: boolean, reminders: boolean, teamNotifications: boolean, valAssistant: boolean }",
        errors: [{ status: 400, error: "invalid", when: "the body is not that shape" }],
      },
      {
        method: "GET",
        path: "/api/cohorts/test-group",
        summary: "The cohort test group: whether it is on, its suffix and its people.",
        access: "trainingViewer",
        token: true,
        returns: '{ on: boolean, suffix: string, members: { email, fullName, stage: "bootcamp" | "intermediate" | "both" }[] }',
      },
      {
        method: "PUT",
        path: "/api/cohorts/test-group",
        summary: "Turns the cohort test group on or off, sets its suffix, or replaces its people.",
        access: "platform",
        token: true,
        notes:
          "While on, everything the app sends outside itself for the cohort goes to the test group instead: the cohort Slack sync makes its own public channels, named like the real ones with -{suffix} on the end, and invites the group to them; the intake form reminders are sent to the group; and the Google Meetings sync invites the group to the picked meetings in place of the cohort, with no administrators. The real cohort's channels and invites are left untouched, and the Bootcamp and Engineer Contacts are not added. It cannot be on without a suffix and at least one person, and the suffix (lowercased, letters, digits and hyphens) cannot change while it is on. Each person has a stage (bootcamp, intermediate or both): they are invited to that stage's channels and meetings, reminded about its intake form, and may fill it in at /intake, their answers kept apart and deleted when the group is turned off. Turning it off first archives the Slack channels it made (Slack's API archives; it cannot delete) and takes the group off the meeting invites it was given, without emailing them; if any of that fails it stays on and returns 502 with the failures, to try again. At most 100 people.",
        body: {
          kind: "json",
          fields: [
            { name: "on", type: "boolean" },
            { name: "suffix", type: "string", note: "slugified, at most 40 characters" },
            {
              name: "members",
              type: '{ email: string, fullName: string, stage?: "bootcamp" | "intermediate" | "both" }[]',
              note: "replaces the whole list; stage is both unless given, and says which stage's channels, meetings, reminders and intake form the person gets",
            },
          ],
        },
        returns:
          "{ on, suffix, members: as in GET, archived?: string[], cancelled?: number } (archived and cancelled only when turning it off)",
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape, or changes nothing" },
          { status: 400, error: "suffix_required", when: "it would be on with no suffix" },
          { status: 400, error: "members_required", when: "it would be on with no one in it" },
          { status: 409, error: "suffix_locked", when: "the suffix is changed while the group is on" },
          {
            status: 502,
            error: "teardown_failed",
            when: "a channel or invite could not be removed; failures lists them and the group stays on",
          },
        ],
      },
      {
        method: "GET",
        path: "/api/settings/google-meetings-mode",
        summary: "Whether the Google Meetings sync is live or a dry run.",
        access: "platform",
        token: true,
        returns: "{ live: boolean }",
      },
      {
        method: "PUT",
        path: "/api/settings/google-meetings-mode",
        summary: "Turns the Google Meetings sync live, or back to a dry run.",
        access: "platform",
        token: true,
        notes:
          "On Admin Settings → External Connectors, beside the Google account, and a dry run until someone turns it live. A dry run reads the calendar and Zoom and logs whom it would invite and take off, but changes no invite and writes nothing to either, cancelling none of the old form's meetings; it stores only the occurrences it read, for the Cohort tab. QA shares production's Google Workspace, so it stays in dry run there.",
        body: {
          kind: "json",
          fields: [{ name: "live", type: "boolean", required: true, note: "true to change invites, false for a dry run" }],
        },
        returns: "{ live: boolean }",
        errors: [{ status: 400, error: "invalid", when: "the body is not that shape" }],
      },
      {
        method: "GET",
        path: "/api/settings/google-meetings-invites",
        summary: "Whether the Google Meetings sync emails guests about its invite changes, or is silent.",
        access: "platform",
        token: true,
        returns: "{ email: boolean }",
      },
      {
        method: "PUT",
        path: "/api/settings/google-meetings-invites",
        summary: "Has the Google Meetings sync email guests about its invite changes, or return it to silent.",
        access: "platform",
        token: true,
        notes:
          "On Admin Settings → External Connectors, beside the Google account, as Silent / Email Invites, and silent until someone changes it. Silent sends every calendar write with sendUpdates=none, so a guest finds the invite on their calendar without an email. Email Invites sends each invite change with sendUpdates=all, so Google emails every guest on the event as it does for any edit; a Zoom link rewrite and the old form's cancellations stay silent either way. It takes effect on the next sync, and only on a live one: a dry run changes no invite.",
        body: {
          kind: "json",
          fields: [{ name: "email", type: "boolean", required: true, note: "true for Email Invites, false for Silent" }],
        },
        returns: "{ email: boolean }",
        errors: [{ status: 400, error: "invalid", when: "the body is not that shape" }],
      },
      {
        method: "GET",
        path: "/api/settings/live-sessions",
        summary: "Whether a person's Live Sessions page shows its Diagnostic and Coach Canary sections.",
        access: "assessmentsAdmin",
        token: true,
        returns: "{ diagnostic: boolean, coachCanary: boolean }",
      },
      {
        method: "PUT",
        path: "/api/settings/live-sessions",
        summary: "Shows or hides the Diagnostic and Coach Canary sections on a person's Live Sessions page.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "Both start off. Send either or both; a field left out keeps its value. A hidden section is left out of the page and of GET /api/reporting/bootcamp/people/{key}.",
        body: {
          kind: "json",
          fields: [
            { name: "diagnostic", type: "boolean", required: false, note: "true to show the Diagnostic section" },
            { name: "coachCanary", type: "boolean", required: false, note: "true to show the Coach Canary section" },
          ],
        },
        returns: "{ diagnostic: boolean, coachCanary: boolean }",
        errors: [{ status: 400, error: "invalid", when: "the body is not that shape" }],
      },
      {
        method: "GET",
        path: "/api/settings/slack-mode",
        summary: "Whether the app changes Slack and sends messages there, or only logs what it would.",
        access: "platform",
        token: true,
        returns: "{ live: boolean }",
      },
      {
        method: "PUT",
        path: "/api/settings/slack-mode",
        summary: "Turns Slack live, or back to a dry run, for everything the app does there.",
        access: "platform",
        token: true,
        notes:
          "One switch, on Admin Settings → External Connectors, and a dry run until someone turns it live. In a dry run the cohort Slack sync (POST /api/cohorts/slack/sync) logs the channels it would create, the people it would invite and remove and the reminders it would send; the daily survey and Bootcamp superlatives announcements are not posted; the Live Sessions Slack button (POST /api/reporting/bootcamp/people/{key}/slack) answers dry_run; and a release logs the message it would send (GET /api/reporting/release-notices/{id}). QA shares production's Slack workspace, so leave QA in dry run.",
        body: {
          kind: "json",
          fields: [{ name: "live", type: "boolean", required: true, note: "true to change Slack and send messages, false for a dry run" }],
        },
        returns: "{ live: boolean }",
        errors: [{ status: 400, error: "invalid", when: "the body is not that shape" }],
      },
      {
        method: "GET",
        path: "/api/cohorts/slack/installation",
        summary: "The Slack app's install in the workspace, which the cohort sync acts as.",
        access: "trainingAdmin",
        token: true,
        notes:
          "The bot token is never returned. app.configured says whether the deployment has the app's Client ID and secret, and so can offer Add to Slack. installation is null until someone adds the app; missingScopes lists any it was not granted of those the channel sync needs (users:read, users:read.email, channels:read, channels:manage, channels:join), those the intake reminders' direct messages need (chat:write, im:write), and those for private channels, group DMs, bookmarks, pins and files (groups:read, groups:write, mpim:read, mpim:write, bookmarks:read, bookmarks:write, pins:read, pins:write, files:read, files:write); readable is false when the saved token was sealed by another deployment, as after an import, and the app must be added again. envToken says whether the deployment also sets SLACK_BOT_TOKEN, which the sync uses only while nothing is installed.",
        returns:
          "{ app: { configured: boolean, appId: string | null }, installation: { teamId, teamName: string | null, appId, botUserId, scopes: string[], missingScopes: string[], readable: boolean, installedBy: string | null, installedAt } | null, envToken: boolean }",
      },
      {
        method: "DELETE",
        path: "/api/cohorts/slack/installation",
        summary: "Forgets the Slack app's bot token, which stops the sync until the app is added again.",
        access: "platform",
        token: true,
        notes:
          "The app stays installed in Slack, where a workspace admin removes it; the token is not revoked, as another deployment may hold the same one. The sync falls back to SLACK_BOT_TOKEN if the deployment sets it.",
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "the app is not installed" }],
      },
      {
        method: "GET",
        path: "/api/cohorts/slack/install",
        summary: "Starts Add to Slack: redirects the browser to Slack to install the app.",
        access: "platform",
        token: false,
        notes:
          "For a browser, from the button on Admin Settings → External Connectors. It sets a state cookie for ten minutes and redirects (307) to slack.com, asking for the scopes the sync needs. Slack then returns to the shared OAuth callback, GET /api/auth/callback/google, which must be one of the app's Redirect URLs on api.slack.com, as {AUTH_URL}/api/auth/callback/google. It checks the state cookie, trades the code for the bot token, which is sealed and replaces any earlier install (a SLACK_APP_ID that is set must match the app Slack names), and redirects to /admin-settings/connectors?slack=installed, cancelled, bad_state or slack_error (with detail, Slack's error such as invalid_code, or wrong_app). An install or a refused one is audited.",
        returns: "307 redirect to slack.com",
        errors: [{ status: 503, error: "not_configured", when: "SLACK_APP_CLIENT_ID or SLACK_APP_CLIENT_SECRET is unset" }],
      },
    ],
  },
  {
    id: "scheduler",
    title: "Scheduler",
    endpoints: [
      {
        method: "GET",
        path: "/api/scheduler/bootcamps",
        summary: "Lists the bootcamps the Scheduler has planned, a page at a time, latest first.",
        access: "scheduleReader",
        token: true,
        notes:
          "intDays is null for a bootcamp with no intermediate class, btcDays for one that runs its intermediate alone. Each class starts on its own day of the bootcamp, btcStartDay and intStartDay, counting startDate, the earlier class's first day, as 1. At most one bootcamp is active; complete is one that has run. Someone on a bootcamp's Additional Staff with no training role is shown only the bootcamps whose Additional Staff they are on, and is refused every other bootcamp's routes with 403.",
        query: [
          ...listQuery(BOOTCAMP_LIST.sorts, "the status, the facility, or who created it"),
          { name: "complete", type: '"true" | "false"', note: "false leaves out bootcamps with status complete. Default true." },
        ],
        returns: `{ bootcamps: { id, startDate: "YYYY-MM-DD", btcDays: number | null, intDays: number | null, btcStartDay: number, intStartDay: number, status: "scheduled" | "active" | "complete", facilityId: string | null, facilityName: string | null, createdBy: string | null, createdAt: ISO 8601 string }[], ${PAGE_FIELDS} }`,
      },
      {
        method: "POST",
        path: "/api/scheduler/bootcamps",
        summary: "Schedules a bootcamp, with its Additional Staff.",
        access: "trainingAdmin",
        token: true,
        notes:
          "Only one bootcamp may be active; releasing its BTC or INT scores on Reporting → Live Sessions is what marks everyone assessed in that class as having attended it. To make a new one active while another is, name that other in completeActive: it is marked complete in the same write. Completing the active bootcamp hands everyone pinned to Deferred back to the rules, as automatic does, and the audit record lists them in unpinnedDeferred.",
        body: {
          kind: "json",
          fields: [
            { name: "startDate", type: `"YYYY-MM-DD"`, required: true },
            {
              name: "btcDays",
              type: "number | null",
              required: true,
              note: "1 to 30, or null for no Bootcamp class, to run the intermediate alone",
            },
            {
              name: "intDays",
              type: "number | null",
              required: true,
              note: "1 to 30, or null for no intermediate class; one of btcDays and intDays must be set",
            },
            {
              name: "btcStartDay",
              type: "number",
              note: "the bootcamp's day the Bootcamp class starts on, counting startDate as 1; default 1. startDate is moved to the earlier class's first day, so that class starts on 1",
            },
            { name: "intStartDay", type: "number", note: "the same for the intermediate class; default 1" },
            { name: "status", type: `"scheduled" | "active" | "complete"`, required: true },
            FACILITY_FIELD,
            STAFF_FIELD,
            COMPLETE_ACTIVE_FIELD,
          ],
        },
        returns: "201 { id }",
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape, or an Additional Staff email is not an email address" },
          NOT_EMPLOYEE_ERROR,
          UNKNOWN_FACILITY_ERROR,
          ACTIVE_EXISTS_ERROR,
        ],
      },
      {
        method: "GET",
        path: "/api/scheduler/bootcamps/{id}",
        summary: "Reads one bootcamp and its Additional Staff.",
        access: "scheduleReader",
        token: true,
        notes: `staff is everyone on its Additional Staff by name, with their level, up to ${BOOTCAMP_LIMITS.staff}; fullName is their name in the employee list, as of when they were added or the last HiBob sync since.`,
        params: [{ name: "id", type: "string", required: true, note: "the bootcamp's id" }],
        returns: `{ id, startDate: "YYYY-MM-DD", btcDays: number | null, intDays: number | null, btcStartDay: number, intStartDay: number, status: "scheduled" | "active" | "complete", facilityId: string | null, facilityName: string | null, createdBy: string | null, createdAt: ISO 8601 string, staff: { email, fullName, level: "view" | "edit" }[] }`,
        errors: [{ status: 404, error: "not_found", when: "no such bootcamp" }],
      },
      {
        method: "PATCH",
        path: "/api/scheduler/bootcamps/{id}",
        summary: "Changes a bootcamp's dates, length, status, facility or Additional Staff.",
        access: "scheduleEditor",
        token: true,
        notes:
          "Takes any of POST's fields and changes only those. Someone at Edit on its Additional Staff may change all of them but staff, which is a Training Administrator's. staff replaces the whole set: anyone left out is removed, and anyone kept keeps when and by whom they were added. Changing the active bootcamp's status to complete, or completing it through completeActive, hands everyone pinned to Deferred back to the rules, as POST does.",
        params: [{ name: "id", type: "string", required: true, note: "the bootcamp's id" }],
        body: {
          kind: "json",
          fields: [
            { name: "startDate", type: `"YYYY-MM-DD"` },
            { name: "btcDays", type: "number | null" },
            { name: "intDays", type: "number | null" },
            { name: "btcStartDay", type: "number" },
            { name: "intStartDay", type: "number" },
            { name: "status", type: `"scheduled" | "active" | "complete"` },
            FACILITY_FIELD,
            STAFF_FIELD,
            COMPLETE_ACTIVE_FIELD,
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape, or an Additional Staff email is not an email address" },
          NOT_EMPLOYEE_ERROR,
          UNKNOWN_FACILITY_ERROR,
          { status: 403, error: "admin_only", when: "staff is sent by someone who is not a Training Administrator" },
          { status: 404, error: "not_found", when: "no such bootcamp" },
          ACTIVE_EXISTS_ERROR,
        ],
      },
      {
        method: "DELETE",
        path: "/api/scheduler/bootcamps/{id}",
        summary: "Removes a bootcamp.",
        access: "trainingAdmin",
        token: true,
        notes: "Its Additional Staff and its schedule go with it. A bootcamp anyone has been scored at is kept.",
        params: [{ name: "id", type: "string", required: true, note: "the bootcamp's id" }],
        returns: "{ ok: true }",
        errors: [
          { status: 404, error: "not_found", when: "no such bootcamp" },
          { status: 409, error: "has_scores", when: "an assessment has been scored or recorded at it" },
        ],
      },
      {
        method: "GET",
        path: "/api/scheduler/bootcamps/{id}/staff",
        summary: "Lists one bootcamp's Additional Staff, a page at a time.",
        access: "scheduleReader",
        token: true,
        notes:
          "At either level they read the bootcamp's schedule and can run its sessions; at edit they change everything of it but its staff. While the bootcamp is active, each can see and submit assessments on the eVals page, whatever other access they have. fullName is their name in the employee list, as of when they were added or the last HiBob sync since. total counts all of them, whatever the search.",
        params: [{ name: "id", type: "string", required: true, note: "the bootcamp's id" }],
        query: listQuery(STAFF_LIST.sorts, "the name, the email or who added them"),
        returns: `{ staff: { id, email, fullName, level: "view" | "edit", addedAt, addedBy: string | null }[], ${PAGE_FIELDS}, total: number }`,
        errors: [{ status: 404, error: "not_found", when: "no such bootcamp" }],
      },
      {
        method: "POST",
        path: "/api/scheduler/bootcamps/{id}/staff",
        summary: "Adds an employee to one bootcamp's Additional Staff.",
        access: "trainingAdmin",
        token: true,
        notes: "The email is lowercased and must belong to someone in the employee list from the last HiBob sync.",
        params: [{ name: "id", type: "string", required: true, note: "the bootcamp's id" }],
        body: {
          kind: "json",
          fields: [
            { name: "email", type: "string", required: true, note: "up to 320 characters" },
            { name: "level", type: '"view" | "edit"', note: "default view" },
          ],
        },
        returns: '{ id, email, fullName, level: "view" | "edit" }',
        errors: [
          { status: 400, error: "invalid", when: "the body does not parse, or email is not an email address" },
          { status: 400, error: "not_employee", when: "nobody at Harness in the employee list has that email" },
          { status: 404, error: "not_found", when: "no such bootcamp" },
          { status: 409, error: "duplicate", when: "they are already on its Additional Staff" },
        ],
      },
      {
        method: "PATCH",
        path: "/api/scheduler/bootcamps/{id}/staff/{staffId}",
        summary: "Changes what one of a bootcamp's Additional Staff may do there.",
        access: "trainingAdmin",
        token: true,
        params: [
          { name: "id", type: "string", required: true, note: "the bootcamp's id" },
          { name: "staffId", type: "string", required: true, note: "UUID" },
        ],
        body: { kind: "json", fields: [{ name: "level", type: '"view" | "edit"', required: true }] },
        returns: '{ ok: true, level: "view" | "edit" }',
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 404, error: "not_found", when: "either id is not a UUID, or no such person on that bootcamp's staff" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/scheduler/bootcamps/{id}/staff/{staffId}",
        summary: "Takes one person off a bootcamp's Additional Staff.",
        access: "trainingAdmin",
        token: true,
        notes: "Scores they have already submitted are kept.",
        params: [
          { name: "id", type: "string", required: true, note: "the bootcamp's id" },
          { name: "staffId", type: "string", required: true, note: "UUID" },
        ],
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "either id is not a UUID, or no such person on that bootcamp's staff" }],
      },
      {
        method: "GET",
        path: "/api/scheduler/bootcamps/{id}/schedule",
        summary:
          "Reads one bootcamp's whole schedule: every day of its four tracks, its rooms, who can run a session, and the assessments a breakout can be scored on.",
        access: "scheduleReader",
        token: true,
        notes: `days.btc[0] is day 1 of Bootcamp; each day's sessions are in start order, at most ${SCHEDULE_LIMITS.sessionsPerDay}. start is minutes after midnight, on the quarter hour, from 420 (7:00 AM); a session ends by midnight. lane is 0 for the track-day's main line, and 1 or 2 for a session run beside the ones it overlaps in the lanes before it; no two in one lane of a track-day overlap. Time nothing is scheduled in is unscheduled. The SE tracks run as many days as the class they break out of, and a track the bootcamp does not hold has no days. Day N of every track is the same calendar day. instructors is every Training administrator and everyone on the bootcamp's Additional Staff. outside is every other bootcamp's and event's session, on a day this one runs, that one of its instructors leads or instructs in or that takes a room of its facility, at most 500: day is this bootcamp's day it falls on, where names its bootcamp or event, and it is only for clashes, never one of this bootcamp's. assessments is every active assessment, and any inactive one a session here still names, at most 100. classes lists, by email, who each class is now on each track (at most ${SCHEDULE_LIMITS.groupPeople} each), and a session's assigned is everyone in its breakout groups, so a breakout can be checked for anyone it leaves out.`,
        params: [BOOTCAMP_ID],
        returns: `{ bootcamp: { id, startDate, btcDays, intDays, btcStartDay, intStartDay, status, facilityId, facilityName }, rooms: { id, name, capacity }[], instructors: { email, fullName, role: "administrator" | "staff" }[], assessments: { id, name, stage: "bootcamp" | "intermediate", active: boolean }[], days: { btc, int, btc_se, int_se: ${SESSION_SHAPE}[][] }, classes: { bootcamp, intermediate: { sales: string[], engineer: string[] } }, outside: { id, track, day: number, start: number, minutes: number, kind, audience, name, roomId: string | null, staff: { email, fullName, leader: boolean, roomId: string | null }[], where: string }[] }`,
        errors: [{ status: 404, error: "not_found", when: "no such bootcamp" }],
      },
      {
        method: "PUT",
        path: "/api/scheduler/bootcamps/{id}/schedule/layout",
        summary: "Saves when the sessions on the track-days that changed start, and how long they run.",
        access: "scheduleEditor",
        token: true,
        notes:
          "List each changed track-day with every session it now holds. A session moved to another track or day is listed in its new one, and the one it left must be listed too. Clashes this creates are saved and shown in red; only adding someone or a room is refused for a clash.",
        params: [BOOTCAMP_ID],
        body: {
          kind: "json",
          fields: [
            {
              name: "days",
              type: `{ track: ${TRACK_TYPE}, day: number, sessions: { id, start: number, minutes: number, lane?: number }[] }[]`,
              required: true,
              note: `start is minutes after midnight, on the quarter hour; minutes is ${MINUTES_NOTE}; lane is 0 to ${SCHEDULE_LIMITS.lanes - 1}, 0 when left out; at most ${SCHEDULE_LIMITS.sessionsPerDay} sessions a day`,
            },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape, or names a track-day or a session twice" },
          { status: 400, error: "no_day", when: "a day is past the end of its track, or the bootcamp does not hold the track" },
          {
            status: 400,
            error: "overlap",
            when: "two sessions in one lane of a day overlap, or one starts before 8:00 AM, off the quarter hour, or runs past midnight",
          },
          { status: 404, error: "not_found", when: "no such bootcamp" },
          { status: 409, error: "stale", when: "the sessions named are not exactly the ones those days hold now; reload and try again" },
        ],
      },
      {
        method: "GET",
        path: "/api/scheduler/bootcamps/{id}/schedule/copy",
        summary: "Lists the bootcamps whose schedule this one can be started from, latest first.",
        access: "scheduleEditor",
        token: true,
        notes: "Only bootcamps that have at least one session, up to 20.",
        params: [BOOTCAMP_ID],
        returns: `{ sources: { id, startDate: "YYYY-MM-DD", sessions: number, name?: string }[] }`,
        errors: [{ status: 404, error: "not_found", when: "no such bootcamp" }],
      },
      {
        method: "POST",
        path: "/api/scheduler/bootcamps/{id}/schedule/copy",
        summary: "Makes a bootcamp's schedule a copy of another's.",
        access: "scheduleEditor",
        token: true,
        notes:
          "Copies every session, who runs it and the assessment a breakout is scored on, but not comments or breakout groups. Rooms come too only when both bootcamps are at the same facility. Days past the end of a track here are left out; notes says what was. The checklists of the days it copies, and Prep Day's, are added to this bootcamp's, every item to do; replace leaves its own items alone, and an item whose half-day (Day or Evening) here already has one of the same name is not added again. An owner or a tag who is neither an administrator nor on this bootcamp's Additional Staff is left off, and notes names them.",
        params: [BOOTCAMP_ID],
        body: {
          kind: "json",
          fields: [
            { name: "from", type: "string", required: true, note: "the bootcamp to copy" },
            { name: "replace", type: "boolean", note: "true to replace the sessions it has" },
            {
              name: "parts",
              type: "{ sessions?: boolean, staff?: boolean, rooms?: boolean, assessments?: boolean, checklists?: boolean }",
              note: "sessions, staff, rooms, assessments and checklists, each true unless false: what comes across. staff, rooms and assessments are the sessions' own, so they need sessions; without sessions this one's are kept and replace is not needed",
            },
          ],
        },
        returns: "{ sessions: number, checklistItems: number, notes: string[] }",
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 400, error: "same_bootcamp", when: "from is this bootcamp" },
          { status: 400, error: "nothing_picked", when: "parts leaves out both sessions and checklists" },
          ...FILL_ERRORS,
        ],
      },
      {
        method: "GET",
        path: "/api/scheduler/bootcamps/{id}/availability",
        summary:
          "Says who and which rooms are busy during a stretch of one day, across the bootcamp's four tracks and any other bootcamp or event that day.",
        access: "scheduleReader",
        token: true,
        notes:
          "Each person, by email, and each room, by id, that is in a session overlapping the stretch, with the sessions. Unstructured sessions take no one and no room.",
        params: [BOOTCAMP_ID],
        query: [
          { name: "day", type: "number", required: true },
          { name: "start", type: "number", required: true, note: "minutes after midnight; 480 is 8:00 AM" },
          { name: "minutes", type: "number", required: true },
          { name: "exclude", type: "string", note: "a session to leave out, such as the one being edited" },
        ],
        returns: `{ day, start, end, people: Record<email, ${CLASH_SHAPE}[]>, rooms: Record<roomId, Clash[]> }`,
        errors: [
          { status: 400, error: "invalid", when: "a query field is missing or out of range" },
          { status: 404, error: "not_found", when: "no such bootcamp" },
        ],
      },
      {
        method: "GET",
        path: "/api/scheduler/bootcamps/{id}/attendees",
        summary: "Lists the attendees a session on one track is taught to, for one audience.",
        access: "scheduleReader",
        token: true,
        notes: `The class's current candidates, as eVals scores them: bootcamp candidates for btc and btc_se, intermediate ones for int and int_se, on the sales track, the engineer track or both. Undecided and deferred people are left out. Attendees are not kept per bootcamp, so this is the same for every bootcamp. Sorted by name; at most ${SCHEDULE_LIMITS.groupPeople}, with hasMore when there are more.`,
        params: [BOOTCAMP_ID],
        query: [
          { name: "track", type: TRACK_TYPE, required: true },
          { name: "audience", type: AUDIENCE_TYPE, note: "left out, both" },
        ],
        returns: `{ track, audience, stage: "bootcamp" | "intermediate", attendees: ${GROUP_ATTENDEE_SHAPE}[], hasMore: boolean }`,
        errors: [
          { status: 400, error: "invalid", when: "track is missing, or track or audience is not one of the values" },
          { status: 404, error: "not_found", when: "no such bootcamp" },
        ],
      },
      {
        method: "POST",
        path: "/api/scheduler/bootcamps/{id}/sessions",
        summary: "Adds a session to one day of one of a bootcamp's tracks.",
        access: "scheduleEditor",
        token: true,
        notes:
          "It must fit in the unscheduled time where it lands: one that would run into the next session in its lane is refused rather than pushing it later. Given a lane of 1 or 2, it runs beside the sessions it overlaps; one that overlaps nothing in a lane before it is put in the first such lane. Sessions side by side on one track split its class, so they never clash over attendees, only over a person or a room. An unstructured session keeps no staff or room; a main one keeps no rooms on its staff; a breakout keeps no room of its own.",
        params: [BOOTCAMP_ID],
        body: {
          kind: "json",
          fields: [
            { name: "track", type: TRACK_TYPE, required: true },
            { name: "day", type: "number", required: true, note: "from 1" },
            {
              name: "start",
              type: "number",
              note: "minutes after midnight, rounded to the quarter hour; left out, straight after the day's last session. In the bottom half of another session in its lane, it goes after it; in the top half it would take that one's place and run into it, so is refused",
            },
            { name: "lane", type: "number", note: `0 to ${SCHEDULE_LIMITS.lanes - 1}; left out, 0, the main line` },
            ...SESSION_LOOK_FIELDS,
            ...SESSION_STAFF_FIELDS,
          ],
        },
        returns: `201 ${SESSION_SHAPE}`,
        errors: [
          ...SESSION_ERRORS,
          { status: 400, error: "no_day", when: "the day is past the end of the track, or the bootcamp does not hold it" },
          { status: 409, error: "day_full", when: `the day has ${SCHEDULE_LIMITS.sessionsPerDay} sessions already` },
          { status: 409, error: "past_midnight", when: "it would run past midnight" },
          { status: 409, error: "no_room", when: "it would run into the next session in its lane" },
        ],
      },
      {
        method: "GET",
        path: "/api/scheduler/bootcamps/{id}/sessions/{sessionId}",
        summary: "Reads one session, with what it clashes with.",
        access: "scheduleReader",
        token: true,
        notes:
          "A clash is a person or room it shares with an overlapping session on any track that day, or the attendees it shares with an overlapping session beside it: Bootcamp and SE Bootcamp are the same people, as are Intermediate and SE Intermediate. A session for both shares sales and engineers with anything taught beside it; an unstructured one teaches no one.",
        params: [BOOTCAMP_ID, SESSION_ID],
        returns: `${SESSION_SHAPE} & { clashes: ${CLASH_SHAPE}[] }`,
        errors: [{ status: 404, error: "not_found", when: "no such bootcamp or session" }],
      },
      {
        method: "PATCH",
        path: "/api/scheduler/bootcamps/{id}/sessions/{sessionId}",
        summary: "Changes a session's details, length, staff or rooms.",
        access: "scheduleEditor",
        token: true,
        notes:
          "Takes any of POST's fields but track, day and start; moving a session is the layout's job. It can be made only as long as the unscheduled time before the next session in its lane; nothing is pushed. staff replaces the whole set. Someone already on it stays even if no longer an instructor; only people and rooms new to it are checked for clashes. Anyone taken off the staff takes their breakout group with them, an audience narrowed to one track drops the attendees on the other, and a session that stops being a breakout loses all its groups; the attendees are then unassigned.",
        params: [BOOTCAMP_ID, SESSION_ID],
        body: {
          kind: "json",
          fields: [...SESSION_LOOK_FIELDS.map((f) => ({ ...f, required: false })), ...SESSION_STAFF_FIELDS],
        },
        returns: SESSION_SHAPE,
        errors: [
          ...SESSION_ERRORS,
          { status: 409, error: "past_midnight", when: "it would run past midnight" },
          { status: 409, error: "no_room", when: "made longer, it would run into the next session in its lane" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/scheduler/bootcamps/{id}/sessions/{sessionId}",
        summary: "Removes a session; its time becomes unscheduled, and nothing else moves.",
        access: "scheduleEditor",
        token: true,
        notes: "Its comments and breakout groups go with it.",
        params: [BOOTCAMP_ID, SESSION_ID],
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "no such bootcamp or session" }],
      },
      {
        method: "GET",
        path: "/api/scheduler/bootcamps/{id}/sessions/{sessionId}/comments",
        summary: "Lists a session's comments, a page at a time, newest first.",
        access: "scheduleReader",
        token: true,
        notes:
          'authorName and authorEmail are as they were when it was written. mentions are the people it tags; the body spells each as "@" and their fullName.',
        params: [BOOTCAMP_ID, SESSION_ID],
        query: listQuery(SESSION_COMMENT_LIST.sorts, "the text or the author"),
        returns: `{ comments: ${COMMENT_SHAPE}[], ${PAGE_FIELDS} }`,
        errors: [{ status: 404, error: "not_found", when: "no such bootcamp or session" }],
      },
      {
        method: "POST",
        path: "/api/scheduler/bootcamps/{id}/sessions/{sessionId}/comments",
        summary: "Comments on a session, tagging anyone named in mentions.",
        access: "scheduleEditor",
        token: true,
        notes:
          'Each person tagged sees the comment in their inbox (GET /api/me/mentions). Write "@" and their name in the body where they are tagged, as the schedule page does; the body is not checked for it.',
        params: [BOOTCAMP_ID, SESSION_ID],
        body: {
          kind: "json",
          fields: [
            { name: "body", type: "string", required: true, note: `up to ${SCHEDULE_LIMITS.comment} characters` },
            {
              name: "mentions",
              type: "string[]",
              note: `emails of the bootcamp's Training administrators or Additional Staff to tag; up to ${SCHEDULE_LIMITS.mentions}, each once`,
            },
          ],
        },
        returns: `201 ${COMMENT_SHAPE}`,
        errors: [
          { status: 400, error: "invalid", when: `body is empty or too long, or more than ${SCHEDULE_LIMITS.mentions} mentions` },
          {
            status: 400,
            error: "not_instructor",
            when: "a mention is not an administrator or on the Additional Staff of the bootcamp; email names it",
          },
          { status: 404, error: "not_found", when: "no such bootcamp or session" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/scheduler/bootcamps/{id}/sessions/{sessionId}/comments/{commentId}",
        summary: "Removes a comment you wrote.",
        access: "scheduleEditor",
        token: true,
        params: [BOOTCAMP_ID, SESSION_ID, { name: "commentId", type: "string", required: true, note: "UUID" }],
        returns: "{ ok: true }",
        errors: [
          { status: 403, error: "not_author", when: "someone else wrote it" },
          { status: 404, error: "not_found", when: "no such bootcamp, session or comment" },
        ],
      },
      {
        method: "GET",
        path: "/api/scheduler/bootcamps/{id}/sessions/{sessionId}/groups",
        summary: "Reads a breakout's groups: which instructor each attendee goes with.",
        access: "scheduleReader",
        token: true,
        notes: `Each instructor's people in the order they were put there; anyone not listed is not assigned. track is their HiBob track now, null when HiBob no longer lists them. Only a breakout has any. At most ${SCHEDULE_LIMITS.groupPeople}.`,
        params: [BOOTCAMP_ID, SESSION_ID],
        returns: `{ groups: ${GROUP_SHAPE}[] }`,
        errors: [{ status: 404, error: "not_found", when: "no such bootcamp or session" }],
      },
      {
        method: "POST",
        path: "/api/scheduler/bootcamps/{id}/sessions/{sessionId}/slide",
        summary:
          "Makes a one-slide Google Slides deck for a breakout: its name over a card for each instructor with their room and the attendees assigned to them. It is saved in the thank-you slide's shared Drive folder and shared with the caller.",
        access: "scheduleEditor",
        token: true,
        notes:
          "Takes no body, and draws the breakout as saved. The leader's card comes first, then the other instructors' in order, each giving the instructor's name, their room (No room when they have none), and their group as GET /api/scheduler/bootcamps/{id}/sessions/{sessionId}/groups lists it. It is made as POST /api/logistics/guest-judges/thank-you makes its slide, by the Google account connected for Google Meetings; a slide already in the folder with the title Breakout - plus the session's name is trashed first.",
        params: [BOOTCAMP_ID, SESSION_ID],
        returns: "201 { url: string, instructors: number, attendees: number }",
        errors: [
          { status: 404, error: "not_found", when: "no such bootcamp or session" },
          { status: 409, error: "not_breakout", when: "the session is not a breakout" },
          {
            status: 409,
            error: "google_not_configured | google_not_connected | google_reconnect | no_email",
            when: "Google is not set up for it, or the Google account needs connecting again; message says which",
          },
          { status: 502, error: "failed", when: "Google refused or could not be reached; message has its answer" },
        ],
      },
      {
        method: "PUT",
        path: "/api/scheduler/bootcamps/{id}/sessions/{sessionId}/groups",
        summary: "Replaces a breakout's groups.",
        access: "scheduleEditor",
        token: true,
        notes:
          "groups is every attendee assigned, in order; anyone left out is not assigned. Each instructorEmail must be on the session's staff, and each email an attendee it is taught to (GET /api/scheduler/bootcamps/{id}/attendees with its track and audience) or already in one of its groups.",
        params: [BOOTCAMP_ID, SESSION_ID],
        body: {
          kind: "json",
          fields: [
            {
              name: "groups",
              type: "{ email, instructorEmail }[]",
              required: true,
              note: `up to ${SCHEDULE_LIMITS.groupPeople}, each attendee once`,
            },
          ],
        },
        returns: `{ groups: ${GROUP_SHAPE}[] }`,
        errors: [
          { status: 400, error: "invalid", when: "groups is missing or too long, an email is not one, or an attendee is named twice" },
          { status: 400, error: "not_staff", when: "an instructorEmail is not on the session's staff; email names it" },
          {
            status: 400,
            error: "not_attendee",
            when: "an attendee is not taught this session and was not in its groups; email names them",
          },
          { status: 404, error: "not_found", when: "no such bootcamp or session" },
          { status: 409, error: "not_breakout", when: "the session is not a breakout" },
        ],
      },
      {
        method: "GET",
        path: "/api/scheduler/bootcamps/{id}/checklist",
        summary:
          "Counts the checklist items of each half of each track-day, and how many are done, and lists those the schedule marks at their time.",
        access: "scheduleReader",
        token: true,
        notes:
          "days has one entry per track, day and period (am is Day, pm is Evening); a half-day with no items is left out. marks is every item still to do in the Day half of a class-day (not Prep Day) that has an alarm, in minutes after midnight, by track, day and time.",
        params: [BOOTCAMP_ID],
        returns:
          '{ days: { track: "btc" | "int" | "btc_se" | "int_se", day: number, period: "am" | "pm", total: number, done: number }[], marks: { id, track, day: number, alarm: number, name, ownerEmail: string | null, ownerName, mentions: { email, fullName }[] }[] }',
        errors: [{ status: 404, error: "not_found", when: "no such bootcamp" }],
      },
      {
        method: "GET",
        path: "/api/scheduler/bootcamps/{id}/checklist/{track}/{day}",
        summary: "Lists what is to be done on one day of one track, Day and Evening together, each half in its order on the board.",
        access: "scheduleReader",
        token: true,
        notes: `Whole: a track-day holds at most ${CHECKLIST_LIMITS.itemsPerDay} items, both halves together. Each item's period says which half it is in.`,
        params: CHECKLIST_DAY_PARAMS,
        returns: `{ items: ${CHECKLIST_ITEM_ROW}[] }`,
        errors: [{ status: 404, error: "not_found", when: "no such bootcamp, or track or day is not one" }],
      },
      {
        method: "POST",
        path: "/api/scheduler/bootcamps/{id}/checklist/{track}/{day}",
        summary: "Adds an item to the Day or Evening half of one track-day's checklist, recording you as who wrote it.",
        access: "scheduleEditor",
        token: true,
        notes: "It goes last in its half; PATCH it with position to move it up.",
        params: CHECKLIST_DAY_PARAMS,
        body: {
          kind: "json",
          fields: [
            { name: "name", type: "string", required: true, note: `up to ${CHECKLIST_LIMITS.name} characters` },
            { name: "period", type: `"am" | "pm"`, note: "which half of the day: am is Day, pm is Evening; am when omitted" },
            {
              name: "alarm",
              type: "number | null",
              note: "when it is due, in minutes after midnight (0 to 1439); omit for none. The schedule marks it at that time only in the Day half of a class-day; elsewhere it is kept, unused",
            },
            {
              name: "ownerEmail",
              type: "string | null",
              note: "a Training administrator or on the bootcamp's Additional Staff; omit for nobody",
            },
            {
              name: "mentions",
              type: "string[]",
              note: `the emails of the people name tags with "@", up to ${SCHEDULE_LIMITS.mentions}; each an administrator or on the bootcamp's Additional Staff`,
            },
          ],
        },
        returns: `201 ${CHECKLIST_ITEM_ROW}`,
        errors: [
          { status: 400, error: "invalid", when: "name is empty or too long, or period is neither am nor pm" },
          {
            status: 400,
            error: "no_day",
            when: "the track does not run that many days at this bootcamp, or day is 0 on a track other than btc",
          },
          {
            status: 400,
            error: "not_instructor",
            when: "ownerEmail or a mention is neither an administrator nor on the bootcamp's Additional Staff; email names it",
          },
          { status: 404, error: "not_found", when: "no such bootcamp, or track or day is not one" },
          { status: 409, error: "full", when: `the day already has ${CHECKLIST_LIMITS.itemsPerDay} items` },
        ],
      },
      {
        method: "PATCH",
        path: "/api/scheduler/bootcamps/{id}/checklist/items/{itemId}",
        summary:
          "Ticks a checklist item done or back to do, changes its name, owner or time, or moves it to another half-day or another place in its own.",
        access: "signedIn",
        token: true,
        notes:
          "A Training Administrator can tick any item; anyone else only one they own, matched by their account's email. Ticking one already done keeps when it was first ticked. Only a Training Administrator can change the name, owner or alarm, or move it; a field left out stays as it is. A new name replaces whom the item tags with mentions: anyone no longer named drops out, and anyone newly named finds it in their inbox. A move keeps who wrote it, whom it tags, its alarm and whether it is done. position puts it at that place among the other items of the half-day it ends up in, renumbering that half from 0, as dropping a card on the board does; past the end is the end. Without position, an item moved to another half goes last there, and one that stays keeps its place. Given together, the name and owner are changed first, then the item moved, then ticked; the first step that fails stops the rest, and steps before it stay saved.",
        params: [BOOTCAMP_ID, CHECKLIST_ITEM_ID],
        body: {
          kind: "json",
          fields: [
            { name: "done", type: "boolean" },
            { name: "track", type: TRACK_TYPE, note: "to move it to another track" },
            { name: "day", type: "number", note: "to move it to another day: 1-based; 0 is Prep Day, on btc only" },
            { name: "period", type: `"am" | "pm"`, note: "to move it to the other half of the day" },
            {
              name: "position",
              type: "number",
              note: `its place in the half-day, first at 0, counting the other items there; 0 to ${CHECKLIST_LIMITS.itemsPerDay}`,
            },
            { name: "name", type: "string", note: `up to ${CHECKLIST_LIMITS.name} characters` },
            { name: "alarm", type: "number | null", note: "when it is due, in minutes after midnight (0 to 1439); null for none" },
            {
              name: "ownerEmail",
              type: "string | null",
              note: "a Training administrator or on the bootcamp's Additional Staff; null or blank for nobody",
            },
            {
              name: "mentions",
              type: "string[]",
              note: `with name: the emails of the people it tags with "@", up to ${SCHEDULE_LIMITS.mentions}; omitted, it tags nobody. Ignored without name`,
            },
          ],
        },
        returns: CHECKLIST_ITEM_ROW,
        errors: [
          {
            status: 400,
            error: "invalid",
            when: "none of done, name, alarm, ownerEmail, track, day, period or position is given, or one is the wrong type, or name is empty or too long, or alarm is out of range",
          },
          { status: 400, error: "no_day", when: "the track does not run that day at this bootcamp, or day is 0 on a track other than btc" },
          {
            status: 400,
            error: "not_instructor",
            when: "ownerEmail or a mention is neither an administrator nor on the bootcamp's Additional Staff; email names it",
          },
          {
            status: 403,
            error: "forbidden",
            when: "you are not a Training Administrator and name, alarm, ownerEmail, track, day, period or position is given",
          },
          { status: 403, error: "not_owner", when: "you are not a Training Administrator and it is not yours" },
          { status: 404, error: "not_found", when: "no such bootcamp or item" },
          { status: 409, error: "full", when: `the day it is moved to already has ${CHECKLIST_LIMITS.itemsPerDay} items` },
        ],
      },
      {
        method: "DELETE",
        path: "/api/scheduler/bootcamps/{id}/checklist/items/{itemId}",
        summary: "Removes a checklist item.",
        access: "scheduleEditor",
        token: true,
        params: [BOOTCAMP_ID, CHECKLIST_ITEM_ID],
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "no such bootcamp or item" }],
      },
      {
        method: "GET",
        path: "/api/scheduler/facilities",
        summary: "Lists the facilities bootcamps are held at, a page at a time.",
        access: "trainingViewer",
        token: true,
        notes: "capacity is everyone its rooms hold together; bootcamps counts those held there.",
        query: listQuery(FACILITY_LIST.sorts, "the name or a room's name"),
        returns: `{ facilities: { id, name, timezone, rooms: number, capacity: number, bootcamps: number, updatedAt }[], ${PAGE_FIELDS} }`,
      },
      {
        method: "POST",
        path: "/api/scheduler/facilities",
        summary: "Adds a facility, with its time zone and rooms.",
        access: "trainingAdmin",
        token: true,
        body: {
          kind: "json",
          fields: [
            { name: "name", type: "string", required: true, note: `up to ${FACILITY_LIMITS.name} characters, unique ignoring case` },
            {
              name: "timezone",
              type: "string",
              note: "the IANA time zone its bootcamps are held in, such as America/Chicago; America/New_York when left out. The Meetings tab's calendar invites use it",
            },
            {
              name: "rooms",
              type: "{ name, capacity: number }[]",
              required: true,
              note: `up to ${FACILITY_LIMITS.rooms}, in order; capacity is how many people it holds, 1 to ${FACILITY_LIMITS.capacity}`,
            },
          ],
        },
        returns: "201 { id }",
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 400, error: "duplicate_room", when: "two rooms share a name, ignoring case and spacing; room names it" },
          { status: 400, error: "unknown_room", when: "a room has an id" },
          { status: 409, error: "duplicate", when: "a facility has that name already" },
        ],
      },
      {
        method: "GET",
        path: "/api/scheduler/facilities/{id}",
        summary: "Reads one facility and its rooms.",
        access: "trainingViewer",
        token: true,
        params: [{ name: "id", type: "string", required: true, note: "the facility's id" }],
        returns: "{ id, name, timezone, rooms: { id, name, capacity: number }[] }",
        errors: [{ status: 404, error: "not_found", when: "no such facility" }],
      },
      {
        method: "PATCH",
        path: "/api/scheduler/facilities/{id}",
        summary: "Renames a facility, changes its time zone or changes its rooms.",
        access: "trainingAdmin",
        token: true,
        notes:
          "rooms replaces the whole set, in order: give a room's id to keep it, and the sessions that use it, under a new name or capacity. A room left out is removed and taken off every session that used it.",
        params: [{ name: "id", type: "string", required: true, note: "the facility's id" }],
        body: {
          kind: "json",
          fields: [
            { name: "name", type: "string" },
            { name: "timezone", type: "string", note: "an IANA time zone, such as America/Chicago" },
            { name: "rooms", type: "{ id?: string, name, capacity: number }[]" },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 400, error: "duplicate_room", when: "two rooms share a name, ignoring case and spacing; room names it" },
          { status: 400, error: "unknown_room", when: "a room id is not one of this facility's" },
          { status: 404, error: "not_found", when: "no such facility" },
          { status: 409, error: "duplicate", when: "another facility has that name" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/scheduler/facilities/{id}",
        summary: "Removes a facility and its rooms.",
        access: "trainingAdmin",
        token: true,
        notes: "Bootcamps held there keep their schedule, with no facility and no rooms.",
        params: [{ name: "id", type: "string", required: true, note: "the facility's id" }],
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "no such facility" }],
      },
      {
        method: "GET",
        path: "/api/scheduler/session-types",
        summary: "Lists the session types that start a new session, a page at a time, in the order the session dialog offers them.",
        access: "trainingViewer",
        token: true,
        notes:
          "A type is a quick start: picking one fills in a new session's kind, name, icon, color, length and description, which are then the session's own.",
        query: listQuery(SESSION_TYPE_LIST.sorts, "the name or the description"),
        returns: `{ sessionTypes: ${SESSION_TYPE_SHAPE}[], ${PAGE_FIELDS} }`,
      },
      {
        method: "POST",
        path: "/api/scheduler/session-types",
        summary: "Adds a session type.",
        access: "trainingAdmin",
        token: true,
        body: {
          kind: "json",
          fields: [
            ...SESSION_LOOK_FIELDS,
            { name: "position", type: "number", note: "where the session dialog lists it, lower first; left out, last" },
          ],
        },
        returns: `201 ${SESSION_TYPE_SHAPE}`,
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 409, error: "duplicate", when: "a type has that name already, ignoring case" },
          { status: 409, error: "too_many", when: `there are ${SCHEDULE_LIMITS.types} already` },
        ],
      },
      {
        method: "PATCH",
        path: "/api/scheduler/session-types/{id}",
        summary: "Changes a session type.",
        access: "trainingAdmin",
        token: true,
        notes: "Takes any of POST's fields. Sessions already started from it are not changed.",
        params: [{ name: "id", type: "string", required: true, note: "the type's id" }],
        body: {
          kind: "json",
          fields: [...SESSION_LOOK_FIELDS.map((f) => ({ ...f, required: false })), { name: "position", type: "number" }],
        },
        returns: SESSION_TYPE_SHAPE,
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 404, error: "not_found", when: "no such type" },
          { status: 409, error: "duplicate", when: "another type has that name" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/scheduler/session-types/{id}",
        summary: "Removes a session type.",
        access: "trainingAdmin",
        token: true,
        notes: "Sessions started from it keep everything they took from it.",
        params: [{ name: "id", type: "string", required: true, note: "the type's id" }],
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "no such type" }],
      },
    ],
  },
  {
    id: "recordings",
    title: "Recordings",
    intro: `Async recordings. Anyone in the org signs in with Google at /record — the Harness Training Recorder — and, needing no role, types their name, and records their camera (with the microphone) and, if they choose, their screen, each as its own file. The browser keeps every stream locally and uploads it a chunk at a time while it records, retrying until each lands: on a deployment, straight to Cloud Storage on signed URLs, so no video passes through the app. The /api/record routes are what that page calls, as the signed-in account: a take is its recorder's, and nobody else may add to it. Everything else here is for Training Viewers to read and play, and for Training Administrators to delete. A recording is deleted ${RECORDING_RETENTION_DAYS} days after it is made, and is not listed meanwhile.`,
    endpoints: [
      {
        method: "GET",
        path: "/api/recordings",
        summary: "Lists recorded takes, a page at a time, the newest first.",
        access: "trainingViewer",
        token: true,
        notes: `A row per take, its streams rolled up: durationMs is the longest stream's, bytes the finished files', and status failed if any stream failed, else uploading or assembling while any is, else ready. stalled is a stream still uploading with no chunk for ${UPLOAD_STALLED_MS / 60_000} minutes: most likely the page was closed, and opening /record again on the same computer and browser, signed in as the same person, resumes it.`,
        query: listQuery(RECORDING_LIST.sorts, "who recorded it"),
        returns: `{ takes: ${RECORDING_TAKE_SHAPE}[], ${PAGE_FIELDS} }`,
      },
      {
        method: "GET",
        path: "/api/recordings/{takeId}",
        summary: "Reads one take with each of its streams.",
        access: "trainingViewer",
        token: true,
        notes: "offsetMs is when a stream started after the take's first, to line the files up.",
        params: [{ name: "takeId", type: "string", required: true, note: "the take's id" }],
        returns: `{ takeId, contributor, startedAt, tracks: ${RECORDING_TRACK_SHAPE}[] }`,
        errors: [{ status: 404, error: "not_found", when: "no such take" }],
      },
      {
        method: "DELETE",
        path: "/api/recordings/{takeId}",
        summary: "Deletes a take and every file of it.",
        access: "trainingAdmin",
        token: true,
        params: [{ name: "takeId", type: "string", required: true, note: "the take's id" }],
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "no such take" }],
      },
      {
        method: "GET",
        path: "/api/recordings/{takeId}/{kind}/file",
        summary: "Serves one finished stream of a take — the camera or the screen — as MP4 or WebM, or redirects to it.",
        access: "trainingViewer",
        token: true,
        notes:
          "Where recordings are kept in Cloud Storage, as on every deployment, it answers 302 to a signed URL good for 15 minutes, and the bucket honours Range; kept on disk, it serves the bytes itself and honours Range. Either way a video element plays and seeks it. download=1 serves it as an attachment named after who recorded it, when, and the stream.",
        params: [
          { name: "takeId", type: "string", required: true, note: "the take's id" },
          { name: "kind", type: `"camera" | "screen"`, required: true },
        ],
        query: [{ name: "download", type: `"1"`, note: "as an attachment rather than inline" }],
        returns: "302 to the file in the bucket; or the video as video/mp4 or video/webm, 206 for a range",
        errors: [
          { status: 404, error: "not_found", when: "no such stream, or it is not ready yet" },
          { status: 503, error: "signing_failed", when: "the download URL could not be signed; the reason is in the app's log" },
        ],
      },
      {
        method: "POST",
        path: "/api/record/tracks",
        summary: "Files one stream of a take before its chunks are uploaded.",
        access: "signedIn",
        token: true,
        notes:
          "Filed as the caller's. Idempotent: the browser sends it again after every reload, and a stream already filed is returned unchanged. upload says how its chunks go: direct to Cloud Storage on URLs from upload-urls, or app through the chunks route. Also deletes, after answering, any recordings past their retention.",
        body: {
          kind: "json",
          fields: [
            { name: "takeId", type: "string", required: true, note: "a UUID the browser makes for the take" },
            { name: "kind", type: `"camera" | "screen"`, required: true },
            { name: "mimeType", type: "string", required: true, note: "what MediaRecorder records: video/mp4 or video/webm, with codecs" },
            { name: "startedAt", type: "string", required: true, note: "ISO 8601" },
            { name: "offsetMs", type: "number", required: true, note: "when this stream started after the take's first; 0 to 60000" },
            {
              name: "contributor",
              type: "string",
              note: `the name the person recording gave; trimmed, at most ${RECORDING_LIMITS.contributor} characters`,
            },
          ],
        },
        returns: `${RECORDING_TRACK_SHAPE} & { upload: "direct" | "app" }`,
        errors: [
          { status: 400, error: "invalid", when: "a field is missing or malformed" },
          { status: 403, error: "not_yours", when: "the take is another account's" },
        ],
      },
      {
        method: "PUT",
        path: "/api/record/tracks/{takeId}/{kind}/chunks/{seq}",
        summary: "Uploads one chunk of a stream, as raw bytes, where recordings are kept on disk.",
        access: "signedIn",
        token: true,
        notes: `seq counts from 0 with no gaps. Sending a chunk again replaces it, so a retry after a lost response is safe. At most ${RECORDING_LIMITS.chunkBytes / (1024 * 1024)} MB.`,
        params: [
          { name: "takeId", type: "string", required: true },
          { name: "kind", type: `"camera" | "screen"`, required: true },
          { name: "seq", type: "number", required: true, note: `0 to ${RECORDING_LIMITS.chunks - 1}` },
        ],
        returns: "204 No Content",
        errors: [
          { status: 400, error: "invalid", when: "seq is not a whole number in range" },
          { status: 400, error: "empty", when: "the body is empty" },
          { status: 400, error: "truncated", when: "fewer bytes arrived than Content-Length declared; nothing is kept, so send it again" },
          { status: 404, error: "not_found", when: "no such stream of the caller's" },
          { status: 409, error: "finished", when: "the stream's file is already joined" },
          { status: 409, error: "direct_upload", when: "recordings are kept in Cloud Storage: chunks go to it on URLs from upload-urls" },
          { status: 413, error: "too_large", when: "the chunk is too big" },
        ],
      },
      {
        method: "POST",
        path: "/api/record/tracks/{takeId}/{kind}/upload-urls",
        summary: "Hands out signed URLs to upload chunks of a stream straight to Cloud Storage.",
        access: "signedIn",
        token: true,
        notes: `Each URL takes a PUT of the chunk's bytes, Content-Type application/octet-stream, for an hour. The browser asks for ${UPLOAD_URL_BATCH} at a time, ahead of the chunks, so one request covers about 50 seconds of a stream; it also marks the stream as still arriving, which is what keeps it from reading as stalled.`,
        params: [
          { name: "takeId", type: "string", required: true },
          { name: "kind", type: `"camera" | "screen"`, required: true },
        ],
        body: {
          kind: "json",
          fields: [{ name: "seqs", type: "number[]", required: true, note: `1 to ${UPLOAD_URL_BATCH} chunk sequence numbers` }],
        },
        returns: "{ urls: Record<seq, url> }",
        errors: [
          { status: 400, error: "invalid", when: "seqs is missing, empty, too long, or out of range" },
          { status: 404, error: "not_found", when: "no such stream of the caller's" },
          { status: 409, error: "finished", when: "the stream's file is already joined: every chunk is in" },
          { status: 409, error: "app_upload", when: "recordings are kept on disk: chunks go through the chunks route" },
          { status: 503, error: "signing_failed", when: "the URLs could not be signed; the reason is in the app's log and the audit row" },
        ],
      },
      {
        method: "GET",
        path: "/api/record/tracks/{takeId}/{kind}/file",
        summary: "Downloads one finished stream of the caller's own take.",
        access: "signedIn",
        token: true,
        notes:
          "What the recorder page offers once an upload is complete, so whoever recorded it keeps a copy. Served as an attachment named after who recorded it, when, and the stream: a 302 to a signed URL where recordings are kept in Cloud Storage, or the bytes from disk.",
        params: [
          { name: "takeId", type: "string", required: true },
          { name: "kind", type: `"camera" | "screen"`, required: true },
        ],
        returns: "302 to the file in the bucket; or the video as video/mp4 or video/webm",
        errors: [
          { status: 404, error: "not_found", when: "no such stream of the caller's, or it is not ready yet" },
          { status: 503, error: "signing_failed", when: "the download URL could not be signed; the reason is in the app's log" },
        ],
      },
      {
        method: "POST",
        path: "/api/record/tracks/{takeId}/{kind}/finish",
        summary: "Says a stream has ended, and starts joining its file once every chunk is in.",
        access: "signedIn",
        token: true,
        notes:
          "Answers missing with the chunks still to send (at most 1,000 at a time). Otherwise joins the file: in Cloud Storage by composing the chunks before answering, ready; on disk in the background, assembling until it is done. The browser keeps its own copy, and calls this again, until it hears ready.",
        params: [
          { name: "takeId", type: "string", required: true },
          { name: "kind", type: `"camera" | "screen"`, required: true },
        ],
        body: {
          kind: "json",
          fields: [
            {
              name: "chunks",
              type: "number",
              required: true,
              note: "how many chunks the stream has; 0 marks it failed, nothing having been saved",
            },
            { name: "durationMs", type: "number", required: true },
          ],
        },
        returns: `{ status: "missing", missing: number[] } | { status: "assembling" | "ready" | "failed" }`,
        errors: [
          { status: 400, error: "invalid", when: "a field is missing or malformed" },
          { status: 404, error: "not_found", when: "no such stream of the caller's" },
        ],
      },
    ],
  },
  {
    id: "video-feedback",
    title: "Video feedback",
    intro:
      "Smiley and confused faces on videos (rating up is the green smiley, down the orange confused face). Every player in the app — a Coach Canary concept's video, and each stream of a recorded take — has both faces over it, each with a comment button beside it. A rating is saved as it is pressed; the comment button pauses the video, and saving the comment saves the rating with it and plays on. Every press is its own row, so the same person can rate the same video more than once.",
    endpoints: [
      {
        method: "POST",
        path: "/api/video-feedback",
        summary: "Saves a smiley (up) or confused (down) rating on a video, where it was, and an optional comment.",
        access: "signedIn",
        token: true,
        notes: `A Coach Canary concept's video may be rated by anyone signed in; a recording's stream only by a ${ACCESS_LABELS.trainingAdmin}, who are the ones who can watch it. The video's name is saved with the feedback as it is now, and so is the version being watched, since the same moment falls at a different second in each: videoObject is null for feedback from before that was kept, and for a recording. A comment is trimmed, and a blank one is saved as none. A recording's feedback is deleted with the take.`,
        body: {
          kind: "json",
          fields: [
            {
              name: "video",
              type: `{ kind: "mimir_concept" | "recording", id: string, language?: "en" | "es", object?: string }`,
              required: true,
              note: "the concept's id, or the recording stream's id. For a concept, language and object name the version playing, as its GET returned them; left out, it is the English video as it is now",
            },
            { name: "rating", type: `"up" | "down"`, required: true },
            { name: "position", type: "number", required: true, note: "where the video was, in seconds from the start" },
            { name: "comment", type: "string", note: `up to ${VIDEO_FEEDBACK_LIMITS.comment} characters` },
          ],
        },
        returns: `{ feedback: ${VIDEO_FEEDBACK_SHAPE} }, with 201`,
        errors: [
          { status: 400, error: "invalid", when: "a field is missing or out of range" },
          { status: 403, error: "forbidden", when: "the video is a recording and the caller may not watch recordings" },
          { status: 404, error: "not_found", when: "no concept has that id or it has no video, or no recording stream has that id" },
        ],
      },
      {
        method: "GET",
        path: "/api/video-feedback",
        summary: "Lists feedback on videos, a page at a time, the newest first.",
        access: "videoFeedback",
        token: true,
        notes:
          "Each area reads its own videos' feedback: an Assessments Administrator Coach Canary's concepts (mimir_concept), a Training Administrator the async recordings (recording). Without kind it is everything the caller may read; naming a kind they may not read is 403. user is null once the account that gave it is deleted.",
        query: [
          ...listQuery(VIDEO_FEEDBACK_LIST.sorts, "the video's name, the comment, or the name or email of who gave it", "desc"),
          { name: "kind", type: `"mimir_concept" | "recording"`, note: "only feedback on that kind of video" },
          { name: "rating", type: `"up" | "down"`, note: "only smiley (up), or only confused (down)" },
          { name: "video", type: "string", note: "only feedback on the video with this id; read only alongside kind" },
        ],
        returns: `{ feedback: ${VIDEO_FEEDBACK_SHAPE}[], ${PAGE_FIELDS} }`,
      },
      {
        method: "GET",
        path: "/api/video-feedback/summary",
        summary:
          "Lists each concept on the Coach Canary map, and each video no longer on it that has feedback, with its counts of smiley and confused ratings, and of each that came with a comment, a page at a time, by name.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "Only Coach Canary concept videos are counted. A comment is a rating saved with words; the counts of ratings include them. accepted is how many comments an administrator has accepted and no regeneration has applied yet. label is the concept's name on the map, or the video's name when it was last rated for one no longer on it. inMap is whether the concept is on the map, and hasVideo whether it has a video there. translations lists the languages that video has been translated into. job is the concept's latest Coach Canary Studio video job, or null.",
        query: listQuery(VIDEO_FEEDBACK_SUMMARY_LIST.sorts, "the concept's name"),
        returns: `{ videos: { conceptId, label, inMap: boolean, hasVideo: boolean, translations: string[], up: number, upComments: number, down: number, downComments: number, accepted: number, job: { id, status, progress, error, createdAt, finishedAt } | null }[], ${PAGE_FIELDS} }`,
      },
      {
        method: "PATCH",
        path: "/api/video-feedback/{id}",
        summary: "Edits a comment's words, or accepts or ignores it.",
        access: "assessmentsAdmin",
        token: true,
        params: [{ name: "id", type: "string", required: true, note: "the feedback's id" }],
        notes:
          "Only a rating that came with a comment can be changed. Send comment, status, or both; the audit trail keeps the words before and after. A video with accepted comments is the one Coach Canary Feedback offers to regenerate. applied is set only by a regeneration that took the comment in, and cannot be sent.",
        body: {
          kind: "json",
          fields: [
            { name: "comment", type: "string", note: `1 to ${VIDEO_FEEDBACK_LIMITS.comment} characters, trimmed` },
            { name: "status", type: `"pending" | "accepted" | "ignored"` },
          ],
        },
        returns: `{ feedback: ${VIDEO_FEEDBACK_SHAPE} }`,
        errors: [
          { status: 400, error: "invalid", when: "neither field is sent, or one is blank or out of range" },
          { status: 404, error: "not_found", when: "no feedback has that id" },
          { status: 409, error: "no_comment", when: "the feedback is a rating with no comment" },
        ],
      },
    ],
  },
  {
    id: "logistics",
    title: "Logistics",
    endpoints: [
      {
        method: "GET",
        path: "/api/logistics/intake-forms/{form}",
        summary: "Reads one intake form, Pre-Bootcamp or Pre-Intermediate, as Logistics settings edits it.",
        access: "trainingAdmin",
        token: true,
        params: [INTAKE_FORM_PARAM],
        notes:
          "Until it is first saved this is the default form, with updatedAt null: each as the Google Form it replaces asked it: Pre-Bootcamp's introduction and six questions, Pre-Intermediate's introduction and five. Pre-Bootcamp's preferred-name and time zone questions are automatic: /intake asks everyone them first, so they are never in this form. A form has no title of its own; /intake heads it Bootcamp Registration or Intermediate Registration.",
        returns: `{ introduction: string, questions: ${INTAKE_QUESTION_SHAPE}[], updatedAt: string | null }`,
        errors: [{ status: 404, error: "not_found", when: "form is neither bootcamp nor intermediate" }],
      },
      {
        method: "PUT",
        path: "/api/logistics/intake-forms/{form}",
        summary: "Replaces one intake form's introduction and questions.",
        access: "trainingAdmin",
        token: true,
        params: [INTAKE_FORM_PARAM],
        notes:
          "Answers already saved keep the question ids they were given under; a question removed stops being asked. Pre-Bootcamp's preferred-name and time zone questions (ids preferred-name and timezone) are automatic: /intake always asks them first, and they cannot be edited or removed, so on Pre-Bootcamp any sent with those ids are dropped rather than saved.",
        body: { kind: "json", fields: INTAKE_FORM_FIELDS },
        returns: `{ introduction: string, questions: ${INTAKE_QUESTION_SHAPE}[], updatedAt: string }`,
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 404, error: "not_found", when: "form is neither bootcamp nor intermediate" },
        ],
      },
      {
        method: "GET",
        path: "/api/logistics/intake-responses",
        summary: "Lists each person's latest answers to one intake form, or to both, a page at a time, the most recently saved first.",
        access: "trainingAdmin",
        token: true,
        notes:
          "Someone who changed their answers is listed once, as they are now; with form all, once for each form they answered, form saying which. name is from HiBob, and null for an email no employee has.",
        query: [
          {
            name: "form",
            type: '"bootcamp" | "intermediate" | "all"',
            note: "the form, or all for both together; bootcamp, Pre-Bootcamp, if left out or anything else",
          },
          ...listQuery(INTAKE_RESPONSE_LIST.sorts, "the name, email or any answer"),
          {
            name: "question",
            type: "string",
            note: "with answer, only responses whose answer to this question id is, or for checkboxes includes, answer",
          },
          { name: "answer", type: "string", note: "with question; either alone is ignored" },
        ],
        returns: `{ form: "bootcamp" | "intermediate" | "all", responses: { id, form: "bootcamp" | "intermediate", email, name: string | null, answers: Record<string, string | string[]>, submittedAt }[], ${PAGE_FIELDS} }`,
      },
      {
        method: "GET",
        path: "/api/logistics/dietary",
        summary:
          "Counts the current cohort's dietary needs by item, critical and not, and lists who wrote in Other and who has yet to register.",
        access: "trainingViewer",
        token: true,
        notes:
          "Reads both forms, Pre-Bootcamp and Pre-Intermediate, as one list, since both groups are there at once, for the current cohort only (the active bootcamp's Cohort tab, Sales and Engineer tracks), and the test group's members while it is on: each person's latest response to either, and the stage they are in now, so a returning intermediate who has only answered bootcamp still counts. stage narrows everything to one group; anything but bootcamp or intermediate is everyone. counts.critical lists each checklist item someone marked Critical with how many did, the most first; counts.notCritical the same for items checked without Critical. Both are short, the checklist's own length, and not paged. criticalWriteIns lists who checked Other, marked it Critical and wrote in what it is; otherWriteIns who did so without Critical. Each is a page at a time under its own prefix. unregistered lists everyone in the current cohort who has sent neither form, and counts.notRegistered how many. Answers given before the checklist existed are not counted.",
        query: [
          { name: "stage", type: `"all" | "bootcamp" | "intermediate"`, note: "who to count; left out, everyone" },
          {
            name: "criticalOther.sort",
            type: `"name" | "email" | "stage"`,
            note: "the critical write-ins' sort, by name if left out; criticalOther.dir and criticalOther.page beside it",
          },
          {
            name: "other.sort",
            type: `"name" | "email" | "stage"`,
            note: "the other write-ins' sort, by name if left out; other.dir and other.page beside it",
          },
          { name: "q", type: "string", note: "narrows the not-registered list by name or email" },
          {
            name: "unregistered.sort",
            type: `"name" | "email" | "stage"`,
            note: "the not-registered list's sort; unregistered.dir and unregistered.page beside it",
          },
        ],
        returns: `{ stage: "all" | "bootcamp" | "intermediate", counts: { responded: number, withNeeds: number, withCritical: number, cohortSize: number, notRegistered: number, critical: { item: string, count: number }[], notCritical: { item: string, count: number }[] }, criticalWriteIns: { people: { email, name: string | null, stage: "bootcamp" | "intermediate", text: string }[], page: number, hasMore: boolean }, otherWriteIns: { people: { email, name: string | null, stage: "bootcamp" | "intermediate", text: string }[], page: number, hasMore: boolean }, unregistered: { people: { email, name: string | null, stage: "bootcamp" | "intermediate" }[], page: number, hasMore: boolean } }`,
      },
      {
        method: "GET",
        path: "/api/logistics/food-orders",
        summary: "Lists food orders, a page at a time, the soonest to arrive first.",
        access: "trainingViewer",
        token: true,
        query: listQuery(FOOD_ORDER_LIST.sorts, "the vendor, what is needed or the file name"),
        returns: `{ orders: ${FOOD_ORDER_SHAPE}[], ${PAGE_FIELDS} }`,
      },
      {
        method: "POST",
        path: "/api/logistics/food-orders",
        summary: "Adds a food order, with the vendor's PDF if one is sent.",
        access: "trainingAdmin",
        token: true,
        body: { kind: "multipart", fields: FOOD_ORDER_FIELDS },
        returns: `201 ${FOOD_ORDER_SHAPE}`,
        errors: FOOD_ORDER_FORM_ERRORS,
      },
      {
        method: "PATCH",
        path: "/api/logistics/food-orders/{id}",
        summary: "Changes a food order, and replaces or removes its PDF.",
        access: "trainingAdmin",
        token: true,
        notes: "Takes every field POST does, vendor and arrivesAt required. With no file the PDF is kept, unless removeFile is 1.",
        params: [{ name: "id", type: "string", required: true, note: "the order's id" }],
        body: {
          kind: "multipart",
          fields: [...FOOD_ORDER_FIELDS, { name: "removeFile", type: `"1"`, note: "with no file, removes the PDF the order has" }],
        },
        returns: FOOD_ORDER_SHAPE,
        errors: [...FOOD_ORDER_FORM_ERRORS, { status: 404, error: "not_found", when: "no such order" }],
      },
      {
        method: "DELETE",
        path: "/api/logistics/food-orders/{id}",
        summary: "Removes a food order and its PDF.",
        access: "trainingAdmin",
        token: true,
        params: [{ name: "id", type: "string", required: true, note: "the order's id" }],
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "no such order" }],
      },
      {
        method: "GET",
        path: "/api/logistics/food-orders/{id}/pdf",
        summary: "Serves a food order's PDF, to open in the browser.",
        access: "trainingViewer",
        token: true,
        params: [{ name: "id", type: "string", required: true, note: "the order's id" }],
        returns: "the PDF, as application/pdf",
        errors: [{ status: 404, error: "not_found", when: "no such order, or it has no PDF" }],
      },
      {
        method: "GET",
        path: "/api/logistics/guest-judges",
        summary: "Lists everyone who has been a guest judge, a row per cohort they judged, with the sessions they ran on it.",
        access: "trainingViewer",
        token: true,
        notes:
          "Two sources, side by side. source scheduler is a Scheduler bootcamp's guest judges, with person null: cohort is its first day, and sessions are the bootcamp's sessions with the judge on their staff, in schedule order, role lead on the one they led. source history is the guest speaker history, the cohorts kept outside the Scheduler, as POST /api/logistics/guest-speakers adds them: cohort is the first of the month, person is what DELETE /api/logistics/guest-speakers takes, bootcampId and status are null, sessions have no day or start, and role is teach, commentator, judge or speaker; email is null for someone no longer in HiBob. title is the employee list's now. Rows are always in month order, month being the first of cohort's month: sort cohort orders the months, newest first by default, and name or sessions orders people within each month. emptyCohorts lists the months set aside with POST /api/logistics/guest-speakers/cohorts that have no one in them yet, newest first. counts covers everyone, whatever the search.",
        query: listQuery(GUEST_JUDGE_LIST.sorts, "the name, email, title or a session's name"),
        returns: `{ judges: { id, email: string | null, fullName, title: string | null, cohort: string, month: string, source: "scheduler" | "history", person: string | null, bootcampId: string | null, status: "scheduled" | "active" | "complete" | null, sessions: { name, role: "lead" | "teach" | "commentator" | "judge" | "speaker" | null, track: ${TRACK_TYPE}, day: number | null, start: number | null }[] }[], ${PAGE_FIELDS}, counts: { judges: number, cohorts: number, prospects: number, prospectGroups: { sales: number, se: number } }, emptyCohorts: string[] }`,
      },
      {
        method: "GET",
        path: "/api/logistics/guest-judges/prospects",
        summary: "Lists the sales and sales engineering leaders who have never been a guest judge, a page at a time.",
        access: "trainingViewer",
        token: true,
        notes: `Read from the employee list as the last HiBob sync left it: anyone in ${GUEST_JUDGE_DEPARTMENTS.join(", ")} with at least one direct report, on no bootcamp's guest judges and not in the guest speaker history, by email. location is HiBob's work location and site its country. tenureMonths is the whole months since HiBob's start date, the first day of their current time at Harness, so a rehire counts from their return; sort tenure ascending is the newest first. syncedAt is when that sync ran.`,
        query: [
          ...listQuery(JUDGE_PROSPECT_LIST.sorts, "the name, email, title or location"),
          {
            name: "group",
            type: `"sales" | "se"`,
            note: "only Enterprise Sales and Corporate Sales, or only Sales Engineering, by HiBob department; anything else is every leader",
          },
        ],
        returns: `{ leaders: { email, fullName, title, department, reportsToName, location: string | null, site, startDate: string | null, tenureMonths: number | null }[], ${PAGE_FIELDS}, syncedAt: string | null }`,
      },
      {
        method: "POST",
        path: "/api/logistics/guest-judges/thank-you",
        summary:
          "Makes a one-slide Google Slides deck saying Thank You! over the guest judges' Slack photos, saves it as BootCamp Thank You in the shared Drive folder, and shares it with the caller.",
        access: "trainingAdmin",
        token: true,
        notes:
          "Takes no body. The judges are each person once, at their latest cohort, latest cohort first: a Scheduler bootcamp counts only once it is complete, a history cohort always, and at most 100 are looked up. Photos come from Slack by each judge's email; someone with no email or no custom Slack photo is left off the slide, and the photos shrink to fit everyone else. Each photo is a circle with a light blue ring, orange for someone who helped in two or more months, who also gets a 🔥2X badge. Google fetches the circles from the public, signed, 15-minute photo link on this app, so AUTH_URL must be its public origin. The deck is owned by the Google account connected for Google Meetings; a deck of the same name already in the folder is trashed first. That account needs the Slides and Drive scopes, so an account connected before they were asked for must be connected again.",
        returns: "201 { url: string, judges: number, withPhotos: number }, both counts being the people on the slide",
        errors: [
          { status: 404, error: "no_judges", when: "no guest judges are listed, or Slack has a photo for none of them" },
          {
            status: 409,
            error: "google_not_configured | google_not_connected | google_reconnect | slack_not_connected | no_email",
            when: "Google or Slack is not set up for it, or the Google account needs connecting again; message says which",
          },
          { status: 502, error: "failed", when: "Google or Slack refused or could not be reached; message has their answer" },
        ],
      },
      {
        method: "GET",
        path: "/api/logistics/guest-judges/thank-you/photo",
        summary: "A guest judge's Slack photo as a PNG circle with a coloured ring, for the thank-you slide.",
        access: "public",
        token: true,
        notes:
          "Made for Google Slides to fetch: the link comes from the thank-you slide's POST and is signed, good for 15 minutes, and only for a Slack or Gravatar image.",
        query: [
          { name: "src", type: "string", required: true, note: "the Slack image URL" },
          { name: "ring", type: `"blue" | "orange"`, required: true },
          { name: "exp", type: "number", required: true, note: "when the link expires, in milliseconds since 1970" },
          { name: "sig", type: "string", required: true, note: "the signature over the other three" },
        ],
        returns: "image/png",
        errors: [
          { status: 404, error: "not_found", when: "the signature is wrong, the link has expired or the image is gone" },
          { status: 502, error: "unavailable", when: "Slack could not be reached" },
        ],
      },
      {
        method: "POST",
        path: "/api/logistics/guest-speakers",
        summary: "Adds someone to the guest speaker history: a session they taught, commentated or judged at a month's cohort.",
        access: "trainingAdmin",
        token: true,
        notes:
          "For cohorts kept outside the Scheduler; a Scheduler bootcamp's judges are set in its bootcamp dialog. An entry already there is left as it is, and added is false. With an email the person drops off the leaders list.",
        body: {
          kind: "json",
          fields: [
            { name: "cohort", type: "string", required: true, note: "the cohort's month, YYYY-MM" },
            { name: "program", type: `"bootcamp" | "intermediate"`, required: true },
            {
              name: "session",
              type: "string",
              note: `up to ${GUEST_SPEAKER_LIMITS.session} characters; empty for someone on no particular session`,
            },
            { name: "role", type: `"teach" | "commentator" | "judge" | "speaker"`, required: true },
            { name: "fullName", type: "string", required: true, note: `up to ${GUEST_SPEAKER_LIMITS.name} characters` },
            { name: "email", type: "string | null", note: "their email, from the employee list; null or left out for someone not in it" },
          ],
        },
        returns: "201 { added: true }, or 200 { added: false }",
        errors: [{ status: 400, error: "invalid", when: "the body is not that shape" }],
      },
      {
        method: "POST",
        path: "/api/logistics/guest-speakers/cohorts",
        summary: "Sets a month aside for a cohort, so it lists as a space to fill in before anyone is down for it.",
        access: "trainingAdmin",
        token: true,
        notes:
          "A month already set aside is left as it is, and added is false. A month with guest speakers or a Scheduler bootcamp lists whether or not it is set aside.",
        body: { kind: "json", fields: [{ name: "cohort", type: "string", required: true, note: "the cohort's month, YYYY-MM" }] },
        returns: "201 { added: true }, or 200 { added: false }",
        errors: [{ status: 400, error: "invalid", when: "the body is not that shape" }],
      },
      {
        method: "DELETE",
        path: "/api/logistics/guest-speakers/cohorts",
        summary: "Takes a month off the cohorts set aside.",
        access: "trainingAdmin",
        token: true,
        notes: "Removes only the space: guest speakers already down for that month, and a Scheduler bootcamp in it, keep it listed.",
        query: [{ name: "cohort", type: "string", required: true, note: "the first of the month, YYYY-MM-DD, as emptyCohorts gives it" }],
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "that month is not set aside" }],
      },
      {
        method: "DELETE",
        path: "/api/logistics/guest-speakers",
        summary: "Removes everything the guest speaker history holds for one person at one cohort.",
        access: "trainingAdmin",
        token: true,
        query: [
          { name: "cohort", type: "string", required: true, note: "a history row's cohort, YYYY-MM-DD, the first of its month" },
          {
            name: "person",
            type: "string",
            required: true,
            note: "a history row's person: their email, or their lowercased name for someone with none",
          },
        ],
        returns: "{ removed: number }",
        errors: [{ status: 404, error: "not_found", when: "the history holds nothing for them at that cohort" }],
      },
      {
        method: "GET",
        path: "/api/intake",
        summary: "Reads the caller's own intake form, as /intake/registration shows it, with the answers they last saved.",
        access: "signedIn",
        token: true,
        notes:
          "The form is the one for the caller's stage of the current cohort (the active bootcamp's Cohort tab, Sales and Engineer tracks): bootcamp, headed Bootcamp Registration, for a bootcamp candidate, and intermediate, Intermediate Registration, for an intermediate one. answers is empty and savedAt null until they have saved any. savedAt is set only once they are registered for the next class of the form's stage (the active bootcamp, else the soonest scheduled; with neither, any answers saved count). Answers saved for an earlier class they did not attend are returned as a starting point with savedAt null, and carriedFrom names that form and when they were saved. On intermediate, someone who never answered it but answered bootcamp before starts from their bootcamp dietary answers, with carriedFrom form bootcamp. name is the first name of the preferred name they have chosen, which the preferred-name question starts from until they answer it; null if they have none, and the question then starts blank. On both forms, questions open with the automatic preferred-name and timezone questions, then the form's own, and an earlier answer saved as a full name starts from its first name. introduction opens with the line \"Bootcamp takes place from **8:00AM {first day}** to **12:00PM {last day}**.\" from the next bootcamp's dates (the active one, else the soonest scheduled) for bootcamp, or \"Intermediate takes place from ...\" from the next intermediate class's dates (the active bootcamp's if it holds one, else the soonest scheduled that does; it runs for its own number of days from the bootcamp's first day) for intermediate, then the introduction saved in Logistics settings; the times and days are wrapped in ** to show in bold. canDefer is true on both, and the page asks them to sign up or defer (POST /api/intake/defer) before it shows the questions. While the cohort test group is on (PUT /api/cohorts/test-group), a person in it gets the form for the stage they were given there; one given both picks with ?form=bootcamp or ?form=intermediate (bootcamp by default), and testForms lists the two. Their answers are marked as test answers and deleted when the group is turned off, and never change their name.",
        query: [
          {
            name: "form",
            type: "bootcamp | intermediate",
            note: "which form, for a test group member in both stages; ignored for anyone else",
          },
        ],
        returns: `{ form: "bootcamp" | "intermediate", heading, introduction: string, canDefer: boolean, questions: ${INTAKE_QUESTION_SHAPE}[], answers: Record<string, string | string[]>, savedAt: string | null, carriedFrom?: { form: "bootcamp" | "intermediate", savedAt }, name: string | null, testForms?: ("bootcamp" | "intermediate")[] }`,
        errors: [{ status: 404, error: "not_in_cohort", when: "the caller is not in the current cohort" }],
      },
      {
        method: "PUT",
        path: "/api/intake",
        summary: "Saves the caller's answers to their own intake form.",
        access: "signedIn",
        token: true,
        notes:
          "Saved under the caller's own email, to the form for their stage, as GET /api/intake reads it. Answers are checked against the form as it stands now: trimmed, blanks dropped, and any for a question not on it ignored. A test group member in both stages saves to the form named by ?form=. Saving again replaces their answers; the ones before are kept, but only the latest is listed or counted. The preferred-name question is optional: left blank, it changes nothing. The answer to it (while it is a short or paragraph answer), when given, must be a single first name with no spaces (letters, apostrophes, hyphens or dots). It is saved as the preferred name on their employee record, separate from their official first and last name, which is not changed; the app shows the preferred first name with their official last name, so Sam given by Samuel Rivera is saved as Sam and shown as Sam Rivera. That is their name wherever the app shows one: their employee record, as their reports' manager, judges, contacts, breakout groups, name cards, their account (which signing in with Google then keeps), and the names kept with comments, checklist items, transcripts, mentions they made and the guest speaker history. A mention of them keeps the name its text spells, and the audit trail keeps the name it recorded. Giving the first name their email gives clears a preferred name chosen before. The HiBob sync keeps the preferred name.",
        body: {
          kind: "json",
          fields: [
            {
              name: "answers",
              type: "Record<string, string | string[]>",
              required: true,
              note: `keyed by question id: an array for checkboxes, a string for the rest, each up to ${INTAKE_LIMITS.answer} characters. A choice, checkboxes or dropdown answer must be one of the options, except for one free-text answer where the question offers "Other"`,
            },
          ],
        },
        returns: '{ form: "bootcamp" | "intermediate", savedAt }',
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 404, error: "not_in_cohort", when: "the caller is not in the current cohort" },
          { status: 409, error: "no_questions", when: "their form has no questions yet, so there is nothing to answer" },
          { status: 400, error: "required", when: "a required question has no answer; questionId names it" },
          {
            status: 400,
            error: "not_an_option",
            when: "an answer is not one the question offers, or a single-answer question was given several; questionId names it",
          },
          {
            status: 400,
            error: "not_a_name",
            when: "the preferred-name answer is not a single first name, with no spaces; questionId names it",
          },
        ],
      },
      {
        method: "POST",
        path: "/api/intake/defer",
        summary: "Defers the caller from Pre-Bootcamp or Pre-Intermediate to the next class of their stage.",
        access: "signedIn",
        token: true,
        notes:
          "It is the Defer button on /intake/registration, after the caller confirms. Their track becomes Deferred, the same change as choosing it on the Employees page, which takes them off the Cohort tab and out of the form; it stays until an administrator sets the track back to automatic. The page then tells them to look out for a message about the next session. A test group member (see PUT /api/cohorts/test-group) is not deferred: nothing changes, and deferred is false. A test group member in both stages names the form with ?form=bootcamp. Audited as the track change, or, for a test group member, as a test defer.",
        query: [
          {
            name: "form",
            type: "bootcamp | intermediate",
            note: "which form, for a test group member in both stages; ignored for anyone else",
          },
        ],
        returns: "{ deferred: boolean }",
        errors: [{ status: 404, error: "not_in_cohort", when: "the caller is not in the current cohort" }],
      },
      {
        method: "POST",
        path: "/api/intake/attend",
        summary: "Registers the caller for the next class of their stage, as Yes, I will attend does before the form is filled in.",
        access: "signedIn",
        token: true,
        notes:
          "It is the Yes, I will attend button on /intake/registration. The caller is registered for the next Bootcamp or Intermediate class as saving the form (PUT /api/intake) registers them, so they count as having RSVP'd from then on: off the Undecided count and the reminders. Their answers are saved by PUT /api/intake as before. registered is false when no class is active or scheduled, when nothing is saved. A test group member's registration is the test group's. A test group member in both stages names the form with ?form=bootcamp.",
        query: [
          {
            name: "form",
            type: "bootcamp | intermediate",
            note: "which form, for a test group member in both stages; ignored for anyone else",
          },
        ],
        returns: '{ form: "bootcamp" | "intermediate", registered: boolean }',
        errors: [{ status: 404, error: "not_in_cohort", when: "the caller is not in the current cohort" }],
      },
    ],
  },
  {
    id: "daily-surveys",
    title: "Daily surveys",
    intro:
      "The survey each attendee fills in about one day of the bootcamp: a 1 to 5 rating and optional feedback for each session they were in, then a 1 to 5 rating of the day overall and one thing they would change. A survey is one stage's class on one employee track for one day, its SE track included, since they are the same people: Bootcamp Sales, Bootcamp Engineers, Intermediate Sales, Intermediate Engineers. Each person has at most one survey a day.",
    endpoints: [
      {
        method: "GET",
        path: "/api/scheduler/bootcamps/{id}/surveys",
        summary: "Lists the days of a bootcamp that have been sent a survey, as the scheduler's Assign Surveys buttons read them.",
        access: "scheduleReader",
        token: true,
        notes:
          "One row per stage and day with a survey, at most two stages of thirty days: audiences says which surveys that day has (a class's button sends sales and engineer, an SE track's engineer alone, so a track-day reads as sent once every audience it teaches has one), assigned how many people were sent one, and answered how many have answered.",
        params: [BOOTCAMP_ID],
        returns: `{ days: ${SURVEY_DAY_SHAPE}[] }`,
        errors: [{ status: 404, error: "not_found", when: "no such bootcamp" }],
      },
      {
        method: "POST",
        path: "/api/scheduler/bootcamps/{id}/surveys",
        summary: "Sends one track-day's surveys to everyone that track teaches.",
        access: "scheduleEditor",
        token: true,
        notes: `On a class (btc, int) it sends the sales and the engineer survey; on an SE track (btc_se, int_se), the engineer survey. Each asks about every session that day on the class and its SE track that is taught to its audience, in start order, leaving out unstructured ones; the sessions are copied in when the survey is first made, and a later change to the schedule does not reach it. A survey already made for that day is reused, and anyone already sent it is not sent it again, so repeating the call sends only to people who have joined the class since. A survey with no sessions to ask about is made but sent to no one. Each goes to at most ${SURVEY_LIMITS.people} people; hasMore says there were more. Attendees are the class's current candidates, as the scheduler's class lists count them. When the call makes a survey and sends it to someone, it announces the day in the class's cohort channel with a link to /intake: sales-<stage>-<mon>-<yyyy> for a class, which holds its Engineers too, se-<stage>-<mon>-<yyyy> for an SE track, with the test group's suffix while it is on. slack is null when nothing was announced; otherwise its status is posted, dry_run (the Slack sync is not live, and nothing is posted), no_channel (the sync has not made the channel), not_connected (no Slack token) or failed (with Slack's error). The surveys are sent whatever happens in Slack.`,
        params: [BOOTCAMP_ID],
        body: {
          kind: "json",
          fields: [
            { name: "track", type: TRACK_TYPE, required: true, note: "the track whose button was pressed" },
            { name: "day", type: "integer", required: true, note: "from 1, a day the track runs at this bootcamp" },
          ],
        },
        returns: `{ surveys: { id, audience: "sales" | "engineer", sessions: number, created: boolean, sent: number, hasMore: boolean }[], slack: { channel, status: "posted" | "dry_run" | "no_channel" | "not_connected" | "failed", error? } | null, days: ${SURVEY_DAY_SHAPE}[] }`,
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 404, error: "not_found", when: "no such bootcamp" },
          { status: 404, error: "no_such_day", when: "the track does not run that many days at this bootcamp" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/scheduler/bootcamps/{id}/surveys",
        summary: "Unassigns one track-day's surveys, keeping every answer given.",
        access: "scheduleEditor",
        token: true,
        notes:
          "The day's surveys disappear from attendees' forms and from the scheduler's sent days, and their answers stay on Survey Results. Sending the day again with POST brings the surveys back with the day's sessions as they now stand: a person's answer to a session still on the day is kept and shown again, and an answer to a session no longer there is deleted (a person left with no answer to any session is reset as unanswered). unassigned is how many surveys this call took back; repeating the call returns 0.",
        params: [BOOTCAMP_ID],
        body: {
          kind: "json",
          fields: [
            { name: "track", type: TRACK_TYPE, required: true, note: "the track whose button was pressed" },
            { name: "day", type: "integer", required: true, note: "from 1, a day the track runs at this bootcamp" },
          ],
        },
        returns: `{ unassigned: number, days: ${SURVEY_DAY_SHAPE}[] }`,
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 404, error: "not_found", when: "no such bootcamp" },
        ],
      },
      {
        method: "GET",
        path: "/api/me/forms",
        summary:
          "Lists everything the caller has been asked to fill in, as /intake shows it: their registration form, their daily surveys, a bootcamp's or an event's, and the superlatives of their Bootcamp or an event they are on the roster of.",
        access: "signedIn",
        token: true,
        notes: `The ones still to answer come first: the registration form, then surveys by day, then superlatives. Those answered follow, most recently answered first. The registration form is listed only for someone in the current cohort (see GET /api/intake) whose form has questions; a test group member in both stages has both. At most ${PAGE_SIZE} surveys are listed.`,
        returns: '{ forms: { kind: "registration" | "survey" | "superlatives", id, title, detail, href, completedAt: string | null }[] }',
      },
      {
        method: "GET",
        path: "/api/surveys/{id}",
        summary: "Reads one of the caller's own daily surveys, with the answers they last saved.",
        access: "signedIn",
        token: true,
        notes:
          'id is the caller\'s copy of the survey, as GET /api/me/forms lists it. answers is null until they have answered. A bootcamp\'s survey has a stage and an audience; an event\'s has neither, and is for one day of one of its tracks. context names it: the stage ("Bootcamp"), or the event and its track ("Kickoff 2027 · Partners"). date is the day it is about.',
        params: [{ name: "id", type: "string", required: true, note: "the caller's survey" }],
        returns: `${MY_SURVEY_SHAPE}`,
        errors: [{ status: 404, error: "not_found", when: "no such survey, or it was not sent to the caller" }],
      },
      {
        method: "PUT",
        path: "/api/surveys/{id}",
        summary: "Saves the caller's answers to one of their own daily surveys.",
        access: "signedIn",
        token: true,
        notes:
          "Every session the survey asks about needs a rating; feedback and dayChange are trimmed and may be empty. Saving again replaces the answers given before.",
        params: [{ name: "id", type: "string", required: true, note: "the caller's survey" }],
        body: {
          kind: "json",
          fields: [
            {
              name: "sessions",
              type: "Record<string, { rating: number, feedback?: string }>",
              required: true,
              note: `keyed by session id, one for each session the survey asks about: rating a whole number from 1 (poor) to 5 (excellent), feedback up to ${SURVEY_LIMITS.answer} characters`,
            },
            { name: "dayRating", type: "integer", required: true, note: "the day overall, from 1 to 5" },
            {
              name: "dayChange",
              type: "string",
              note: `one thing they would change about the day, up to ${SURVEY_LIMITS.answer} characters`,
            },
          ],
        },
        returns: `${MY_SURVEY_SHAPE}`,
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape, or a rating is not 1 to 5" },
          { status: 400, error: "required", when: "a session the survey asks about has no rating; sessionId names it" },
          { status: 400, error: "unknown_session", when: "an answer is for a session the survey does not ask about; sessionId names it" },
          { status: 404, error: "not_found", when: "no such survey, or it was not sent to the caller" },
        ],
      },
      {
        method: "GET",
        path: "/api/survey-results",
        summary: "Lists the daily surveys anyone has answered, as Survey Results shows them, a page at a time.",
        access: "trainingViewer",
        token: true,
        notes:
          "A survey is listed once it has at least one response. average is the mean of the day-overall ratings; Survey Results shows it to one decimal place. date is the day the survey is about. Sorting by date puts the latest day first by default. today=1 keeps only the survey about today (UTC).",
        query: listQuery(SURVEY_RESULT_LIST.sorts, 'the bootcamp\'s month and the group, as in "November 2026 Bootcamp Sales"', "desc"),
        returns: `{ surveys: ${SURVEY_CARD_SHAPE}[], ${PAGE_FIELDS} }`,
      },
      {
        method: "GET",
        path: "/api/survey-results/{id}",
        summary: "Reads one daily survey's results: how each session was rated, and its responses a page at a time.",
        access: "trainingViewer",
        token: true,
        notes:
          'A bootcamp\'s survey takes the access shown; an event\'s takes View on that event instead (GET /api/events/{id}/survey-results lists them). title and group name it: "November 2026 Bootcamp Sales, Day 2" and "Bootcamp Sales", or "Kickoff 2027 · Partners, Day 2" and "Kickoff 2027 · Partners". survey.sessions are the sessions it asks about, each with its leader\'s name when it had one as the survey was assigned, its mean rating, how many rated it, how many left feedback on it, breakdown (how many rated it 1, 2, 3, 4 and 5), and summary, Claude\'s summary of it from the last POST /api/survey-results/{id}/summary (null before one). responses are the people who have answered, with every answer they gave.',
        params: [{ name: "id", type: "string", required: true, note: "the survey's id, as GET /api/survey-results lists it" }],
        query: listQuery(SURVEY_RESPONSE_LIST.sorts, "the name or email", "desc"),
        returns: `{ survey: ${SURVEY_RESULT_SHAPE}, responses: { id, email, fullName, submittedAt, dayRating: number, dayChange, sessions: Record<string, { rating: number, feedback }> }[], ${PAGE_FIELDS} }`,
        errors: [{ status: 404, error: "not_found", when: "no such survey" }],
      },
      {
        method: "GET",
        path: "/api/survey-results/{id}/sessions/{sessionId}/comments",
        summary:
          "Lists the comments left on one session of a daily survey, with who left each, as Survey Results' session accordion shows them.",
        access: "trainingViewer",
        token: true,
        notes: `An event's survey takes View on that event instead. Only answers with feedback are listed, the lowest ratings first, then by name. At most ${PAGE_SIZE} are returned; hasMore says there were more. A session the survey does not ask about has no comments.`,
        params: [
          { name: "id", type: "string", required: true, note: "the survey's id, as GET /api/survey-results lists it" },
          { name: "sessionId", type: "string", required: true, note: "one of survey.sessions' ids" },
        ],
        returns: "{ comments: { id, email, fullName, rating: number, feedback, submittedAt }[], hasMore: boolean }",
        errors: [{ status: 404, error: "not_found", when: "no such survey" }],
      },
      {
        method: "POST",
        path: "/api/survey-results/{id}/summary",
        summary: "Generate AI Summary: asks Claude to summarize each session of a daily survey, and keeps the summaries on it.",
        access: "trainingAdmin",
        token: true,
        notes:
          "An event's survey takes Edit on that event instead. Each session anyone has rated gets two to four sentences on how it was received and what its feedback says. Claude is sent each session's name, leader, ratings and feedback; no attendee's name or email. The summaries replace those from before, except that a session Claude leaves blank keeps its old one. Takes up to about two minutes.",
        params: [{ name: "id", type: "string", required: true, note: "the survey's id, as GET /api/survey-results lists it" }],
        returns: "{ summaries: Record<string, string>, summarizedAt: string }",
        errors: [
          { status: 400, error: "no_responses", when: "no one has answered the survey" },
          { status: 404, error: "not_found", when: "no such survey" },
          { status: 502, error: "upstream", when: "Claude failed or declined" },
          { status: 503, error: "unconfigured", when: "no ANTHROPIC_API_KEY is set on this deployment" },
        ],
      },
    ],
  },
  {
    id: "superlatives",
    title: "Bootcamp superlatives",
    intro: `The survey a Bootcamp's whole class, Sales and Engineers together, fills in once: for each superlative on the standing list ("Most likely to…"), one classmate, never themselves. Training Administrators edit the standing list on the Superlatives tab of the active bootcamp or of any event, and it is sent from that tab; it is answered at /intake beside the daily surveys, and its votes are counted on Survey Results. A Bootcamp has at most one. Sending it copies the list and the class in, so a later change to either does not reach a survey already out.`,
    endpoints: [
      {
        method: "GET",
        path: "/api/logistics/superlatives",
        summary: "Reads the standing list of superlatives.",
        access: "signedIn",
        token: true,
        notes: "superlatives are in the order the survey asks them. updatedAt is null before the list has been saved, when it is empty.",
        returns: SUPERLATIVE_LIST_SHAPE,
      },
      {
        method: "PUT",
        path: "/api/logistics/superlatives",
        summary: "Replaces the standing list of superlatives.",
        access: "trainingAdmin",
        token: true,
        notes:
          "The list given is the whole list, in order. A superlative keeps its id; one without an id, or repeating another's, is given a new one. A survey already sent keeps the list it was sent with.",
        body: {
          kind: "json",
          fields: [
            {
              name: "superlatives",
              type: "{ id?: string, title: string }[]",
              required: true,
              note: `at most ${SUPERLATIVE_LIMITS.superlatives}, each title trimmed and 1 to ${SUPERLATIVE_LIMITS.title} characters`,
            },
          ],
        },
        returns: SUPERLATIVE_LIST_SHAPE,
        errors: [{ status: 400, error: "invalid", when: "the body is not that shape" }],
      },
      {
        method: "GET",
        path: "/api/scheduler/bootcamps/{id}/superlatives",
        summary: "Says whether a Bootcamp's superlatives are out, as its Superlatives tab's Send Superlatives button reads it.",
        access: "scheduleReader",
        token: true,
        notes:
          "status is null while they are not out: never sent, or unassigned. Otherwise assigned is how many people were sent them, and answered how many have voted.",
        params: [BOOTCAMP_ID],
        returns: `{ status: ${SUPERLATIVE_STATUS_SHAPE} }`,
        errors: [{ status: 404, error: "not_found", when: "no such bootcamp" }],
      },
      {
        method: "POST",
        path: "/api/scheduler/bootcamps/{id}/superlatives",
        summary: "Sends a Bootcamp's superlatives survey to its whole class.",
        access: "scheduleEditor",
        token: true,
        notes: `It asks the standing list, of the Bootcamp class's current candidates on the Sales and Engineer tracks, as the scheduler's class lists count them, at most ${SURVEY_LIMITS.people} of them; hasMore says there were more. Once out, repeating the call sends it to anyone who has joined the class since, and they can be voted for too; the list stays as it was sent. A survey that was unassigned is brought back with the list and the class as they now stand: each vote for a superlative and classmate still on it is kept, and someone left short of a vote is asked again. When the call makes or brings back the survey and sends it to someone, it announces it in the class's sales-bootcamp-<mon>-<yyyy> channel, which holds its Engineers too, with a link to /intake; slack is as for POST /api/scheduler/bootcamps/{id}/surveys.`,
        params: [BOOTCAMP_ID],
        returns: `{ survey: { id, created: boolean, sent: number, hasMore: boolean, superlatives: number }, slack: { channel, status: "posted" | "dry_run" | "no_channel" | "not_connected" | "failed", error? } | null, status: ${SUPERLATIVE_STATUS_SHAPE} }`,
        errors: [
          { status: 404, error: "not_found", when: "no such bootcamp" },
          { status: 409, error: "no_superlatives", when: "the standing list is empty" },
          { status: 409, error: "no_class", when: "the Bootcamp class has fewer than two people, so no one to vote for" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/scheduler/bootcamps/{id}/superlatives",
        summary: "Unassigns a Bootcamp's superlatives survey, keeping every vote given.",
        access: "scheduleEditor",
        token: true,
        notes:
          "The survey disappears from the class's forms, and its votes stay on Survey Results. unassigned is 1 when this call took it back, 0 when it was not out.",
        params: [BOOTCAMP_ID],
        returns: `{ unassigned: number, status: ${SUPERLATIVE_STATUS_SHAPE} }`,
        errors: [{ status: 404, error: "not_found", when: "no such bootcamp" }],
      },
      {
        method: "GET",
        path: "/api/superlatives/{id}",
        summary: "Reads the caller's own superlatives survey, with the votes they last saved.",
        access: "signedIn",
        token: true,
        notes:
          "id is the caller's copy of the survey, as GET /api/me/forms lists it. ballot is the class but the caller, by name. votes are keyed by superlative id, each the email of the classmate chosen; null until they have voted.",
        params: [{ name: "id", type: "string", required: true, note: "the caller's survey" }],
        returns: MY_SUPERLATIVES_SHAPE,
        errors: [{ status: 404, error: "not_found", when: "no such survey, it was not sent to the caller, or it is unassigned" }],
      },
      {
        method: "PUT",
        path: "/api/superlatives/{id}",
        summary: "Saves the caller's votes on their own superlatives survey.",
        access: "signedIn",
        token: true,
        notes: "Every superlative needs a vote, for a classmate on the ballot. Saving again replaces the votes given before.",
        params: [{ name: "id", type: "string", required: true, note: "the caller's survey" }],
        body: {
          kind: "json",
          fields: [
            {
              name: "votes",
              type: "Record<string, string>",
              required: true,
              note: "keyed by superlative id, one for each superlative the survey asks: the email of the classmate chosen",
            },
          ],
        },
        returns: MY_SUPERLATIVES_SHAPE,
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 400, error: "required", when: "a superlative has no vote; superlativeId names it" },
          { status: 400, error: "self_vote", when: "the caller voted for themselves; superlativeId names it" },
          { status: 400, error: "not_a_nominee", when: "the classmate chosen is not in the class; superlativeId names it" },
          {
            status: 400,
            error: "unknown_superlative",
            when: "a vote is for a superlative the survey does not ask; superlativeId names it",
          },
          { status: 404, error: "not_found", when: "no such survey, it was not sent to the caller, or it is unassigned" },
        ],
      },
      {
        method: "GET",
        path: "/api/survey-results/superlatives",
        summary: "Lists the Bootcamp superlatives surveys anyone has voted on, as Survey Results shows them.",
        access: "trainingViewer",
        token: true,
        notes: `The latest Bootcamp first, at most ${PAGE_SIZE}. superlatives is how many it asks, assigned how many people were sent it, and responses how many have voted.`,
        returns: "{ surveys: { id, bootcampId, startDate, superlatives: number, assigned: number, responses: number }[] }",
      },
      {
        method: "GET",
        path: "/api/survey-results/superlatives/{id}",
        summary: "Reads one superlatives survey's results, a Bootcamp's or an event's: the votes on each superlative.",
        access: "trainingViewer",
        token: true,
        notes:
          'An event\'s takes View on that event instead. Exactly one of bootcampId and eventId is set; title names it ("November 2026 Bootcamp Superlatives", or "Kickoff 2027 Superlatives"). superlatives are in the order the survey asks them, each with votes (how many voted on it) and standings: everyone voted for, the most votes first, then by name. Only the votes of people who have submitted count. unassigned says it is hidden from the class now.',
        params: [{ name: "id", type: "string", required: true, note: "the survey's id, as GET /api/survey-results/superlatives lists it" }],
        returns:
          "{ survey: { id, bootcampId: string | null, eventId: string | null, startDate, title, assigned: number, responses: number, unassigned: boolean, superlatives: { id, title, votes: number, standings: { email, fullName, votes: number }[] }[] } }",
        errors: [{ status: 404, error: "not_found", when: "no such survey" }],
      },
    ],
  },
  {
    id: "evals-scoring",
    title: "eVals scoring",
    intro:
      "Scoring attendees on the active assessments during the active bootcamp. Each attendee has one submission per assessment per bootcamp: anyone who can score may revise it, and whoever saves it last owns it. Undecided and deferred people are not in the training and never appear.",
    endpoints: [
      {
        method: "GET",
        path: "/api/evals/scoring",
        summary: "Lists one stage's active assessments, a page at a time, and the bootcamp they would be scored at.",
        access: "evalsReader",
        token: true,
        notes:
          "bootcamp is the active one, or null when none is, or, for intermediate, when the active one holds no intermediate class; nothing can be scored then.",
        query: [{ name: "stage", type: `"bootcamp" | "intermediate"`, required: true }, ...listQuery(ASSESSMENT_LIST.sorts, "the name")],
        returns: `{ stage, bootcamp: { id, startDate, btcDays, intDays, btcStartDay, intStartDay } | null, assessments: { id, name, stage, audience, active: true, updatedAt, criteria: number, submissions: number }[], ${PAGE_FIELDS} }`,
        errors: [{ status: 400, error: "invalid", when: "stage is missing or not one of those" }],
      },
      {
        method: "GET",
        path: "/api/evals/scoring/{assessmentId}",
        summary: "Lists the attendees one active assessment applies to, a page at a time, with their scores at the active bootcamp.",
        access: "evalsReader",
        token: true,
        notes:
          "An attendee is a current candidate (see GET /api/evals/current-cohort) in the assessment's stage on the sales or engineer track, as its audience takes in. averageScore is to one decimal place, and null if they are not scored at the active bootcamp. needsRescoring is true for one scored before a criterion was added. attendees and scored count everyone it applies to, whatever the search or mine. mine counts those in the caller's own groups in the active bootcamp's breakouts whose assessmentId is this assessment, as the schedule's Breakout Assignments tab sets it. rooms are the rooms the caller is given in those same breakouts, in the order they happen; one without a room for them is left out. start is minutes after midnight.",
        params: [{ name: "assessmentId", type: "string", required: true, note: "UUID" }],
        query: [
          ...listQuery(ASSESSMENT_ATTENDEE_LIST.sorts, "the name, email or title"),
          { name: "mine", type: `"1"`, note: "only the attendees the caller is assigned in a breakout, as mine counts them" },
        ],
        returns: `{ assessment: { id, name, stage, audience }, bootcamp: { id, startDate, btcDays, intDays, btcStartDay, intStartDay } | null, attendees: number, scored: number, mine: number, rooms: { roomName, sessionName, track, day, start }[], people: { id, email, fullName, title, track: "sales" | "engineer", averageScore: number | null, needsRescoring: boolean }[], ${PAGE_FIELDS} }`,
        errors: [
          { status: 400, error: "invalid", when: "mine is anything but 1" },
          { status: 404, error: "not_found", when: "assessmentId is not a UUID, or no such active assessment" },
        ],
      },
      {
        method: "GET",
        path: "/api/evals/scoring/{assessmentId}/{employeeId}",
        summary: "Reads one attendee's scoring form: the criteria still asked, and their submission at the active bootcamp.",
        access: "evalsReader",
        token: true,
        notes:
          "submission is null until someone scores them. Its scores are keyed by criterion id; a criterion added since has none. ownerName is whoever saved it last. Send its updatedAt as revises when saving. people is whom a comment can tag: anyone who can use eVals, and the active bootcamp's guest judges; it is empty with no bootcamp. transcripts holds every recording anyone filed of this attendee on this assessment at the active bootcamp, oldest first, whether or not the submission has been saved; it is empty with no bootcamp.",
        params: [
          { name: "assessmentId", type: "string", required: true, note: "UUID" },
          { name: "employeeId", type: "string", required: true, note: "the employee's HiBob id" },
        ],
        returns: `{ assessment: { id, name, stage, audience }, criteria: { id, name, description }[], attendee: { id, email, fullName, title, track }, submission: { id, averageScore, positiveFeedback, constructiveFeedback, ownerId, ownerName, updatedAt, scores: Record<string, { score, comment, mentions: { email, fullName }[] }> } | null, people: { email, fullName }[], transcripts: { id, recordingId, recordedAt, durationMs, recordedByName: string | null, text }[], bootcamp: { id, startDate, btcDays, intDays, btcStartDay, intStartDay } | null }`,
        errors: [{ status: 404, error: "not_found", when: "no such active assessment, or the attendee is not one it applies to" }],
      },
      {
        method: "POST",
        path: "/api/evals/scoring/{assessmentId}/{employeeId}/transcripts",
        summary:
          "Transcribes one recording made while scoring an attendee, and files the transcript with their assessment at the active bootcamp.",
        access: "scorer",
        token: true,
        notes: `Deepgram's nova-3 model, with punctuation, number formatting and a blank line between paragraphs; when more than one voice is heard, each change of speaker starts a paragraph with "Speaker 1:", "Speaker 2:" and so on. text is empty when nothing was heard. The audio is passed through and not kept. Sending the same recordingId again returns the transcript already filed, with 200, without transcribing it again. Up to ${PAGE_SIZE} are kept per attendee per assessment per bootcamp.`,
        params: [
          { name: "assessmentId", type: "string", required: true, note: "UUID" },
          { name: "employeeId", type: "string", required: true, note: "the employee's HiBob id" },
        ],
        body: {
          kind: "multipart",
          fields: [
            {
              name: "audio",
              type: "file",
              required: true,
              note: "a recording in any container Deepgram reads (webm, ogg, mp4, wav, mp3…); 25 MiB at most",
            },
            { name: "recordingId", type: "string", required: true, note: "UUID; names the recording, so a retry is not filed twice" },
            { name: "recordedAt", type: "number", required: true, note: "when it started, in milliseconds since the epoch" },
            { name: "durationMs", type: "number", required: true, note: "how long it is, in milliseconds" },
          ],
        },
        returns:
          "{ id, recordingId, recordedAt, durationMs, recordedByName: string | null, text } — 201 when filed, 200 when it already was",
        errors: [
          { status: 400, error: "invalid", when: "the body is not form data, or a field is missing or not that shape" },
          { status: 400, error: "empty", when: "the audio file is empty" },
          {
            status: 404,
            error: "not_found",
            when: "assessmentId is not a UUID, no such active assessment, or the attendee is not one it applies to",
          },
          {
            status: 409,
            error: "no_bootcamp",
            when: "no bootcamp is active, or for intermediate, the active one holds no intermediate class",
          },
          { status: 409, error: "too_many", when: `${PAGE_SIZE} transcripts are already filed for them` },
          { status: 409, error: "conflict", when: "that recordingId is filed for another attendee, assessment or bootcamp" },
          { status: 413, error: "too_large", when: "the audio file is over 25 MiB" },
          { status: 502, error: "upstream", when: "Deepgram refused the request or could not be reached" },
          { status: 503, error: "unconfigured", when: "no DEEPGRAM_API_KEY is set on this deployment" },
        ],
      },
      {
        method: "POST",
        path: "/api/evals/scoring/{assessmentId}/{employeeId}/transcripts/{transcriptId}/review",
        summary: "Asks Claude to read one filed transcript against the assessment's criteria, and returns a short note for each.",
        access: "scorer",
        token: true,
        notes:
          "Claude Opus 5.5 is sent the assessment's name, the attendee's name, every criterion still asked with its description, and the transcript; it is told not to score. Nothing is saved: the scoring form appends each summary on a new line of that criterion's comment, and positiveFeedback and constructiveFeedback the same way to the overall feedback boxes, and the judge saves the form as usual. comments follows the order of the criteria, one per criterion at most; a criterion Claude wrote nothing for has none. Takes up to two minutes.",
        params: [
          { name: "assessmentId", type: "string", required: true, note: "UUID" },
          { name: "employeeId", type: "string", required: true, note: "the employee's HiBob id" },
          {
            name: "transcriptId",
            type: "string",
            required: true,
            note: "UUID; the id of a transcript filed for them, not its recordingId",
          },
        ],
        returns: "{ comments: { criterionId, summary }[], positiveFeedback: string, constructiveFeedback: string }",
        errors: [
          {
            status: 404,
            error: "not_found",
            when: "an id is not that shape, no such active assessment, the attendee is not one it applies to, or no such transcript is filed for them at the active bootcamp",
          },
          {
            status: 409,
            error: "no_bootcamp",
            when: "no bootcamp is active, or for intermediate, the active one holds no intermediate class",
          },
          { status: 409, error: "empty", when: "the transcript has no text: nothing was heard" },
          { status: 409, error: "no_criteria", when: "the assessment asks no criteria" },
          { status: 422, error: "refused", when: "Claude declined to review it" },
          { status: 502, error: "upstream", when: "Claude could not be reached, ran out of time, or answered with something unreadable" },
          { status: 503, error: "unconfigured", when: "no ANTHROPIC_API_KEY is set on this deployment" },
        ],
      },
      {
        method: "PUT",
        path: "/api/evals/scoring/{assessmentId}/{employeeId}",
        summary: "Saves one attendee's submission at the active bootcamp, making the caller its owner.",
        access: "scorer",
        token: true,
        notes:
          'Every criterion still asked needs a whole score from 1 to 4; comments are optional. averageScore is their mean to one decimal place. Rounded to a whole number, an average of 1 or 2 requires constructiveFeedback and an average of 4 requires positiveFeedback. A revision replaces the scores, dropping any for criteria since retired. A comment\'s mentions tag people with "@"; a revision keeps a tag still listed as it was made and drops one no longer listed. The feedback cannot tag anyone.',
        params: [
          { name: "assessmentId", type: "string", required: true, note: "UUID" },
          { name: "employeeId", type: "string", required: true, note: "the employee's HiBob id" },
        ],
        body: {
          kind: "json",
          fields: [
            {
              name: "scores",
              type: "{ criterionId: string, score: 1 | 2 | 3 | 4, comment?: string, mentions?: string[] }[]",
              required: true,
              note: `one per criterion still asked; a comment up to ${EVALS_ASSESSMENT_LIMITS.comment} characters, tagging up to ${SCHEDULE_LIMITS.mentions} people by email`,
            },
            { name: "positiveFeedback", type: "string", note: `up to ${EVALS_ASSESSMENT_LIMITS.feedback} characters` },
            { name: "constructiveFeedback", type: "string", note: `up to ${EVALS_ASSESSMENT_LIMITS.feedback} characters` },
            {
              name: "revises",
              type: "ISO 8601 string | null",
              required: true,
              note: "the updatedAt of the submission being revised, or null for the first",
            },
          ],
        },
        returns: "{ id, attendeeEmail, assessmentName, averageScore, updatedAt }",
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape, or the scores are not exactly the criteria still asked" },
          { status: 400, error: "feedback_required", when: "the average requires feedback that is empty" },
          { status: 400, error: "not_scorer", when: "a mention can neither use eVals nor judge the active bootcamp; email names it" },
          { status: 404, error: "not_found", when: "no such active assessment, or the attendee is not one it applies to" },
          {
            status: 409,
            error: "no_bootcamp",
            when: "no bootcamp is active, or for intermediate, the active one holds no intermediate class",
          },
          { status: 409, error: "conflict", when: "someone else saved it since revises, or saved the first one first" },
        ],
      },
      {
        method: "GET",
        path: "/api/evals/scoring/{assessmentId}/{employeeId}/group",
        summary: "Lists everyone evaluated with this attendee in a breakout scored on this assessment.",
        access: "evalsReader",
        token: true,
        notes:
          "The caller's group with them if they have one, or else the group they are in with another instructor, attendee included, by name, at most 100. Empty for someone in no group, or with no active bootcamp.",
        params: [
          { name: "assessmentId", type: "uuid", required: true },
          { name: "employeeId", type: "string", required: true },
        ],
        returns: "{ people: { id, fullName }[] }",
        errors: [{ status: 404, error: "not_found", when: "no such active assessment" }],
      },
      {
        method: "GET",
        path: "/api/evals/participation/{employeeId}",
        summary: "Returns one attendee's participation marks at the active bootcamp, as the popup shows them.",
        access: "evalsReader",
        token: true,
        notes:
          "descriptors is every descriptor on the list, positive first, with its shared count from 0 to 3 and adjustments, who moved it and by how much, leaving out anyone whose clicks cancelled out. runningScore is the default 3 a first mark gives them, and null until they have a mark. Marks never change a score; an administrator sets it on their Participation assessment. saved is their Participation assessment, only for an Assessments Administrator: null before their first mark. locked is true once their class is released, for anyone but an Assessments Administrator, who may still move the marks.",
        params: [{ name: "employeeId", type: "string", required: true }],
        returns:
          '{ attendee: { id, email, fullName, title, stage: "bootcamp" | "intermediate" }, descriptors: { id, name, polarity: "positive" | "negative", count: number, adjustments: { name, net: number }[] }[], runningScore: number | null, saved: { averageScore, positiveFeedback, constructiveFeedback } | null, locked: boolean }',
        errors: [
          { status: 404, error: "not_found", when: "they are neither a current candidate on a track nor assessed at the active bootcamp" },
          { status: 409, error: "no_bootcamp", when: "no bootcamp is active" },
          { status: 409, error: "no_class", when: "they are in intermediate and the active bootcamp holds no intermediate class" },
        ],
      },
      {
        method: "POST",
        path: "/api/evals/participation/{employeeId}/marks",
        summary: "Moves one of an attendee's participation counters up or down by one.",
        access: "scorer",
        token: true,
        notes:
          "Counters are shared by every judge and run from 0 to 3. A counter already at the end it was pushed towards stays there and logs nothing. The first mark creates their Participation assessment at the default score of 3; no move changes a score afterwards. Every move clears the comment on the moved descriptor's side: a positive descriptor clears positiveFeedback, a negative one constructiveFeedback. Once their class is released only an Assessments Administrator may move them; anyone else is refused. If their marks all return to zero and the assessment was made only by marks, with both comments blank and its score still 3, it is removed, so a mistaken click does not count as attendance. Returns the attendee's sheet, as GET /api/evals/participation/{employeeId}.",
        params: [{ name: "employeeId", type: "string", required: true }],
        body: {
          kind: "json",
          fields: [
            { name: "descriptorId", type: "uuid", required: true },
            { name: "delta", type: "1 | -1", required: true },
          ],
        },
        returns: "the attendee's sheet",
        errors: [
          { status: 400, error: "invalid", when: "the body is not as above" },
          { status: 404, error: "not_found", when: "no such attendee, or the descriptor is retired or missing" },
          { status: 409, error: "no_bootcamp", when: "no bootcamp is active" },
          { status: 409, error: "no_class", when: "they are in intermediate and the active bootcamp holds no intermediate class" },
          { status: 409, error: "released", when: "their class is released and the caller is not an Assessments Administrator" },
        ],
      },
      {
        method: "GET",
        path: "/api/evals/participation/settings",
        summary: "Returns the participation descriptors.",
        access: "assessmentsAdmin",
        token: true,
        returns: '{ descriptors: { id, name, polarity: "positive" | "negative" }[] }',
      },
      {
        method: "PUT",
        path: "/api/evals/participation/settings",
        summary: "Replaces the participation descriptors.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "descriptors is the whole list, in order. An id keeps a descriptor, no id adds one, and one left out is retired: its marks stay and count for nothing from then on.",
        body: {
          kind: "json",
          fields: [{ name: "descriptors", type: '{ id?: uuid, name: string, polarity: "positive" | "negative" }[]', required: true }],
        },
        returns: "the settings, as GET returns them",
        errors: [
          { status: 400, error: "invalid", when: "a name is blank or too long" },
          { status: 404, error: "not_found", when: "an id is not a descriptor on the list" },
          { status: 409, error: "duplicate", when: "two descriptors share a name" },
        ],
      },
    ],
  },
  {
    id: "reporting-bootcamp",
    title: "Reporting: Bootcamp",
    intro:
      "Everyone's BTC and INT, as Reporting → Live Sessions shows them. Any signed-in account may call these, and each caller sees only the people under them in the last HiBob sync, every level down and themselves left out; an Assessments Viewer or above sees everyone. Below Assessments Viewer, a bootcamp's BTC or INT results stay hidden until an Assessments Administrator releases that class, and the assessments behind a score are never shown.",
    endpoints: [
      {
        method: "GET",
        path: "/api/reporting/bootcamp",
        summary:
          "Lists Reporting → Live Sessions' one table, a page at a time: the latest released bootcamp's graduates by default, everyone the caller may see with a BTC or INT record, or for an Assessments Viewer the class still being judged.",
        access: "signedIn",
        token: true,
        notes:
          "show picks the rows. graduates, the default while any bootcamp has a class released, is the people scored in a released class of the latest bootcamp that has one (graduates names it); all is everyone with a record; class, for an Assessments Viewer while the cohort bootcamp (as GET /api/reporting/bootcamp/cohort has it) holds a class not yet released, is that class's members, as GET /api/reporting/bootcamp/cohort lists them. A show the caller may not have falls back to the default, and the response's show says which was used. A record is a class someone was assessed in that the caller may see: once it is released, or for an Assessments Viewer also once its bootcamp is complete. level is the furthest class attended: intermediate, else bootcamp; in class, the class they are in. date is their latest class day, or in class the bootcamp's start. bootcampScore and intermediateScore are their score in each class at the newest bootcamp they had it, worked out as GET /api/reporting/bootcamp/cohort does: A class's score is on the 1 to 4 scale to two decimal places. Weighted (the default): the class's assessments average at their own weights (set in eVals Settings → Assessments, 1 by default, Participation not among them), the exams as a share of 4 (100% is 4), and for Bootcamp Sales Pipeline Generation (PG) as a share of the most PG points anyone has at that bootcamp's Bootcamp class. Bootcamp Sales: assessments 60%, entrance exam 10%, exit exam 10%, PG 20%. Everyone else, Bootcamp Engineers and Intermediate for both tracks: assessments 60%, each exam 20%. A part not in yet is left out and the rest weighed up to fill its place, so a score is provisional until its class is released. A Bootcamp Sales rep with no PG points yet is pending (pgPending true) until then: counted without PG and not ranked; once the class is released, PG still blank counts as 0. Unweighted counts every assessment, each exam and PG as one item, equally, so the difference is the weights. Participation is shown apart and is in neither. participation is their Participation score in the class shown, from 1 to 4. rank is, for an Assessments Viewer, their place by the score shown among those who graduated from the same class on the same track (or among the class still being judged on its track), from 1, ties sharing a place; null for anyone else and with no score. The weights query chooses which score every row shows and ranks by, for an Assessments Viewer; anyone else always gets weighted. A viewer's graduates and class open sorted by rank unless sort is given; intermediateScore is null before they have attended Intermediate, and either is null with none scored. graduated is the class they graduated from at the latest released bootcamp, else null. inClass is the class still being judged they are in, for an Assessments Viewer, else null. viewers names who has opened their card (POST /api/reporting/bootcamp/people/{key}/views), newest first, at most 20, with when each last did; viewerCount counts them all. Both are empty until the caller has opened that card themself. key addresses their page: their employee id, else, for someone assessed whom the employee list does not have, a submission's. fullName is null for someone it has no name for, and active false for anyone the last HiBob sync did not send. stage narrows graduates or class to one class the bootcamp holds and is ignored otherwise; status narrows only all. counts gives everyone the caller may see, the active and the inactive, those on the sales and the engineer track, and the graduates of each class, whatever the search or filters. graduates and class are null when there is none for the caller.",
        query: [
          ...listQuery(BOOTCAMP_RECORD_LIST.sorts, "the name or email", BOOTCAMP_RECORD_LIST.dir),
          {
            name: "show",
            type: LIVE_SESSIONS_SHOWS.map((s) => `"${s}"`).join(" | "),
            note: "which rows; graduates if omitted, or all before any class is released",
          },
          { name: "stage", type: '"bootcamp" | "intermediate"', note: "only that class of the graduates or the class; both if omitted" },
          {
            name: "status",
            type: HISTORY_STATUSES.map((s) => `"${s}"`).join(" | "),
            note: "only the active or only the inactive; everyone if omitted",
          },
          { name: "track", type: '"sales" | "engineer"', note: "only that assessed track; both if omitted" },
          {
            name: "weights",
            type: '"weighted" | "unweighted"',
            note: "which score to show and rank by; weighted if omitted. Only an Assessments Viewer may ask for unweighted",
          },
        ],
        returns: `{ people: { key, email, fullName: string | null, level: "intermediate" | "bootcamp", date: "YYYY-MM-DD", active: boolean, bootcampScore: number | null, intermediateScore: number | null, participation: number | null, pgPending: boolean, rank: number | null, viewers: { name, at }[], viewerCount: number, graduated: "bootcamp" | "intermediate" | null, inClass: "bootcamp" | "intermediate" | null }[], ${PAGE_FIELDS}, show: "graduates" | "class" | "all", stage: "bootcamp" | "intermediate" | null, status: "active" | "inactive" | null, track: "sales" | "engineer" | null, graduates: { startDate: "YYYY-MM-DD", stages: ("bootcamp" | "intermediate")[] } | null, class: { startDate: "YYYY-MM-DD", stages: ("bootcamp" | "intermediate")[] } | null, counts: { total: number, active: number, inactive: number, sales: number, engineer: number, graduates: { bootcamp: number, intermediate: number } } }`,
        errors: [
          { status: 400, error: "invalid_show", when: "show is not graduates, class or all" },
          { status: 400, error: "invalid_stage", when: "stage is neither bootcamp nor intermediate" },
          { status: 400, error: "invalid_status", when: "status is neither active nor inactive" },
          { status: 400, error: "invalid_track", when: "track is neither sales nor engineer" },
        ],
      },
      {
        method: "GET",
        path: "/api/reporting/bootcamp/cohort",
        summary:
          "Returns the cohort's bootcamp (the active one, or with none active the latest complete one), which of its classes are released, and for an Assessments Viewer a page of the people in its classes not yet released.",
        access: "signedIn",
        token: true,
        notes:
          "stages lists the classes still being judged: for an Assessments Viewer or above, every class the bootcamp holds that is not released yet; for anyone else none, since a released class's people are its graduates on GET /api/reporting/bootcamp. cohort holds one row per person in those stages: everyone registered for that class at this bootcamp by saving its registration form, who is still sent by HiBob, not deferred, ignored or exempt, and assessed on Sales or Engineer, and anyone scored at the bootcamp; averageScore is their score as the weights query asks (weighted by default), null with nothing in: A class's score is on the 1 to 4 scale to two decimal places. Weighted (the default): the class's assessments average at their own weights (set in eVals Settings → Assessments, 1 by default, Participation not among them), the exams as a share of 4 (100% is 4), and for Bootcamp Sales Pipeline Generation (PG) as a share of the most PG points anyone has at that bootcamp's Bootcamp class. Bootcamp Sales: assessments 60%, entrance exam 10%, exit exam 10%, PG 20%. Everyone else, Bootcamp Engineers and Intermediate for both tracks: assessments 60%, each exam 20%. A part not in yet is left out and the rest weighed up to fill its place, so a score is provisional until its class is released. A Bootcamp Sales rep with no PG points yet is pending (pgPending true) until then: counted without PG and not ranked; once the class is released, PG still blank counts as 0. Unweighted counts every assessment, each exam and PG as one item, equally, so the difference is the weights. Participation is shown apart and is in neither. scored is how many assessments it counts, Participation left out; participation is their Participation score, from 1 to 4; rank is their place by averageScore among the cohort's class on their track, from 1, ties sharing a place. date is the bootcamp's start date, the day of both its classes. viewers and viewerCount are as on GET /api/reporting/bootcamp, and graduated says which class they graduated from at the latest released bootcamp, else null. stage narrows cohort to one class; counts gives how many are in each class in stages, whatever the search or stage. bootcamp is null, and cohort empty, when no bootcamp is active.",
        query: [
          ...listQuery(BOOTCAMP_COHORT_LIST.sorts, "the name or email", BOOTCAMP_COHORT_LIST.dir),
          { name: "stage", type: '"bootcamp" | "intermediate"', note: "only that class; both if omitted" },
          { name: "track", type: '"sales" | "engineer"', note: "only that assessed track; both if omitted" },
        ],
        returns: `{ bootcamp: { id, startDate, intermediate: boolean, released: { bootcamp: { at, byName: string | null } | null, intermediate: { at, byName: string | null } | null } } | null, stages: ("bootcamp" | "intermediate")[], stage: "bootcamp" | "intermediate" | null, track: "sales" | "engineer" | null, counts: { bootcamp: number, intermediate: number }, cohort: { key, email, fullName: string | null, stage: "bootcamp" | "intermediate", scored: number, averageScore: number | null, participation: number | null, pgPending: boolean, rank: number | null, date: "YYYY-MM-DD", viewers: { name, at }[], viewerCount: number, graduated: "bootcamp" | "intermediate" | null }[], ${PAGE_FIELDS} }`,
        errors: [{ status: 400, error: "invalid_stage", when: "stage is neither bootcamp nor intermediate" }],
      },
      {
        method: "GET",
        path: "/api/reporting/bootcamp/participation",
        summary: "Returns what each class's Generate button would write.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "comments counts the blank comments there are marks to write, so one person can count twice. overall counts the blank overall positive and constructive feedback of the cohort (PUT /api/reporting/bootcamp/people/{key}/review) that some assessment's saved feedback on that side could fill. scores counts the people who would get a score. skipped names candidates who have not registered for this bootcamp's class and have no marks and no assessment, whom it leaves out, at most 100. unscored is everyone in the class still waiting on a score, which keeps it from being released: someone in the class (registered for it at this bootcamp and not deferred, as Live Sessions lists them) without a scored assessment for every active assessment of the class taught to their track and for Participation, or anyone with a blank score there. total, and up to 100 names. noExitExam and noFeedback, in the same shape, are everyone in that cohort without an exit exam, and without both overall positive and constructive feedback; either also keeps it from being released. A class is null when the bootcamp does not hold it, it is already released, or no bootcamp is active.",
        returns:
          "{ bootcamp: StagePending | null, intermediate: StagePending | null }, where StagePending is { comments: number, overall: number, scores: number, skipped: string[], unscored: Waiting, noExitExam: Waiting, noFeedback: Waiting }, where Waiting is { total: number, names: string[] }",
      },
      {
        method: "POST",
        path: "/api/reporting/bootcamp/participation",
        summary: "Fills the blank scores and comments in one class's Participation assessments.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "Anyone with a mark and a blank score gets a score from the net of their marks, and someone with no marks who RSVP'd to the class, or has another assessment in it, gets a 2. Anyone else is left out, because a submission counts as attendance at release. Claude writes one sentence for each side that has marks and is blank; only the descriptors, their counts and the score are sent. Saved comments and scores stay. failed counts people whose comments Claude did not write, who are left as they were, so calling it again picks them up. Then, for everyone in the class's cohort, Claude sums up each side of their assessments' saved feedback, Participation's included, into one sentence for their overall feedback on that side where it is blank; overall says how many it wrote and for how many people it failed, or the error that stopped it, unconfigured or upstream, without undoing the Participation step.",
        body: { kind: "json", fields: [{ name: "stage", type: '"bootcamp" | "intermediate"', required: true }] },
        returns:
          '{ stage, bootcamp: { id, startDate }, people: number, scores: number, comments: number, failed: number, overall: { written: number, failed: number, error: "unconfigured" | "upstream" | null } }',
        errors: [
          { status: 400, error: "invalid", when: "stage is missing or neither bootcamp nor intermediate" },
          { status: 409, error: "no_bootcamp", when: "no bootcamp is active and none is complete" },
          { status: 409, error: "no_intermediate", when: "stage is intermediate and the cohort's bootcamp holds no intermediate class" },
          { status: 409, error: "released", when: "that class is already released" },
          { status: 409, error: "no_assessment", when: "the built-in assessment is missing on this database" },
          { status: 502, error: "upstream", when: "Claude wrote nothing" },
          { status: 503, error: "unconfigured", when: "there are comments to write and no Claude key on this deployment" },
        ],
      },
      {
        method: "POST",
        path: "/api/reporting/bootcamp/participation/{employeeId}",
        summary: "Writes one attendee's participation comments and score again from the marks they have now.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "Replaces both comments and the score, whatever was there, and may be called after the class is released, which changes what managers see. It need not wait for the class's Generate: someone with marks and no Participation assessment yet gets one. A side with no marks ends up blank. Returns the attendee's sheet, as GET /api/evals/participation/{employeeId}.",
        params: [{ name: "employeeId", type: "string", required: true }],
        returns: "the attendee's sheet",
        errors: [
          { status: 404, error: "not_found", when: "they are neither a current candidate on a track nor assessed at the active bootcamp" },
          { status: 409, error: "no_bootcamp", when: "no bootcamp is active" },
          { status: 409, error: "no_class", when: "they are in intermediate and the active bootcamp holds no intermediate class" },
          { status: 409, error: "no_assessment", when: "their class has no Participation assessment" },
          { status: 409, error: "no_marks", when: "they have no marks and no Participation assessment yet" },
          { status: 502, error: "upstream", when: "Claude did not write them" },
          { status: 503, error: "unconfigured", when: "no Claude key on this deployment" },
        ],
      },
      {
        method: "POST",
        path: "/api/reporting/bootcamp/release",
        summary:
          "Releases the cohort's bootcamp (the active one, or with none active the latest complete one)'s BTC or INT results to managers, which marks everyone assessed in that class as having attended it.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "From then on, managers see that class's results for the people in their org. Everyone scored in the class has attended it from then on: a BTC class moves on to Intermediate on the active bootcamp's Cohort tab, and an INT class leaves it. written counts the people scored in it. Releasing also clears who has opened the card of each of them on Reporting → Live Sessions, so the eye beside their name returns only once someone opens it again. A class cannot be released while anyone in it is waiting on a score for an assessment, an exit exam, or overall positive and constructive feedback (PUT /api/reporting/bootcamp/people/{key}/review); GET /api/reporting/bootcamp/participation names who. A release cannot be taken back; releasing a class already released changes nothing, writes nothing, tells no one, and returns when it was, with notice null. Otherwise everyone in the management chain of anyone scored in the class (their manager up to the Organization Leader, from the HiBob sync), and everyone on the Additional Slack Contacts (GET /api/evals/slack-contacts) whoever they manage, gets a Slack direct message, \"Feedback has been released for November 2026 Bootcamp! Click here to view results for your attendees\" (Intermediate for an INT class), linking to Reporting → Live Sessions. With the test group on, its members for that class get it instead. The messages go out after the response, one at a time; notice.runId is the run, which GET /api/reporting/release-notices/{id} shows as it goes. notice.dryRun is true while Slack is in dry run (PUT /api/settings/slack-mode), when nothing is sent and the run logs what would have been. notice is null when no one was scored, or the run could not start. Nothing about the message fails the release. When the class released is the last one the active bootcamp holds still unreleased, the release also marks that bootcamp complete, which hands everyone pinned to Deferred back to the rules, and makes active the scheduled bootcamp starting soonest, today or later; with none scheduled, no bootcamp is active until one is made active in the Scheduler. handover says what happened: completed false when the bootcamp was no longer active, and activated null when none became active. handover is null for any other release, for a release of a bootcamp already complete, and for a class already released. The cohort Slack sync then keeps the new bootcamp's channels in step.",
        body: { kind: "json", fields: [{ name: "stage", type: '"bootcamp" | "intermediate"', required: true }] },
        returns:
          "{ ok: true, stage, bootcamp: { id, startDate }, releasedAt, written: number, notice: { runId, dryRun: boolean } | null, handover: { completed: boolean, activated: { id, startDate } | null } | null }",
        errors: [
          { status: 400, error: "invalid", when: "stage is missing or neither bootcamp nor intermediate" },
          { status: 409, error: "no_bootcamp", when: "no bootcamp is active and none is complete" },
          { status: 409, error: "no_intermediate", when: "stage is intermediate and the cohort's bootcamp holds no intermediate class" },
          { status: 409, error: "unscored", when: "someone in the class has an assessment still waiting on a score" },
          { status: 409, error: "no_exit_exam", when: "everyone is scored, but someone in the cohort has no exit exam" },
          {
            status: 409,
            error: "no_feedback",
            when: "everyone is scored and has an exit exam, but someone in the cohort lacks overall positive or constructive feedback",
          },
        ],
      },
      {
        method: "POST",
        path: "/api/reporting/release-notices/preview",
        summary:
          "Logs who releasing the cohort's bootcamp (the active one, or with none active the latest complete one)'s BTC or INT scores would message in Slack, without releasing or sending anything.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "The recipients are worked out as POST /api/reporting/bootcamp/release would, from everyone scored in the class so far, and logged one at a time after the response, each with the message they would get, whether Slack is live or not and whether or not the class is released. With Slack connected, someone it has no account for is logged as not_in_slack. runId is the run, on GET /api/reporting/release-notices/{id}.",
        body: { kind: "json", fields: [{ name: "stage", type: '"bootcamp" | "intermediate"', required: true }] },
        returns: "{ runId }",
        errors: [
          { status: 400, error: "invalid", when: "stage is missing or neither bootcamp nor intermediate" },
          { status: 409, error: "no_bootcamp", when: "no bootcamp is active and none is complete" },
          { status: 409, error: "no_intermediate", when: "stage is intermediate and the cohort's bootcamp holds no intermediate class" },
        ],
      },
      {
        method: "GET",
        path: "/api/reporting/release-notices",
        summary: "Lists each release message run, a release's or a preview's, newest first, a page at a time.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "preview is true for POST /api/reporting/release-notices/preview; dryRun is true for a preview and for a release while Slack was in dry run, when nothing was sent; testGroup is true when the test group's members were messaged instead. While status is running, messaged, notInSlack and failures count those done so far, out of recipients. A run still running after ten minutes died with its server and is shown as failed.",
        query: listQuery(RELEASE_NOTICE_LIST.sorts, "who started it, the class, the status or the error", "desc"),
        returns: `{ runs: { id, stage: "bootcamp" | "intermediate", triggeredBy: string | null, preview: boolean, dryRun: boolean, testGroup: boolean, status: "running" | "succeeded" | "failed", startedAt, finishedAt: string | null, recipients, messaged, notInSlack, failures: number, error: string | null }[], ${PAGE_FIELDS} }`,
      },
      {
        method: "GET",
        path: "/api/reporting/release-notices/{id}",
        summary: "One release message run, how many of its rows are of each kind, and a page of who it messaged.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "One row per recipient, added as each is done: messaged, with the message in detail as Slack mrkdwn (in a dry run, what would have been sent); not_in_slack, for an email Slack has no account for; or failed, with Slack's error in detail. fullName is the employee list's name for the email now, or null. counts is by kind, whatever the search.",
        params: [{ name: "id", type: "string", required: true, note: "UUID" }],
        query: [
          { name: "kind", type: `"messages" | "problems"`, note: "only messages sent, or only failures and those not in Slack" },
          ...listQuery(RELEASE_NOTICE_MESSAGE_LIST.sorts, "the email, the name, the action or the detail"),
        ],
        returns: `{ run: { id, stage: "bootcamp" | "intermediate", triggeredBy: string | null, preview: boolean, dryRun: boolean, testGroup: boolean, status: "running" | "succeeded" | "failed", startedAt, finishedAt: string | null, recipients, messaged, notInSlack, failures: number, error: string | null }, counts: { all, messages, problems: number }, messages: { id, action: "messaged" | "not_in_slack" | "failed", email, fullName: string | null, detail: string | null, at }[], ${PAGE_FIELDS} }`,
        errors: [{ status: 404, error: "not_found", when: "id is not a UUID, or no such run" }],
      },
      {
        method: "GET",
        path: "/api/reporting/bootcamp/people/{key}",
        summary: "Returns one person's BTC and INT, and for an Assessments Viewer every assessment behind them.",
        access: "signedIn",
        token: true,
        notes:
          "classes is what a manager sees: each class's day, overall score and score per exercise, from the latest released class of it they were assessed in, with that class's overall positiveFeedback, constructiveFeedback and otherNotes (empty when none) and examAverage, the mean of the entrance and exit exams as a percentage once both are in. Each exercise's feedback is that assessment's positive feedback when its score rounds to 4, its constructive feedback when it rounds to 1 or 2, and null for a 3. score is the class's weighted score and unweightedScore the same parts with no weights. A class's score is on the 1 to 4 scale to two decimal places. Weighted (the default): the class's assessments average at their own weights (set in eVals Settings → Assessments, 1 by default, Participation not among them), the exams as a share of 4 (100% is 4), and for Bootcamp Sales Pipeline Generation (PG) as a share of the most PG points anyone has at that bootcamp's Bootcamp class. Bootcamp Sales: assessments 60%, entrance exam 10%, exit exam 10%, PG 20%. Everyone else, Bootcamp Engineers and Intermediate for both tracks: assessments 60%, each exam 20%. A part not in yet is left out and the rest weighed up to fill its place, so a score is provisional until its class is released. A Bootcamp Sales rep with no PG points yet is pending (pgPending true) until then: counted without PG and not ranked; once the class is released, PG still blank counts as 0. Unweighted counts every assessment, each exam and PG as one item, equally, so the difference is the weights. Participation is shown apart and is in neither. participation is its Participation score; entranceExam and exitExam are as entered; pg is a Bootcamp Sales rep's PG points and their share of the class's top as a percentage, null where PG does not count or before it is entered. track is their assessed track, which decides whether PG counts. records is null below Assessments Viewer. Above it, submissions is every assessment of them at any bootcamp, newest bootcamp first, with each criterion's score and comment; released says whether managers may see it yet. reviews is each class's overall feedback and exams as entered with PUT /api/reporting/bootcamp/people/{key}/review. diagnostic and coachCanary are shown to every caller who may see the person, released or not. diagnostic is how they placed on the Diagnostic's Form A, as its Records show it: each finished subject's placement (101, 201 and 301 are 1, 2 and 3), the overall score composite for their track, and summary, how everyone the Diagnostic placed did, which the chart draws their shape against; it is null before they finish a subject. coachCanary is how far they are through Coach Canary: videos watched to the end of those the concept map has, topics mastered of all of them, and each topic at its level, in the order they are studied; it is null for someone who has never signed in, or while there is no concept map.",
        params: [{ name: "key", type: "string", required: true, note: "a key from the list: an employee id or a submission's" }],
        returns:
          '{ key, email, employee: { fullName, title, department, site, reportsToName, reportsToEmail, startDate, track } | null, track: "sales" | "engineer" | null, classes: { bootcamp: ClassSummary, intermediate: ClassSummary }, records: { submissions: { id, bootcamp: { id, startDate, status }, stage, assessmentName, builtIn: "participation" | null, weight: number, averageScore: number | null, positiveFeedback, constructiveFeedback, ownerName, submittedAt, updatedAt, released, scores: { criterionId, criterionName, score, comment }[] }[], reviews: { bootcampId, stage, positiveFeedback, constructiveFeedback, otherNotes, entranceExam: number | null, exitExam: number | null, pgPoints: number | null, topPg: number | null, updatedAt }[] } | null, diagnostic: { name: string | null, track: "AE" | "SE" | "SDR" | null, composite: number | null, sittings: { subject, placement: 1 | 2 | 3, finishedAt }[], summary: { people, subjects: Record<subject, { median: 1 | 2 | 3 | null, placed, levels: { 1, 2, 3: number } }>, weakest: subject[] } } | null, coachCanary: { videos: { watched, total: number }, topics: { mastered, total: number }, levels: { level: 1 | 2 | 3, name, topics: { id, name, hasVideo, watched, mastered: boolean }[] }[] } | null }, where ClassSummary is { date: string | null, score: number | null, unweightedScore: number | null, participation: number | null, entranceExam: number | null, exitExam: number | null, pg: { points: number, share: number | null } | null, pgPending: boolean, exercises: { name, score, feedback: string | null }[], positiveFeedback, constructiveFeedback, otherNotes, examAverage: number | null }',
        errors: [{ status: 404, error: "not_found", when: "the key names no one, or someone the caller may not see" }],
      },
      {
        method: "POST",
        path: "/api/reporting/bootcamp/people/{key}/slack",
        summary: "Opens the private Slack channel where someone's Live Sessions card is discussed, making it the first time.",
        access: "signedIn",
        token: true,
        notes:
          "Takes no body. The channel is event-feedback-{first}-{last}, from the first and last words of their name, with -2, -3 and so on after it when another attendee's channel or another Slack channel already has the name; there is one per attendee, made private by the app's bot, which stays in it. An archived one is unarchived, and one Slack no longer has is made again. It invites everyone above them in HiBob's reporting lines, the caller and every Additional Slack Contact. It only adds people: no one is ever taken out of the channel. They themself are never invited. While Slack is in dry run (PUT /api/settings/slack-mode) it does nothing and answers dry_run. Each call then posts one message there naming the caller, with a link back to the card and, below it, the scorecard of the furthest class they have been to: its overall score, overall feedback, average exam score rounded to a whole percent, and each exercise whose score is not a 3, with its feedback. invited are the emails added by this call; skipped are those who belong but have no Slack account, or whom Slack refused. appUrl opens the channel in the Slack app, webUrl in a browser. The audit log records each call.",
        params: [{ name: "key", type: "string", required: true, note: "a key from the list: an employee id or a submission's" }],
        returns:
          "{ channelId, name, created: boolean, unarchived: boolean, invited: string[], skipped: string[], callerIn: boolean, appUrl, webUrl }",
        errors: [
          { status: 404, error: "not_found", when: "the key names no one, or someone the caller may not see" },
          { status: 409, error: "dry_run", when: "Slack is in dry run (PUT /api/settings/slack-mode)" },
          { status: 409, error: "not_configured", when: "the Slack app is not added (Admin Settings → External Connectors)" },
          { status: 502, error: "slack_error", when: "Slack refused, with detail naming its error, such as a missing scope" },
        ],
      },
      {
        method: "GET",
        path: "/api/reporting/bootcamp/people/{key}/views",
        summary: "Lists who has opened someone's Live Sessions card, newest first.",
        access: "signedIn",
        token: true,
        notes:
          "One row per person who has opened it: name, when they last did (at), and how many times (views). At most 100; total counts them all. Empty until the caller has opened it themself.",
        params: [{ name: "key", type: "string", required: true, note: "a key from the list: an employee id or a submission's" }],
        returns: "{ viewers: { name, at, views: number }[], total: number }",
        errors: [{ status: 404, error: "not_found", when: "the key names no one, or someone the caller may not see" }],
      },
      {
        method: "POST",
        path: "/api/reporting/bootcamp/people/{key}/views",
        summary: "Records that the caller opened someone's Live Sessions card.",
        access: "signedIn",
        token: true,
        notes:
          "Takes no body. The card calls it each time it opens. It counts the view and sets when the caller last viewed; the lists' eye names who has. The audit log records each view.",
        params: [{ name: "key", type: "string", required: true, note: "a key from the list: an employee id or a submission's" }],
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "the key names no one, or someone the caller may not see" }],
      },
      {
        method: "PUT",
        path: "/api/reporting/bootcamp/people/{key}/review",
        summary: "Sets someone's overall feedback and entrance and exit exams for one class they were assessed in.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "It replaces the whole review: both feedback boxes and the optional otherNotes, which their manager reads under the class's overall score once it is released, both exams, and a Bootcamp Sales rep's PG points. The exams and PG count towards the class's score (see GET /api/reporting/bootcamp/cohort), PG as a share of the most anyone has at that bootcamp. The audit log records who saved it.",
        params: [{ name: "key", type: "string", required: true, note: "a key from the list: an employee id or a submission's" }],
        body: {
          kind: "json",
          fields: [
            { name: "bootcampId", type: "string", required: true, note: "a bootcamp they were assessed at in stage" },
            { name: "stage", type: '"bootcamp" | "intermediate"', required: true },
            { name: "positiveFeedback", type: "string", note: `up to ${EVALS_ASSESSMENT_LIMITS.feedback} characters` },
            { name: "constructiveFeedback", type: "string", note: `up to ${EVALS_ASSESSMENT_LIMITS.feedback} characters` },
            { name: "otherNotes", type: "string", note: `up to ${EVALS_ASSESSMENT_LIMITS.feedback} characters; optional` },
            {
              name: "entranceExam",
              type: "number | null",
              note: `${BOOTCAMP_EXAM.min} to ${BOOTCAMP_EXAM.max}, to one decimal place; null for none`,
            },
            {
              name: "exitExam",
              type: "number | null",
              note: `${BOOTCAMP_EXAM.min} to ${BOOTCAMP_EXAM.max}, to one decimal place; null for none`,
            },
            {
              name: "pgPoints",
              type: "number | null",
              note: `Pipeline Generation points, ${BOOTCAMP_PG.min} to ${BOOTCAMP_PG.max}, to one decimal place; null for none`,
            },
            {
              name: "revises",
              type: "string | null",
              required: true,
              note: "the updatedAt of the review being replaced, or null when there is none yet",
            },
          ],
        },
        returns: "{ ok: true, review: { email, bootcampId, stage, examAverage: number | null, updatedAt } }",
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 404, error: "not_found", when: "the key names no one, or they were not assessed in that class at that bootcamp" },
          { status: 409, error: "conflict", when: "someone saved it since revises" },
        ],
      },
      {
        method: "POST",
        path: "/api/reporting/bootcamp/people/{key}/review/generate",
        summary: "Has Claude write one sentence of someone's overall feedback for one class, from their assessments' feedback.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "Claude sums up that side of the saved feedback on every assessment of them in that class at that bootcamp, Participation's included, into one sentence. Only the feedback is sent, each piece with the exercise it was left on, and their first name, the preferred one where they gave one; no full name or email. Nothing is saved: the text is for PUT /api/reporting/bootcamp/people/{key}/review.",
        params: [{ name: "key", type: "string", required: true, note: "a key from the list: an employee id or a submission's" }],
        body: {
          kind: "json",
          fields: [
            { name: "bootcampId", type: "string", required: true, note: "a bootcamp they were assessed at in stage" },
            { name: "stage", type: '"bootcamp" | "intermediate"', required: true },
            { name: "side", type: '"positive" | "constructive"', required: true },
          ],
        },
        returns: "{ text }",
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 404, error: "not_found", when: "the key names no one, or they were not assessed in that class at that bootcamp" },
          { status: 409, error: "no_feedback", when: "no assessment of them there has feedback on that side" },
          { status: 502, error: "upstream", when: "Claude wrote nothing" },
          { status: 503, error: "unconfigured", when: "there is no Claude key on this deployment" },
        ],
      },
      {
        method: "PATCH",
        path: "/api/reporting/bootcamp/submissions/{id}",
        summary: "Corrects one assessment of someone, at any bootcamp: its scores, comments and feedback.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "It keeps the criteria the assessment was scored on, their names as scored, and its owner; the audit log records who corrected it. The average follows the new scores, and the feedback the eVals form requires for that average is still required. An assessment with no criteria, as those imported from the old bootcamp history are, takes scores as [] and its averageScore directly, and requires no feedback.",
        params: [{ name: "id", type: "string", required: true, note: "the submission's id" }],
        body: {
          kind: "json",
          fields: [
            {
              name: "scores",
              type: "{ criterionId, score: 1 | 2 | 3 | 4, comment?: string }[]",
              required: true,
              note: `every criterion it was scored on, once each; comments up to ${EVALS_ASSESSMENT_LIMITS.comment} characters`,
            },
            { name: "positiveFeedback", type: "string", note: `up to ${EVALS_ASSESSMENT_LIMITS.feedback} characters` },
            { name: "constructiveFeedback", type: "string", note: `up to ${EVALS_ASSESSMENT_LIMITS.feedback} characters` },
            {
              name: "averageScore",
              type: "number",
              note: `${BOOTCAMP_SCORE.min} to ${BOOTCAMP_SCORE.max}, to one decimal place; only for an assessment with no criteria, and required for one`,
            },
            { name: "revises", type: "string", required: true, note: "the updatedAt of the version being corrected" },
          ],
        },
        returns: "{ ok: true, submission: { id, attendeeEmail, assessmentName, averageScore, updatedAt } }",
        errors: [
          {
            status: 400,
            error: "invalid",
            when: "the body is not that shape, or the scores are not exactly the criteria it was scored on",
          },
          { status: 400, error: "feedback_required", when: "the average requires feedback that is empty" },
          { status: 404, error: "not_found", when: "`id` is not a UUID, or no submission has it" },
          { status: 409, error: "conflict", when: "someone saved it since revises" },
        ],
      },
    ],
  },
  {
    id: "canary-wire",
    title: "Canary Wire",
    intro:
      "Monthly Canary Wire completion in Mindtickle, by manager, as Reporting → Canary Wire shows it. It names everyone in the three Canary Wire role groups and who is behind, so it is for people managers — anyone HiBob has reporting to them — and Assessments Viewers and above, who see everyone. A manager sees their own org by default: themselves and everyone under them, every level down.",
    endpoints: [
      {
        method: "GET",
        path: "/api/evals/canary-wire",
        summary:
          "Returns one Canary Wire month from the newest Mindtickle pull: every rep's progress per module, grouped by manager, with per-role and overall rates.",
        access: "canaryWire",
        token: true,
        notes:
          "Built from the newest pull and today's exemptions, so a past month counts whoever was accountable then. A rep is pre-bootcamp, and counted in no rate, until the month after the first BTC they attended (a released class they were assessed in); someone pinned to the exempt track on the active bootcamp's Cohort tab counts in every month. With no BTC, someone whose HiBob start date is before the first BTC on record counts in every month, since the records don't go back far enough to have them; anyone else with none counts in none. None of this applies to SDRs, who never attend bootcamp: they count from their first full month at Harness by HiBob's start date (starting October 2 counts from November, October 1 from October), and in every month with no start date. Names, titles and managers are the HiBob sync's (the employee list), matched by email, with Mindtickle's for anyone HiBob doesn't have; an IC is someone nobody in HiBob reports to. Rates are percentages to one place, null when nothing is owed. A role's and the totals' rates are in people: of the learners who owe something this month, the share who finished everything they owe. A team's and a rep's are in modules. A cell is keyed by module label: accountable cells are counted, exempt ones are pre-bootcamp work and off-role ones (neither) are another edition's module, shown but not counted. atPt is the workshop's moment in Pacific, empty when only the day is known. lastActivity is the newest completion in the month's content. hasSnapshot is false until the first pull from Mindtickle has finished, and every list is then empty. With format=csv, the same month as a CSV download, one row per rep.",
        query: [
          {
            name: "month",
            type: "string",
            note: 'a month the picker offers, "September 2026"; the newest month anybody has worked in if omitted',
          },
          { name: "format", type: '"csv"', note: "a CSV download instead of JSON" },
          {
            name: "scope",
            type: '"org" | "everyone"',
            note: "org: the caller and everyone under them in HiBob, for a manager; everyone: the whole Canary Wire. Defaults to org for a manager and everyone otherwise",
          },
        ],
        returns:
          '{ month, scope: "org" | "everyone", months: string[], monthsWithData: string[], hasSnapshot, hasData, labels: string[], modules: { label, edition, name }[], teams: { manager, managerEmail, roles: string[], directs: Rep[], learners, exempt, assigned, completed, pct, fullyComplete, notActivated }[], roles: { role, learners, finished, pct, icLearners, icFinished, icPct, exempt, modules: string[] }[], totals: { learners, finished, pct, icLearners, icFinished, icPct, exempt, rostered, notActivated } | null, lastActivity: { at, atPt, who, module, role }, fetchedAtPt, savedAt: string | null, notes: string[], seriesLinks: { edition, label, url }[], moduleUrlTemplate }, where Rep is { name, email, role, manager, managerEmail, title, notActivated, ic, exempt, exemptFrom, exemptSource: "bootcamp" | "predates_history" | "no_bootcamp" | "first_month" | "edition", cells: Record<label, { state, on, atPt, moduleId, seriesId, moduleType, accountable, exempt, also: { state, on, atPt, edition }[], edition? }>, assigned, completed, pct, offRole }; text/csv with format=csv',
        errors: [
          { status: 400, error: "invalid_month", when: "month is not one the picker offers" },
          { status: 400, error: "invalid_format", when: "format is set to anything but csv" },
          { status: 400, error: "invalid_scope", when: "scope is neither org nor everyone" },
          { status: 400, error: "not_a_manager", when: "scope is org and nobody reports to the caller" },
        ],
      },
      {
        method: "GET",
        path: "/api/evals/canary-wire/history",
        summary:
          "Returns the Canary Wire month over month: each rep's share of their own lineup finished in each of the last six months with content, as the dots beside each rep on Reporting → Canary Wire show it.",
        access: "canaryWire",
        token: true,
        notes:
          "months are the last six months with Canary Wire content from June 2026, oldest first; a month nobody published for is skipped. The current month in Pacific is included once anyone has finished one of its modules, and a later month never is, however early its content was published. Each month is the same month GET /api/evals/canary-wire returns, with the same people, scope and exemptions. A rep's mark is the percentage of their own lineup they finished that month, null when they owed nothing; exempt marks a month they didn't count yet (pre-bootcamp, or an SDR before their first full month). lastCompleted is the day they last finished a module of their own lineup in these months, as Sep 12, 2026, or an empty string. A team's, a role's and the totals' rates are in people: of those who owed something that month, the share who finished everything. Teams and their reps sort best first by the latest month, ties broken by the month before, and so on back. With format=csv, one row per rep with a column per month, blank where they owed nothing; the CSV is not capped at six months but has a column for every month with content from June 2026.",
        query: [
          { name: "scope", type: '"org" | "everyone"', note: "as for GET /api/evals/canary-wire" },
          { name: "format", type: '"csv"', note: "a CSV download instead of JSON" },
        ],
        returns:
          '{ months: string[], scope: "org" | "everyone", hasSnapshot, teams: { manager, managerEmail, roles: string[], directs: { name, email, role, manager, managerEmail, title, notActivated, marks: { pct: number | null, completed, assigned, exempt }[], lastCompleted: string }[], rates: { learners, finished, pct }[] }[], roles: { role, rates }[], totals: { learners, finished, pct }[], seriesLinks }; text/csv with format=csv',
        errors: [
          { status: 400, error: "invalid_scope", when: "scope is neither org nor everyone" },
          { status: 400, error: "not_a_manager", when: "scope is org and nobody reports to the caller" },
          { status: 400, error: "invalid_format", when: "format is set to anything but csv" },
        ],
      },
      {
        method: "GET",
        path: "/api/evals/canary-wire/pull",
        summary: "Returns the newest pull from Mindtickle, running or not, and whether Mindtickle is configured.",
        access: "canaryWire",
        token: true,
        notes:
          "A pull takes about 15 minutes, so it goes in steps of up to four minutes (POST /api/evals/canary-wire/pull/step), each saving where it got to. done of total counts learners fetched, 0 of 0 until the rosters are in. working is true while a step holds the pull. A running pull nobody works on for 6 hours is given up as failed. configured is false when MT_API_KEY or MT_SECRET_KEY is unset, and no pull can start.",
        returns:
          '{ configured: boolean, pull: { id, trigger: "manual" | "schedule", status: "running" | "succeeded" | "failed", message, done: number, total: number, error: string | null, startedAt, updatedAt, finishedAt: string | null, startedByName: string | null, working: boolean } | null }',
      },
      {
        method: "POST",
        path: "/api/evals/canary-wire/pull",
        summary: "Starts a pull from Mindtickle now (Sync Now), rather than waiting for the next two-hourly one.",
        access: "platform",
        token: true,
        notes:
          "Fetches nothing itself: call POST /api/evals/canary-wire/pull/step until the pull ends, as the page does. When it succeeds it replaces the Canary Wire's data.",
        returns:
          '{ pull: { id, trigger: "manual" | "schedule", status: "running" | "succeeded" | "failed", message, done: number, total: number, error: string | null, startedAt, updatedAt, finishedAt: string | null, startedByName: string | null, working: boolean } }',
        errors: [
          { status: 409, error: "running", when: "a pull is already running" },
          { status: 409, error: "not_configured", when: "Mindtickle's key pair or tenant is unset" },
        ],
      },
      {
        method: "POST",
        path: "/api/evals/canary-wire/pull/step",
        summary: "Works on the running pull for up to four minutes, then returns how it stands.",
        access: "platform",
        token: true,
        notes:
          "Answers at once, with the pull unchanged, when another step holds it, and with null when no pull is running. Each step fetches learners' histories in order and saves every ten, so a step cut short loses little. One learner's history failing is noted and costs that learner; Mindtickle refusing the key pair fails the pull. Allows 300 seconds.",
        returns:
          '{ pull: { id, trigger: "manual" | "schedule", status: "running" | "succeeded" | "failed", message, done: number, total: number, error: string | null, startedAt, updatedAt, finishedAt: string | null, startedByName: string | null, working: boolean } | null }',
      },
    ],
  },
  {
    id: "evals",
    title: "eVals settings",
    endpoints: [
      {
        method: "GET",
        path: "/api/evals/employees",
        summary: "Lists the employees stored by the last HiBob sync, a page at a time.",
        access: "employeeSearch",
        token: true,
        notes:
          "Training administrators read it to pick a bootcamp's Additional Staff. fullName and reportsToName are first and last name as the person's email spells them (first.last@), using HiBob's spelling of each word it has, with the first name replaced by the preferred first name the person gave on the Pre-Bootcamp form, when nameChosen is true (their official name is not changed); HiBob's full name is kept only for an email that is not first.last. total counts every stored employee, whatever the search.",
        query: [
          {
            name: "match",
            type: `"all" | "person" | "manager"`,
            note: "What q searches. person: only the name and email, as the people pickers search. manager: the same, among those with someone still at the company reporting to them, as an event's Leader Choice picker searches. Default all.",
          },
          ...listQuery(EMPLOYEE_LIST.sorts, "the name, email, title, department, site, or the manager's name or email"),
        ],
        returns: `{ people: { id, email, fullName, nameChosen: boolean, title, department, site, reportsToEmail, reportsToName, startDate, activeEffectiveDate }[], ${PAGE_FIELDS}, total: number, syncedAt: ISO 8601 string | null }`,
        errors: [{ status: 400, error: "invalid_match", when: "match is not all, person or manager" }],
      },
      {
        method: "GET",
        path: "/api/evals/organization",
        summary: "Lists who the last HiBob sync found reporting up to the Organization Leader, a page at a time.",
        access: "platform",
        token: true,
        notes:
          "depth counts the links between a person and the leader, the leader included. managementChain is the emails of their managers, from the direct one up to and including the leader, joined with semicolons and no spaces. track is the one an administrator set by hand, if any; otherwise ignored for a title on the Ignored list, deferred when they started too close to the next bootcamp (see GET /api/evals/deferral-days), or else the Sales or Engineer list their title is on, or null for a title on no list. btcDate and intDate are the day of the latest BTC and INT they attended (a released class they were assessed in), null where there is none; btcScore and intScore are the mean of their assessments there, from 1 (poor) to 4 (outstanding), to one decimal place. The list is as of the last sync; current is false once a different leader has been set since, until the next sync runs. total counts everyone listed, whatever the search.",
        query: listQuery(ORGANIZATION_LIST.sorts, "the name, email, title, department, track, or the manager's name or email"),
        returns: `{ members: { email, fullName, title, department, reportsToEmail, reportsToName, track: "sales" | "engineer" | "ignored" | "exempt" | "deferred" | null, depth, leaderEmail, managementChain: string, btcDate, btcScore, intDate, intScore }[], ${PAGE_FIELDS}, total: number, leaderEmail: string | null, current: boolean }`,
      },
      {
        method: "GET",
        path: "/api/evals/titles",
        summary: "Lists the titles on the Sales, Engineer and Ignored lists, a page at a time.",
        access: "platform",
        token: true,
        query: [
          { name: "list", type: `"sales" | "engineer" | "ignored"`, note: "One list only. Default every list." },
          ...listQuery(TITLE_LIST.sorts, "the title or who added it"),
        ],
        returns: `{ titles: { id, list: "sales" | "engineer" | "ignored", title, createdAt, addedBy: string | null }[], ${PAGE_FIELDS} }`,
        errors: [{ status: 400, error: "invalid_list", when: "list is not one of the three" }],
      },
      {
        method: "POST",
        path: "/api/evals/titles",
        summary: "Adds titles to one list.",
        access: "platform",
        token: true,
        notes:
          "Titles are compared case-insensitively after collapsing whitespace. A title already on any list is reported in existing and not moved. Blank titles are dropped.",
        body: {
          kind: "json",
          fields: [
            { name: "list", type: `"sales" | "engineer" | "ignored"`, required: true },
            { name: "titles", type: "string[]", required: true, note: "1–500 titles, each up to 200 characters" },
          ],
        },
        returns: "{ added: string[], existing: { title, list }[] }",
        errors: [{ status: 400, error: "invalid", when: "the body does not parse" }],
      },
      {
        method: "PATCH",
        path: "/api/evals/titles/{id}",
        summary: "Renames a listed title, or moves it to another list.",
        access: "platform",
        token: true,
        params: [{ name: "id", type: "string", required: true, note: "UUID" }],
        body: {
          kind: "json",
          fields: [
            { name: "title", type: "string", required: true, note: "up to 200 characters" },
            { name: "list", type: `"sales" | "engineer" | "ignored"`, note: "omit to keep the current list" },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid", when: "the body does not parse, or the title is blank" },
          { status: 404, error: "not_found", when: "id is not a UUID, or no such title" },
          { status: 409, error: "duplicate", when: "another entry has that title; the body also carries its list" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/evals/titles/{id}",
        summary: "Removes a title from its list.",
        access: "platform",
        token: true,
        params: [{ name: "id", type: "string", required: true, note: "UUID" }],
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "id is not a UUID, or no such title" }],
      },
      {
        method: "GET",
        path: "/api/evals/assessments",
        summary: "Lists the assessments attendees can be scored on, a page at a time.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "criteria counts those still asked; submissions counts the attendees scored on it at any bootcamp. total counts every assessment, whatever the search.",
        query: [
          ...listQuery(ASSESSMENT_LIST.sorts, "the name"),
          { name: "active", type: `"1"`, note: "Only the assessments the eVals page offers; every assessment when omitted." },
        ],
        returns: `{ assessments: { id, name, stage: "bootcamp" | "intermediate", audience: "sales" | "engineer" | "both", active: boolean, weight: number, updatedAt, criteria: number, submissions: number }[], ${PAGE_FIELDS}, total: number }`,
      },
      {
        method: "GET",
        path: "/api/evals/assessments/unassigned-breakouts",
        summary: "Lists the breakouts at scheduled and active bootcamps that name no assessment.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "Ordered by the bootcamp's start date, then track, day and start; at most 100. total counts every such breakout. Their groups appear under no assessment's Assigned to me until one is picked on the session's Breakout Assignments.",
        returns: `{ breakouts: { id, name, track: "btc" | "int" | "btc_se" | "int_se", day: number, start: number, bootcampId, bootcampStartDate, bootcampStatus: "scheduled" | "active" }[], total: number }`,
      },
      {
        method: "POST",
        path: "/api/evals/assessments",
        summary: "Creates an assessment and its criteria.",
        access: "assessmentsAdmin",
        token: true,
        body: {
          kind: "json",
          fields: [
            { name: "name", type: "string", required: true, note: `up to ${EVALS_ASSESSMENT_LIMITS.name} characters` },
            { name: "stage", type: `"bootcamp" | "intermediate"`, required: true, note: "the session it scores" },
            { name: "audience", type: `"sales" | "engineer" | "both"`, required: true, note: "the tracks it scores" },
            { name: "active", type: "boolean", required: true, note: "whether the eVals page offers it" },
            {
              name: "weight",
              type: "number",
              note: `how much it counts in Live Sessions' weighted score against the session's other assessments, ${ASSESSMENT_WEIGHT.min} to ${ASSESSMENT_WEIGHT.max} to one decimal place; ${ASSESSMENT_WEIGHT.default} if omitted. Changing it re-scores everyone, past bootcamps included`,
            },
            {
              name: "criteria",
              type: "{ id?: string, name: string, description?: string }[]",
              required: true,
              note: `1 to ${EVALS_ASSESSMENT_LIMITS.criteria}, in the order they are asked; a name up to ${EVALS_ASSESSMENT_LIMITS.criterionName} characters, a description up to ${EVALS_ASSESSMENT_LIMITS.description}`,
            },
          ],
        },
        returns: "{ id }",
        errors: [{ status: 400, error: "invalid", when: "the body is not that shape, or a criterion has an id" }],
      },
      {
        method: "GET",
        path: "/api/evals/assessments/{id}",
        summary: "Reads one assessment and the criteria it still asks, in order.",
        access: "assessmentsAdmin",
        token: true,
        notes: "scored says some submission holds a score against that criterion, so removing it retires it rather than deleting it.",
        params: [{ name: "id", type: "string", required: true, note: "UUID" }],
        returns: `{ id, name, stage, audience, active, weight, createdAt, updatedAt, submissions: number, criteria: { id, name, description, scored: boolean }[] }`,
        errors: [{ status: 404, error: "not_found", when: "id is not a UUID, or no such assessment" }],
      },
      {
        method: "PUT",
        path: "/api/evals/assessments/{id}",
        summary: "Replaces an assessment's fields and criteria.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "A criterion sent with its id is kept, renamed and moved as given; one sent without an id is added; one left out is deleted if nobody has been scored on it, or else retired, so it is no longer asked but the scores given against it remain. Submissions keep the names they were scored under. Once anyone has been scored on it, stage and audience cannot change. An attendee scored before a criterion was added shows as needing rescoring.",
        params: [{ name: "id", type: "string", required: true, note: "UUID" }],
        body: {
          kind: "json",
          fields: [
            { name: "name", type: "string", required: true, note: `up to ${EVALS_ASSESSMENT_LIMITS.name} characters` },
            { name: "stage", type: `"bootcamp" | "intermediate"`, required: true, note: "the session it scores" },
            { name: "audience", type: `"sales" | "engineer" | "both"`, required: true, note: "the tracks it scores" },
            { name: "active", type: "boolean", required: true, note: "whether the eVals page offers it" },
            {
              name: "weight",
              type: "number",
              note: `how much it counts in Live Sessions' weighted score against the session's other assessments, ${ASSESSMENT_WEIGHT.min} to ${ASSESSMENT_WEIGHT.max} to one decimal place; ${ASSESSMENT_WEIGHT.default} if omitted. Changing it re-scores everyone, past bootcamps included`,
            },
            {
              name: "criteria",
              type: "{ id?: string, name: string, description?: string }[]",
              required: true,
              note: `1 to ${EVALS_ASSESSMENT_LIMITS.criteria}, in the order they are asked; a name up to ${EVALS_ASSESSMENT_LIMITS.criterionName} characters, a description up to ${EVALS_ASSESSMENT_LIMITS.description}`,
            },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape, or a criterion id is not one it still asks" },
          { status: 404, error: "not_found", when: "id is not a UUID, or no such assessment" },
          { status: 409, error: "locked", when: "stage or audience changes on an assessment someone has been scored on" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/evals/assessments/{id}",
        summary: "Removes an assessment nobody has been scored on.",
        access: "assessmentsAdmin",
        token: true,
        notes: "One with scores is kept; set active to false with PUT instead.",
        params: [{ name: "id", type: "string", required: true, note: "UUID" }],
        returns: "{ ok: true }",
        errors: [
          { status: 404, error: "not_found", when: "id is not a UUID, or no such assessment" },
          { status: 409, error: "has_scores", when: "someone has been scored or recorded on it" },
        ],
      },
      {
        method: "GET",
        path: "/api/evals/slack-contacts",
        summary: "Lists the Additional Slack Contacts, a page at a time.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "These people are added to the Slack messages sent to each attendee's team at the end of a bootcamp, after the attendee's management chain, and to each attendee's private channel from the Slack button on their Live Sessions card (POST /api/reporting/bootcamp/people/{key}/slack). fullName is their name in the employee list now, and empty only if it has none. total counts every contact, whatever the search.",
        query: listQuery(SLACK_CONTACT_LIST.sorts, "the name, the email or who added them"),
        returns: `{ contacts: { id, email, fullName, createdAt, addedBy: string | null }[], ${PAGE_FIELDS}, total: number }`,
      },
      {
        method: "POST",
        path: "/api/evals/slack-contacts",
        summary: "Adds one Additional Slack Contact.",
        access: "assessmentsAdmin",
        token: true,
        notes:
          "The email is lowercased and must belong to someone at Harness, in the employee list from the last HiBob sync: anyone the app reaches in Slack is in HiBob. fullName is their name there.",
        body: {
          kind: "json",
          fields: [{ name: "email", type: "string", required: true, note: "up to 320 characters" }],
        },
        returns: "{ id, email, fullName }",
        errors: [
          { status: 400, error: "invalid", when: "the body does not parse, or email is not an email address" },
          { status: 400, error: "not_employee", when: "nobody at Harness in the employee list has that email" },
          { status: 409, error: "duplicate", when: "that email is already a contact" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/evals/slack-contacts/{id}",
        summary: "Removes one Additional Slack Contact.",
        access: "assessmentsAdmin",
        token: true,
        params: [{ name: "id", type: "string", required: true, note: "UUID" }],
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "id is not a UUID, or no such contact" }],
      },
      {
        method: "GET",
        path: "/api/evals/hibob/sync",
        summary: "Lists the HiBob sync log a page at a time, newest first.",
        access: "platform",
        token: true,
        notes:
          "A run that has said running for over 10 minutes is shown as failed, and running is false for it. running says whether a sync is under way, whichever page is asked for. The HiBob token itself is never returned.",
        query: listQuery(HIBOB_SYNC_LIST.sorts, "who started it, the trigger, the status or the error", "desc"),
        returns: `{ runs: { id, trigger: "schedule" | "manual", triggeredBy: string | null, status: "running" | "succeeded" | "failed", startedAt, finishedAt, employeeCount, skipped, error }[], ${PAGE_FIELDS}, running: boolean, serviceUser: string | null }`,
      },
      {
        method: "POST",
        path: "/api/evals/hibob/sync",
        summary: "Syncs every active employee from HiBob now.",
        access: "platform",
        token: true,
        notes:
          "Calls HiBob and replaces the whole employees table in one transaction, so a failed sync leaves the previous one in place. Can take several seconds; the route allows 180. Every attempt, failed or not, is logged in the sync history.",
        returns: "{ count: number, skipped: number }",
        errors: [
          { status: 409, error: "already_running", when: "another sync is running" },
          { status: 409, error: "not_configured", when: "the deployment has no HiBob service user or token" },
          { status: 422, error: "rejected", when: "HiBob refused the credentials; detail says more" },
          { status: 502, error: "unreachable", when: "HiBob could not be reached; detail says more" },
          { status: 502, error: "bad_response", when: "HiBob answered with an error or no employee list; detail says more" },
        ],
      },
      {
        method: "GET",
        path: "/api/evals/workday/sync",
        summary: "Lists the Workday sync log a page at a time, newest first.",
        access: "platform",
        token: true,
        notes:
          "A run that has said running for over 10 minutes is shown as failed, and running is false for it. running says whether a sync is under way, whichever page is asked for. clientId is the Workday API client the deployment syncs with, or null when Workday is not configured; its secret and refresh token are never returned.",
        query: listQuery(WORKDAY_SYNC_LIST.sorts, "who started it, the trigger, the status or the error", "desc"),
        returns: `{ runs: { id, trigger: "schedule" | "manual", triggeredBy: string | null, status: "running" | "succeeded" | "failed", startedAt, finishedAt, employeeCount, skipped, error }[], ${PAGE_FIELDS}, running: boolean, clientId: string | null }`,
      },
      {
        method: "POST",
        path: "/api/evals/workday/sync",
        summary: "Syncs every worker in Workday's Sales Bootcamp report now.",
        access: "platform",
        token: true,
        notes:
          "Exchanges the deployment's refresh token for an access token, reads the report, and updates the stored workers in one transaction, so a failed sync leaves the previous one in place. Nothing else in the app reads them yet: HiBob is still the source of truth. Can take several seconds; the route allows 180. Every attempt, failed or not, is logged in the sync history.",
        returns: "{ count: number, skipped: number }",
        errors: [
          { status: 409, error: "already_running", when: "another sync is running" },
          { status: 409, error: "not_configured", when: "the deployment has no Workday report address or API client" },
          { status: 422, error: "rejected", when: "Workday refused the credentials; detail says more" },
          { status: 502, error: "unreachable", when: "Workday could not be reached; detail says more" },
          { status: 502, error: "bad_response", when: "Workday answered with an error or no Report_Entry list; detail says more" },
        ],
      },
      {
        method: "GET",
        path: "/api/evals/workday/employees",
        summary: "Lists the workers stored by the last Workday sync, a page at a time.",
        access: "platform",
        token: true,
        notes:
          "Only workers still in the report are listed. managerEmail is empty for someone who reports to nobody. workerType is Employee or Contingent Worker; employeeType is empty for a contingent worker. total counts every listed worker, whatever the search.",
        query: listQuery(WORKDAY_EMPLOYEE_LIST.sorts, "the name, email, title, department, location, manager's email or worker type"),
        returns: `{ people: { email, fullName, title, department, location, managerEmail, startDate, activeEffectiveDate, workerType, employeeType }[], ${PAGE_FIELDS}, total: number, syncedAt: ISO 8601 string | null }`,
      },
      {
        method: "PUT",
        path: "/api/evals/org-leader",
        summary: "Sets the Organization Leader whose reports eVals draws attendees from.",
        access: "platform",
        token: true,
        body: {
          kind: "json",
          fields: [{ name: "email", type: "string", required: true, note: "an employee from the last HiBob sync; stored lowercased" }],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid", when: "email is missing or malformed" },
          { status: 400, error: "not_an_employee", when: "the last HiBob sync did not import that email" },
        ],
      },
      {
        method: "GET",
        path: "/api/evals/candidate-cutoffs",
        summary: "Gets the date cutoffs on who in the org counts as a bootcamp or intermediate candidate.",
        access: "platform",
        token: true,
        notes:
          "A candidate's HiBob start date must be on or after startDateOnOrAfter, or blank; their HiBob active effective date must be after activeEffectiveDateAfter, and not blank. null means that cutoff is off. Until one is saved, each is the Google Sheet's: 2025-04-01 and 2026-01-01.",
        returns: `{ startDateOnOrAfter: "YYYY-MM-DD" | null, activeEffectiveDateAfter: "YYYY-MM-DD" | null }`,
      },
      {
        method: "PUT",
        path: "/api/evals/candidate-cutoffs",
        summary: "Sets either or both candidate date cutoffs.",
        access: "platform",
        token: true,
        notes: "A field left out keeps its value. The Cohort tab uses the new cutoffs at once; no sync is needed.",
        body: {
          kind: "json",
          fields: [
            { name: "startDateOnOrAfter", type: `"YYYY-MM-DD" | null`, note: "null turns the cutoff off" },
            { name: "activeEffectiveDateAfter", type: `"YYYY-MM-DD" | null`, note: "null turns the cutoff off" },
          ],
        },
        returns: `{ startDateOnOrAfter: "YYYY-MM-DD" | null, activeEffectiveDateAfter: "YYYY-MM-DD" | null }, as saved`,
        errors: [
          {
            status: 400,
            error: "invalid",
            when: "neither field is given, a date is not a real YYYY-MM-DD day, or the body has another field",
          },
        ],
      },
      {
        method: "GET",
        path: "/api/evals/deferral-days",
        summary: "Gets the deferral window: how close to the next bootcamp someone can start and still be put in it.",
        access: "platform",
        token: true,
        notes:
          "Someone whose HiBob start date is fewer than days before bootcampStart, or after it, is on the deferred track rather than their title list's; an ignored title or a track set by hand still comes first. A blank start date is never deferred. 0 turns deferral off. Until one is saved, days is the Google Sheet's 14. bootcampStart is the active bootcamp's start, else the soonest scheduled one starting today or later, or null when there is none, which also leaves no one deferred.",
        returns: `{ days: number, bootcampStart: "YYYY-MM-DD" | null }`,
      },
      {
        method: "PUT",
        path: "/api/evals/deferral-days",
        summary: "Sets the deferral window, and retracks the org by it at once.",
        access: "platform",
        token: true,
        notes:
          "Every org member's track is worked out again rather than at the next sync; retracked counts those whose track changed. Creating, editing or deleting a bootcamp does the same.",
        body: {
          kind: "json",
          fields: [{ name: "days", type: "integer", required: true, note: "0 to 365; 0 turns deferral off" }],
        },
        returns: `{ days: number, bootcampStart: "YYYY-MM-DD" | null, retracked: number }`,
        errors: [
          { status: 400, error: "invalid", when: "days is missing, not a whole number from 0 to 365, or the body has another field" },
        ],
      },
    ],
  },
  {
    id: "platform",
    title: "Platform",
    endpoints: [
      {
        method: "GET",
        path: "/api/settings/domains",
        summary: "Lists the email domains allowed to sign in, those added here a page at a time.",
        access: "platform",
        token: true,
        notes:
          "fromEnvironment comes from AUTH_ALLOWED_EMAIL_DOMAINS, cannot be changed through the API, and is returned whole whatever the query: the search and the paging apply to domains only.",
        query: listQuery(DOMAIN_LIST.sorts, "the domain, the note or who added it"),
        returns: `{ domains: { id, domain, note, createdAt, addedBy: string | null }[], ${PAGE_FIELDS}, fromEnvironment: string[] }`,
      },
      {
        method: "POST",
        path: "/api/settings/domains",
        summary: "Adds a sign-in domain.",
        access: "platform",
        token: false,
        notes: "The domain is lowercased, and anything up to an @ is dropped, so an email address works too.",
        body: {
          kind: "json",
          fields: [
            { name: "domain", type: "string", required: true, note: "up to 253 characters" },
            { name: "note", type: "string", note: "up to 200 characters" },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid", when: "the body does not parse, or the domain is not a valid domain" },
          { status: 409, error: "duplicate", when: "the domain is already listed" },
          { status: 409, error: "self_lockout", when: "the change would leave you unable to sign in" },
        ],
      },
      {
        method: "PATCH",
        path: "/api/settings/domains/{id}",
        summary: "Changes a sign-in domain and its note.",
        access: "platform",
        token: false,
        notes: "Sending no note clears it.",
        params: [{ name: "id", type: "string", required: true }],
        body: {
          kind: "json",
          fields: [
            { name: "domain", type: "string", required: true, note: "up to 253 characters" },
            { name: "note", type: "string", note: "up to 200 characters" },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid", when: "the body does not parse, or the domain is not a valid domain" },
          { status: 404, error: "not_found", when: "no such domain" },
          { status: 409, error: "duplicate", when: "another entry has that domain" },
          { status: 409, error: "self_lockout", when: "the change would leave you unable to sign in" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/settings/domains/{id}",
        summary: "Removes a sign-in domain.",
        access: "platform",
        token: false,
        notes: "People on that domain can no longer sign in, unless another rule still allows them.",
        params: [{ name: "id", type: "string", required: true }],
        returns: "{ ok: true }",
        errors: [
          { status: 404, error: "not_found", when: "no such domain" },
          { status: 409, error: "self_lockout", when: "the change would leave you unable to sign in" },
        ],
      },
      {
        method: "GET",
        path: "/api/settings/frame-domains",
        summary: "Lists the sites allowed to show the app in a frame, a page at a time.",
        access: "platform",
        token: true,
        notes:
          "Every page's Content-Security-Policy is frame-ancestors 'self' plus each of these domains and its subdomains; with none, only the app's own pages may frame it.",
        query: listQuery(FRAME_DOMAIN_LIST.sorts, "the domain, the note or who added it"),
        returns: `{ domains: { id, domain, note, createdAt, addedBy: string | null }[], ${PAGE_FIELDS} }`,
      },
      {
        method: "POST",
        path: "/api/settings/frame-domains",
        summary: "Allows a site to show the app in a frame.",
        access: "platform",
        token: false,
        notes:
          "The domain is lowercased, and a URL or a leading *. is reduced to its domain. Subdomains are always allowed with it. Other instances pick the change up within 30 seconds.",
        body: {
          kind: "json",
          fields: [
            { name: "domain", type: "string", required: true, note: "up to 253 characters" },
            { name: "note", type: "string", note: "up to 200 characters" },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid", when: "the body does not parse, or the domain is not a valid domain" },
          { status: 409, error: "duplicate", when: "the domain is already listed" },
        ],
      },
      {
        method: "PATCH",
        path: "/api/settings/frame-domains/{id}",
        summary: "Changes a frame domain and its note.",
        access: "platform",
        token: false,
        notes: "Sending no note clears it.",
        params: [{ name: "id", type: "string", required: true }],
        body: {
          kind: "json",
          fields: [
            { name: "domain", type: "string", required: true, note: "up to 253 characters" },
            { name: "note", type: "string", note: "up to 200 characters" },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid", when: "the body does not parse, or the domain is not a valid domain" },
          { status: 404, error: "not_found", when: "no such domain" },
          { status: 409, error: "duplicate", when: "another entry has that domain" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/settings/frame-domains/{id}",
        summary: "Stops a site from showing the app in a frame.",
        access: "platform",
        token: false,
        notes: "Frames already open keep the page they loaded; the next page they load is refused.",
        params: [{ name: "id", type: "string", required: true }],
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "no such domain" }],
      },
      {
        method: "GET",
        path: "/api/settings/val-channels",
        summary: "Lists the Slack channels Val answers in, a page at a time.",
        access: "platform",
        token: true,
        notes:
          "Val answers a direct message, and a message that tags it in one of these channels; anywhere else it says only that it cannot respond there. Channels are kept by name, as Slack shows it.",
        query: listQuery(VAL_CHANNEL_LIST.sorts, "the channel's name, the note or who added it"),
        returns: `{ channels: { id, name, note, createdAt, addedBy: string | null }[], ${PAGE_FIELDS} }`,
      },
      {
        method: "POST",
        path: "/api/settings/val-channels",
        summary: "Lets Val answer in a Slack channel.",
        access: "platform",
        token: true,
        notes: "The name is lowercased and a leading # dropped. Val must also be in the channel to see a message there.",
        body: {
          kind: "json",
          fields: [
            { name: "name", type: "string", required: true, note: "lowercase letters, digits, - and _, up to 80 characters" },
            { name: "note", type: "string", note: "up to 200 characters" },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid", when: "the name is not a Slack channel name" },
          { status: 409, error: "duplicate", when: "the channel is already listed" },
        ],
      },
      {
        method: "PATCH",
        path: "/api/settings/val-channels/{id}",
        summary: "Changes a channel Val answers in, and its note.",
        access: "platform",
        token: true,
        notes: "Sending no note clears it.",
        params: [{ name: "id", type: "string", required: true }],
        body: {
          kind: "json",
          fields: [
            { name: "name", type: "string", required: true, note: "lowercase letters, digits, - and _, up to 80 characters" },
            { name: "note", type: "string", note: "up to 200 characters" },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid", when: "the name is not a Slack channel name" },
          { status: 404, error: "not_found", when: "no such channel" },
          { status: 409, error: "duplicate", when: "another entry has that name" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/settings/val-channels/{id}",
        summary: "Stops Val answering in a Slack channel.",
        access: "platform",
        token: true,
        notes: "Val then tells anyone who tags it there that it cannot respond in that channel.",
        params: [{ name: "id", type: "string", required: true }],
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "no such channel" }],
      },
      {
        method: "GET",
        path: "/api/backups",
        summary: "Lists this deployment's Cloud SQL backups, newest first.",
        access: "platform",
        token: false,
        notes: "Reads up to 50 backups from the Cloud SQL Admin API.",
        returns: "{ backups: { id, type, status, startTime, endTime, location, description, error }[] }",
        errors: [
          { status: 503, error: "not_configured", when: "GCP_ADMIN_PROJECT_ID or CLOUD_SQL_INSTANCE is unset" },
          { status: 502, error: "permission_denied", when: "Cloud SQL refused the app's credentials" },
          { status: 502, error: "unavailable", when: "Cloud SQL failed for another reason" },
        ],
      },
      {
        method: "POST",
        path: "/api/backups",
        summary: "Takes an on-demand backup of this deployment's database.",
        access: "platform",
        token: false,
        notes: "Starts the backup and returns; it finishes in Cloud SQL. The action is written to the audit log.",
        body: {
          kind: "json",
          fields: [
            {
              name: "description",
              type: "string",
              note: 'up to 255 characters; defaults to "On demand — {your email}"',
            },
          ],
        },
        returns: "202 { ok: true }",
        errors: [
          { status: 400, error: "invalid_body", when: "description is over 255 characters" },
          { status: 503, error: "not_configured", when: "GCP_ADMIN_PROJECT_ID or CLOUD_SQL_INSTANCE is unset" },
          { status: 502, error: "permission_denied", when: "Cloud SQL refused the app's credentials" },
          { status: 502, error: "unavailable", when: "Cloud SQL failed for another reason" },
        ],
      },
      {
        method: "POST",
        path: "/api/backups/{id}/restore",
        summary: "Restores this deployment's database from a backup.",
        access: "platform",
        token: false,
        notes:
          "Overwrites the whole database, including sessions, with the backup. Irreversible. Workshops created since the backup that still hold cloud resources lose their only record; they are returned as stranded. The attempt is written to the audit log before it runs.",
        params: [{ name: "id", type: "string", required: true, note: "the backup run id" }],
        body: {
          kind: "json",
          fields: [
            {
              name: "confirmation",
              type: "string",
              required: true,
              note: "must be this deployment's Cloud SQL instance name",
            },
          ],
        },
        returns: "202 { ok: true, stranded: { id, name }[] }",
        errors: [
          { status: 400, error: "invalid_body", when: "confirmation is missing" },
          { status: 400, error: "confirmation_mismatch", when: "confirmation is not the instance name" },
          { status: 404, error: "not_found", when: "no such backup" },
          { status: 409, error: "not_restorable", when: "the backup did not succeed" },
          { status: 503, error: "not_configured", when: "GCP_ADMIN_PROJECT_ID or CLOUD_SQL_INSTANCE is unset" },
          { status: 502, error: "permission_denied", when: "Cloud SQL refused the app's credentials" },
          { status: 502, error: "unavailable", when: "Cloud SQL failed for another reason" },
        ],
      },
      {
        method: "GET",
        path: "/api/backups/production",
        summary: "Lists production's backups, on a deployment that can import them.",
        access: "platform",
        token: false,
        notes: "Only QA has this. Production, and anywhere not configured for it, answers 404.",
        returns: "{ backups: { id, type, status, startTime, endTime, location, description, error }[] }",
        errors: [
          { status: 404, error: "not_found", when: "this deployment cannot import production backups" },
          { status: 502, error: "permission_denied", when: "Cloud SQL refused the app's credentials" },
          { status: 502, error: "unavailable", when: "Cloud SQL failed for another reason" },
        ],
      },
      {
        method: "POST",
        path: "/api/backups/production/{id}/import",
        summary: "Replaces this deployment's database with one of production's backups.",
        access: "platform",
        token: false,
        notes:
          "QA only. Starts a tf-runner job that pauses QA's reaper and provisioner, backs QA up, restores the production backup, and calls the finish step. Overwrites QA's whole database; progress is in the job's logs. Refused while any QA event holds cloud resources. The action is written to the audit log.",
        params: [{ name: "id", type: "string", required: true, note: "the production backup run id" }],
        body: {
          kind: "json",
          fields: [
            {
              name: "confirmation",
              type: "string",
              required: true,
              note: "must be this (QA's) Cloud SQL instance name, not production's",
            },
          ],
        },
        returns: "202 { ok: true, execution: string | null }",
        errors: [
          { status: 404, error: "not_found", when: "this deployment cannot import, or no such backup" },
          { status: 400, error: "invalid_body", when: "confirmation is missing" },
          { status: 400, error: "confirmation_mismatch", when: "confirmation is not this instance's name" },
          { status: 409, error: "not_restorable", when: "the backup did not succeed" },
          { status: 409, error: "runs_hold_resources", when: "workshops here still hold cloud resources; holding lists them" },
          { status: 503, error: "not_configured", when: "AUTH_URL or TF_RUNNER_JOB is unset" },
          { status: 502, error: "permission_denied", when: "Google Cloud refused the app's credentials" },
          { status: 502, error: "unavailable", when: "Cloud SQL or Cloud Run failed for another reason" },
        ],
      },
    ],
  },
  {
    id: "audit",
    title: "Audit trail",
    endpoints: [
      {
        method: "GET",
        path: "/api/audit",
        summary:
          "Lists the audit trail a page at a time: every change made through the API, every sign-in, and what the runner did on its own.",
        access: "platform",
        token: true,
        notes:
          "A request refused with 401 is not recorded, and nor is a GET or a POST that changes nothing. Request bodies are stored with secret-looking fields redacted.",
        query: [
          ...listQuery(AUDIT_LIST.sorts, "who, action, summary, path, target, address, outcome or detail", "desc"),
          {
            name: "activity",
            type: "string",
            note: 'An area of the app: an API reference group id such as "users", or "other" for sign-ins and the runner. Default every area.',
          },
          { name: "system", type: '"0"', note: "0 hides the rows the app wrote on its own (the scheduler, the runner). Default shown." },
          { name: "user", type: '"0"', note: "0 hides the rows someone caused, signed in or not. Default shown." },
        ],
        returns: `{ events: { id, at: ISO 8601 string, actorId: string | null, actorName: string | null, actorEmail: string | null, via: "session" | "token" | "system" | "anonymous", action, summary, path: string | null, target: string | null, targetLabel: string | null, status: number | null, outcome: "succeeded" | "denied" | "failed", detail: object | null, ip: string | null }[], ${PAGE_FIELDS} }`,
      },
    ],
  },
  {
    id: "internal",
    title: "Internal",
    endpoints: [
      {
        method: "GET",
        path: "/api/auth/{...nextauth}",
        summary: "Auth.js sign-in, callback and session endpoints, and the one OAuth callback every connection returns to.",
        access: "internal",
        token: false,
        notes:
          "GET /api/auth/callback/google is the only redirect URI any provider needs: Google sign-in, Connect Google account (GET /api/evals/google-meetings/connect), Connect Zoom user (GET /api/evals/google-meetings/zoom/connect) and Add to Slack (GET /api/cohorts/slack/install) all return to it. A state that starts wo. is a connection, and is handled here for a signed-in session only (401 without one, 403 without the role the connection needs, 400 for a purpose it does not know, 503 when the provider is not configured), redirecting back to the page that started it; any other state is Auth.js's sign-in. GET /api/auth/callback/guest-link is where an emailed sign-in link lands. POST /api/auth/signin/guest-link (the sign-in page's email form) asks for one; it always redirects to /signin/check-email and sends a link only to an address named on an event (Additional Staff or roster) that does not sign in by an allowed domain or Google, at most one every two minutes. The link works once and lasts an hour, is refused when the address is no longer on an event, and is sent through Gmail by the Google account connected under External Connectors (reconnect it once so it grants gmail.send). Each send and each sign-in is audited.",
        returns: "handled by Auth.js, or a redirect back to the page a connection started from",
      },
      {
        method: "POST",
        path: "/api/auth/{...nextauth}",
        summary: "Auth.js sign-in, callback and session endpoints.",
        access: "internal",
        token: false,
        returns: "handled by Auth.js",
      },
      {
        method: "POST",
        path: "/api/settings/timed-jobs/tick",
        summary: "Starts each of the app's own timed jobs that has fallen due, for Cloud Scheduler.",
        access: "internal",
        token: false,
        notes:
          "Called every five minutes. Accepts only a Google-signed OIDC token for TIMED_JOBS_AUDIENCE from the TIMED_JOBS_INVOKER service account; either unset refuses every call. Starts, side by side, every job GET /api/settings/timed-jobs lists with via \"dispatcher\" whose schedule fell due in the last 30 minutes and after the time it was last started for; that time is claimed first, so a retried or doubled call starts nothing twice, and a time missed by more than 30 minutes is skipped rather than run late. Each job runs the same code as its Sync Now button, logged with trigger schedule: the HiBob sync and then the cohort Slack sync as POST /api/cohorts/slack/sync runs it, with the day's intake form reminders; the Google Meetings sync as POST /api/evals/google-meetings/sync without preview, so a dry run while the sync is not live and on the test group's invites while it is on; and a step of the Canary Wire's pull. A job switched off is recorded as skipped and answers { skipped: \"off\" }. Answers 502, with the same body, if any job it started failed, so Cloud Scheduler's history shows it. Allows 300 seconds.",
        returns:
          "{ ran: { key: string, status: number, body: <as that job's own route answers, or { skipped: string }> }[] }; an empty ran when nothing was due",
        errors: [{ status: 401, error: "unauthorized", when: "the OIDC token is missing, invalid or from someone else" }],
      },
      {
        method: "POST",
        path: "/api/slack/commands",
        summary: "Answers Slack's /val slash command with the upcoming bootcamps, as the Welcome page lists them.",
        access: "internal",
        token: false,
        changesNothing: true,
        notes:
          "Accepts only a form-encoded post (with a command field, such as /val) signed by Slack with SLACK_SIGNING_SECRET (the X-Slack-Signature and X-Slack-Request-Timestamp headers, within five minutes); unset, every call is refused. /val answers up to 12 bootcamps not yet over, soonest first, in a reply only the person who asked sees; any other command is told to try /val. Set the command's Request URL in the Slack app to this path.",
        returns: '{ response_type: "ephemeral", text: string }',
        errors: [{ status: 401, error: "unauthorized", when: "the signature is missing, wrong or stale" }],
      },
      {
        method: "POST",
        path: "/api/slack/events",
        summary: "Receives Slack's Events API: a message that tags Val, or a direct message to Val, answered at once.",
        access: "internal",
        token: false,
        notes:
          "Accepts only a JSON post signed by Slack with SLACK_SIGNING_SECRET (the X-Slack-Signature and X-Slack-Request-Timestamp headers, within five minutes); unset, every call is refused. A url_verification answers its challenge. Subscribed: app_mention and message.im; any other event is left alone, as are bots, edits and people from another organization's workspace. Each message is claimed once on its channel and ts, so a direct message that also tags Val, a retry and the Team Notifications replies timed job never answer it twice. In a channel not on /api/settings/val-channels, Val only answers that it cannot respond there. In the thread of a Team Notifications message posted in the last week, while Team Notifications are on, a reply asking for a track change is read by Claude against the people that message named and sets each one to Sales, Engineer or Deferred for that person alone, if the asker is a Training administrator; each track set writes an audit row via slack. Anything else, while the Val assistant is on, is answered as a question by Claude with read-only lookups, limited to what the asker could see in the app: people by part of a name in their own org (the whole company, if they may search employees), the current cohort, upcoming bootcamps, whole-number scores from released bootcamps, and any other GET in this reference that takes a token, read as the asker with credentials hidden (never GET /api/attend/{id}, GET /api/cloud-status or GET /api/contribute/accounts/{tokenId}/scopes); in a direct message the answer goes in a thread on the question. Does nothing while Slack is in dry run. The request body is not kept in the audit trail. Answers 200 once signed, even when handling failed, since a retry would find the message already claimed. Set the app's Event Subscriptions Request URL to this path. Allows 60 seconds.",
        returns:
          '{ challenge: string } for url_verification; otherwise { ok: boolean, outcome: "answered" | "unanswered" | "refused" | "quiet" | "changed" | "unclear" | "ignored" | "not_admin" | "failed" | "not_ours" | "skipped" | "already_handled" }',
        errors: [
          { status: 400, error: "invalid", when: "the signed body is not JSON" },
          { status: 401, error: "unauthorized", when: "the signature is missing, wrong or stale" },
        ],
      },
      {
        method: "POST",
        path: "/api/backups/production/finish",
        summary: "Finishes a production import, called by the import job.",
        access: "internal",
        token: false,
        notes:
          "Accepts only a Google-signed OIDC token for PRODUCTION_IMPORT_AUDIENCE from the PRODUCTION_IMPORT_INVOKER service account. Runs every migration, deletes production's sessions, invites, API tokens and Harness credentials, clears imported attendee passwords, revokes everyone's access, then restores the snapshot users' roles and Google sign-in links. Allows 300 seconds.",
        body: {
          kind: "json",
          fields: [
            { name: "backupId", type: "string", required: true, note: "digits only" },
            { name: "actor", type: "string", required: true, note: "who started the import" },
            {
              name: "snapshot[]",
              type: "object[]",
              required: true,
              note: "QA's users before the restore: id, email, name, image, workshopRole, trainingRole, assessmentsRole, irisRole, eventsRole, isPlatformAdmin, calendarScope, accounts[]",
            },
          ],
        },
        returns: "{ migrations: string[], attendeePasswordsCleared: number, usersRestored: number, usersAdded: number }",
        errors: [
          { status: 401, error: "unauthorized", when: "not QA, or the OIDC token is missing, invalid or from someone else" },
          { status: 400, error: "invalid_body", when: "the body does not parse" },
          { status: 500, error: "finish_failed", when: "a migration or the clean-up failed; detail has the message" },
        ],
      },
    ],
  },
];
