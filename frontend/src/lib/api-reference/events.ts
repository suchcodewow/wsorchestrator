import { CHECKLIST_LIMITS, EVENT_LIMITS, INTAKE_LIMITS, SCHEDULE_LIMITS, SURVEY_LIMITS } from "@/db/schema";
import { EVENT_FIELDS, OPERATORS } from "@/lib/events/fields";
import {
  EVENT_MEETING_CHANGE_LIST,
  EVENT_MEETING_RUN_LIST,
  SLACK_SYNC_CHANGE_LIST,
  SLACK_SYNC_LIST,
  EVENT_LIST,
  EVENT_ROSTER_LIST,
  EVENT_RSVP_LIST,
  EVENT_RULE_GROUP_LIST,
  EVENT_TEMPLATE_LIST,
  SESSION_COMMENT_LIST,
  SESSION_TYPE_LIST,
} from "@/lib/list-specs";
import { PAGE_SIZE } from "@/lib/paging";
import { CHECKLIST_ITEM_ROW } from "./account";
import { SESSION_LOOK_FIELDS, SESSION_TYPE_SHAPE } from "./admin";
import { PAGE_FIELDS, listQuery } from "./paging";
import type { EndpointGroup, Field } from "./types";

const EVENT_ID: Field = { name: "id", type: "string", required: true, note: "the event's id" };
const SESSION_ID: Field = { name: "sessionId", type: "string", required: true, note: "the session's id" };

const TRACK_SHAPE =
  "{ id, name, startDate, endDate, startDay: number, days: number, hotel: boolean, spaces: { required: { id, name }[], optional: { id, name }[], ignored: { id, name }[] }, leaders: { email, name: string | null }[], sessions: number }";
const STAFF_SHAPE = '{ email, level: "view" | "edit" | "admin", name: string | null }';
const QUESTION_SHAPE =
  '{ id, kind: "short" | "paragraph" | "choice" | "checkboxes" | "dropdown", title, description, required: boolean, options: string[], other: boolean, sensitive: boolean }';
/** A session as the Training scheduler holds it; on an event, `track` is the event track's id and there are no breakouts. */
const SESSION_SHAPE =
  '{ id, track: string, day: number, start: number, minutes: number, lane: number, kind: "main" | "breakout" | "unstructured", audience: "both" | "general", typeId: string | null, name, description, emoji, color, roomId: string | null, assessmentId: null, noAssessment: boolean, staff: { email, fullName, leader: boolean, roomId: string | null }[], comments: number, largestGroup: number, assigned: string[], updatedAt }';
const COMMENT_SHAPE = "{ id, body, authorId: string | null, authorName, authorEmail, createdAt, mentions: { email, fullName }[] }";
const CLASH_SHAPE =
  '{ sessionId, name, track: string, day: number, start: number, end: number, what: { kind: "person", email, fullName } | { kind: "room", roomId } | { kind: "audience", group }, where?: string }';
const ROSTER_SHAPE =
  '{ id, email: string | null, external: boolean, name, firstName, lastName, role, department, site, source: "rule" | "added" | "leader", attendance: "required" | "optional", attendancePinned: boolean, excluded: boolean, left: boolean, tracks: string[], trackAttendance: Record<trackId, "required" | "optional">, tracksPinned: boolean, notes, rsvp: boolean | null, declineReason, hotelWindow: { from, to } | null (the days they may check in and out), hotelArrival: string | null, hotelDeparture: string | null (what an organizer set, else what they picked), hotelSet: boolean (an organizer set them), addedAt, updatedAt }';
const RULE_SHAPE = "{ id, field, operator, values: string[] }";
const CHECKLIST_DAY: Field[] = [
  EVENT_ID,
  { name: "track", type: "string", required: true, note: "one of the event's track ids" },
  { name: "day", type: "number", required: true, note: "the day of that track, from 1" },
];
const EVENT_SURVEY_DAY_SHAPE = "{ track, day: number, assigned: number, answered: number }";

const fieldList = Object.entries(EVENT_FIELDS)
  .map(([id, f]) => `${id} (${f.kind}: ${OPERATORS[f.kind].map((o) => o.id).join(", ")})`)
  .join("; ");

const EVENT_BODY: Field[] = [
  { name: "name", type: "string", required: true, note: `up to ${EVENT_LIMITS.name} characters` },
  { name: "location", type: "string", note: 'the IANA time zone it is held in, such as "America/Chicago"; blank for none' },
  {
    name: "earlyArrival",
    type: "boolean",
    note: "whether attendees far from its time zone may check in two days before their first track, not one; default false",
  },
  {
    name: "earlyArrivalZones",
    type: "number",
    note: "how many time zones away that is, 0 to 14: their UTC offset from the event's must exceed it; default 3",
  },
  {
    name: "status",
    type: '"active" | "complete"',
    note: 'set by hand, any number active at once; default active. "complete" shows as Inactive: no sync, reminder or Slack message runs for it',
  },
  { name: "facilityId", type: "string | null", note: "a Scheduler settings facility, whose rooms its sessions use" },
  {
    name: "tracks",
    type: "{ id?, name, startDate, endDate, hotel?: boolean, spaces?: { required?: string[], optional?: string[], ignored?: string[] }, teams?: string[], leaders?: string[], copyFrom? }[]",
    required: true,
    note:
      `1 to ${EVENT_LIMITS.tracks}, in order. Give a track's id to keep it, its schedule and who is on it; a track left out is removed with its schedule. ` +
      `startDate and endDate are YYYY-MM-DD, its first and last days, at most ${EVENT_LIMITS.trackDays} days apart; the event has no dates of its own and runs from its earliest track's first day, which every track starts within ${EVENT_LIMITS.trackStart} days of. ` +
      "A track's sessions keep their day of the track, so moving its dates moves its schedule; days a shorter track no longer has lose their sessions. " +
      `spaces are the rule groups in each of the track's spaces, up to ${EVENT_LIMITS.spaceGroups} each, a group in one space of a track at most: whom an Ignored group matches is left off the track, whatever else matches them; of the rest, anyone a Required group matches is required on it, and anyone only an Optional one matches is optional. The roster is everyone some track puts on, required if any track requires them; a track with no Required or Optional group and no leaders takes the whole roster. Left out, a track has no groups. ` +
      `teams is the track's Required Teams, up to ${EVENT_LIMITS.trackTeams} emails: each person named, and everyone who reports up to them, is required on the track, as a Required group would make them; an Ignored group or a leader's choice still beats it, and it counts as a Required group for whether the track takes the whole roster. Left out, a track keeps its teams, and a new one has none. ` +
      `leaders is the track's Leader Choice, up to ${EVENT_LIMITS.trackLeaders} emails, each someone newly named must have someone still at the company reporting to them: each decides on the track, through GET and PUT /api/events/{id}/leader-choice, for everyone in their org the nearest leader above is them, and their choice beats the track's Required and Optional rules; whom its Ignored rules match is not invited to it, and no leader chooses for them there. Left out, a track keeps its leaders, and a new one has none. copyFrom, on a new track, is another event's track whose sessions it starts with. hotel is whether Harness books a hotel for everyone attending the track, on its days: from the day before it starts (two for someone far from the event's time zone, if it allows) to the day after it ends. Left out, a track keeps its own, and a new one has none.`,
  },
  {
    name: "staff",
    type: '{ email, level: "view" | "edit" | "admin" }[]',
    note: `its Additional Staff, up to ${EVENT_LIMITS.staff}: anyone at all, employee or not, by email. It replaces the whole list. Only an Events Administrator adds or removes someone at admin. Still taken under its old name, access`,
  },
];

const EVENT_ERRORS = [
  { status: 400, error: "invalid", when: "the body is not that shape, or the tracks' dates are out of order or out of range" },
  { status: 400, error: "unknown_track", when: "a track id is not one of this event's, or copyFrom names a track you cannot open" },
  { status: 400, error: "unknown_reference", when: "the facility or a rule group does not exist" },
  { status: 400, error: "duplicate_staff", when: "an email appears twice in staff" },
  { status: 400, error: "not_leader", when: "someone newly named in a track's leaders has nobody reporting to them" },
];

const RULE_GROUP_BODY: Field[] = [
  { name: "name", type: "string", required: true, note: `up to ${EVENT_LIMITS.name} characters, unique ignoring case` },
  { name: "match", type: '"all" | "any"', note: "everyone matching each rule, or anyone matching one; default all" },
  {
    name: "rules",
    type: `${RULE_SHAPE}[]`,
    required: true,
    note: `up to ${EVENT_LIMITS.rules}. A rule with several values matches any of them. Fields and their operators: ${fieldList}. contains finds a value anywhere in the field. A date takes one YYYY-MM-DD; a yes/no takes Yes or No; a person or chain takes emails.`,
  },
];

const TEMPLATE_BODY: Field[] = [
  { name: "name", type: "string", required: true, note: `up to ${EVENT_LIMITS.name} characters, unique ignoring case` },
  { name: "introduction", type: "string", note: `shown above the questions, up to ${INTAKE_LIMITS.introduction} characters` },
  {
    name: "questions",
    type: `${QUESTION_SHAPE}[]`,
    required: true,
    note: `up to ${INTAKE_LIMITS.questions}; sensitive keeps its answers to Admin`,
  },
];

export const EVENTS_GROUPS: EndpointGroup[] = [
  {
    id: "events",
    title: "Events",
    intro:
      "An event is one gathering at one place, with any number of tracks, a roster, a schedule and an RSVP. " +
      "Events Managers and above read every event and create them, with Admin on each they create, and Events Administrators change any of them; anyone else reaches an event only through its Additional Staff, at view, edit or admin. " +
      "Admin is edit plus the answers to sensitive RSVP questions. On the /api/events/{id} routes an event you cannot open is a 404, never a 403.",
    endpoints: [
      {
        method: "GET",
        path: "/api/events",
        summary: "Lists events, a page at a time.",
        access: "eventsUser",
        token: true,
        notes: "Everyone below Events Manager sees only the events they are named on. Complete events are left out unless complete=1.",
        query: [
          ...listQuery(EVENT_LIST.sorts, "the name or location", "desc"),
          { name: "complete", type: '"1"', note: "include complete events" },
        ],
        returns: `{ events: { id, name, location, startDate, endDate, status: "active" | "complete", tracks: number, roster: number, ruleGroupName: string | null }[], ${PAGE_FIELDS} }`,
      },
      {
        method: "POST",
        path: "/api/events",
        summary:
          "Creates an event with its tracks and Additional Staff, and fills its roster from its tracks' rule groups. An Events Manager is added to its Additional Staff at Admin, and may not name anyone else at Admin.",
        access: "eventsCreator",
        token: true,
        body: { kind: "json", fields: EVENT_BODY },
        returns: "201 { id }",
        errors: EVENT_ERRORS,
      },
      {
        method: "GET",
        path: "/api/events/track-sources",
        summary: "Lists the 20 latest events you can open, with their tracks, for a new or changed event to copy.",
        access: "eventsUser",
        token: true,
        query: [{ name: "except", type: "string", note: "an event to leave out, usually the one being changed" }],
        returns: `{ sources: { eventId, eventName, startDate, tracks: ${TRACK_SHAPE}[] }[] }`,
      },
      {
        method: "GET",
        path: "/api/events/{id}",
        summary: "Reads one event, with its tracks, Additional Staff and RSVP form, and your level on it.",
        access: "eventReader",
        token: true,
        params: [EVENT_ID],
        returns: `{ id, name, location, startDate, endDate, status: "active" | "complete", earlyArrival, earlyArrivalZones, facilityId, facilityName, rosterRefreshedAt, rsvpIntroduction, rsvpQuestions: ${QUESTION_SHAPE}[], rsvpTemplateId, tracks: ${TRACK_SHAPE}[], staff: ${STAFF_SHAPE}[], level }`,
        errors: [{ status: 404, error: "not_found", when: "no such event, or one you cannot open" }],
      },
      {
        method: "PATCH",
        path: "/api/events/{id}",
        summary: "Changes an event: any of its fields, its tracks or its Additional Staff.",
        access: "eventEditor",
        token: true,
        notes:
          "Changing its tracks refreshes the roster. Someone at Edit changes everything but staff, its Additional Staff, which is an admin's on the event.",
        params: [EVENT_ID],
        body: { kind: "json", fields: EVENT_BODY.map((f) => ({ ...f, required: false })) },
        returns: "{ ok: true }",
        errors: [
          ...EVENT_ERRORS,
          {
            status: 403,
            error: "admin_only",
            when: "staff is sent by someone below admin on the event, or adds or removes someone at admin and you are not an Events Administrator",
          },
          { status: 404, error: "not_found", when: "no such event, or one you cannot open" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/events/{id}",
        summary: "Removes an event with its tracks, schedule, roster and RSVPs.",
        access: "eventsAdmin",
        token: true,
        params: [EVENT_ID],
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "no such event" }],
      },
      {
        method: "GET",
        path: "/api/events/{id}/schedule",
        summary: "Reads the event's schedule: each track's days and their sessions, the rooms of its facility, and who can run a session.",
        access: "eventReader",
        token: true,
        params: [EVENT_ID],
        notes:
          "Who can run a session is every Events Administrator and everyone on the event's Additional Staff, at any level. " +
          "`day` in `days[trackId][d]` is d + 1 of that track; the track's `startDay` is the day of the event its day 1 falls on. " +
          "`outside` is every other bootcamp's and event's session, on a day this event runs, that one of its people leads or instructs in or that takes a room of its facility, at most 500: its `day` is the event's day it falls on, `where` names its bootcamp or event, and it is only for clashes.",
        returns: `{ event: { id, name, startDate, facilityId: string | null, facilityName: string | null, tracks: { id, name, startDay, days }[] }, rooms: { id, name, capacity }[], instructors: { email, fullName, role: "administrator" | "staff" }[], days: Record<trackId, ${SESSION_SHAPE}[][]>, outside: { id, track, day: number, start: number, minutes: number, kind, audience, name, roomId: string | null, staff: { email, fullName, leader: boolean, roomId: string | null }[], where: string }[] }`,
        errors: [{ status: 404, error: "not_found", when: "no such event, or one you cannot open" }],
      },
      {
        method: "PUT",
        path: "/api/events/{id}/schedule/layout",
        summary: "Saves where sessions sit after a drag: each day named holds exactly the sessions given, at the times given.",
        access: "eventEditor",
        token: true,
        params: [EVENT_ID],
        body: {
          kind: "json",
          fields: [
            {
              name: "days",
              type: "{ track, day, sessions: { id, start, minutes, lane? }[] }[]",
              required: true,
              note: `each track-day that changed, with every session it now holds, up to ${SCHEDULE_LIMITS.sessionsPerDay}`,
            },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid", when: "a day or a session is named twice" },
          { status: 400, error: "no_day", when: "a day is past its track's last, or the track is not this event's" },
          { status: 400, error: "overlap", when: "two sessions of one lane overlap, or one runs past midnight" },
          { status: 409, error: "stale", when: "a day named no longer holds exactly those sessions" },
        ],
      },
      {
        method: "GET",
        path: "/api/events/{id}/availability",
        summary:
          "Who and which rooms are busy during a stretch of one track-day, on every track of the event running that day and on any other bootcamp or event then, and with what.",
        access: "eventReader",
        token: true,
        params: [EVENT_ID],
        query: [
          { name: "track", type: "string", required: true, note: "the event track's id" },
          { name: "day", type: "number", required: true, note: "1-based within the track" },
          { name: "start", type: "number", required: true, note: "minutes after midnight" },
          { name: "minutes", type: "number", required: true, note: `${SCHEDULE_LIMITS.slot} to ${SCHEDULE_LIMITS.maxMinutes}` },
          { name: "exclude", type: "string", note: "a session to leave out: the one being edited" },
        ],
        returns: `{ day, start, end, people: Record<email, ${CLASH_SHAPE}[]>, rooms: Record<roomId, ${CLASH_SHAPE}[]> }`,
        errors: [
          { status: 400, error: "invalid", when: "a field is missing or out of range" },
          { status: 404, error: "not_found", when: "no such event, or no such track on it" },
        ],
      },
      {
        method: "POST",
        path: "/api/events/{id}/sessions",
        summary: "Adds a session to one day of one track, as the Training scheduler does.",
        access: "eventEditor",
        token: true,
        params: [EVENT_ID],
        notes:
          "It must fit in the time free there: a new session never pushes another later. Someone or a room busy then, here or on another bootcamp or event that day, can be added and is shown as a clash.",
        body: {
          kind: "json",
          fields: [
            { name: "track", type: "string", required: true, note: "the event track's id" },
            { name: "day", type: "number", required: true, note: "1-based within the track" },
            { name: "start", type: "number", note: "minutes after midnight; left out, after the day's last session" },
            { name: "lane", type: "number", note: "0 for the main line, 1 or 2 beside it" },
            {
              name: "kind",
              type: '"main" | "breakout" | "unstructured"',
              required: true,
              note: "an unstructured session has no staff and no room; a breakout splits the track's roster among its instructors, each with a room, and has noAssessment true",
            },
            {
              name: "audience",
              type: '"both" | "general"',
              note: "default both, shown as All; general is the roster's general group, for now everyone",
            },
            { name: "name", type: "string", required: true },
            { name: "minutes", type: "number", required: true, note: "15 to 600, on the quarter hour" },
            { name: "description", type: "string" },
            { name: "emoji", type: "string" },
            { name: "color", type: "string" },
            { name: "typeId", type: "string | null", note: "the session type it was started from" },
            { name: "roomId", type: "string | null", note: "a main session's room, one of the event's facility's" },
            {
              name: "staff",
              type: "{ email, leader: boolean }[]",
              note: `up to ${SCHEDULE_LIMITS.staff}, exactly one leader when there are any; each an Events Administrator or on the event's Additional Staff`,
            },
          ],
        },
        returns: `201 ${SESSION_SHAPE}`,
        errors: [
          { status: 400, error: "invalid", when: "the body fails validation" },
          { status: 400, error: "no_day", when: "the day is past the track's last, or the track is not this event's" },
          { status: 400, error: "no_leader", when: "staff is given without exactly one leader" },
          { status: 400, error: "not_instructor", when: "someone on the staff cannot run a session here; `email` names them" },
          { status: 400, error: "unknown_room", when: "the room is not one of the event's facility's" },
          { status: 400, error: "unknown_type", when: "no such session type" },
          { status: 404, error: "not_found", when: "no such event" },
          { status: 409, error: "day_full", when: `the day already has ${SCHEDULE_LIMITS.sessionsPerDay} sessions` },
          { status: 409, error: "no_room", when: "it would push another session later" },
          { status: 409, error: "past_midnight", when: "it would run past midnight" },
        ],
      },
      {
        method: "GET",
        path: "/api/events/{id}/sessions/{sessionId}",
        summary: "Reads one session, with what it clashes with on every track running that day.",
        access: "eventReader",
        token: true,
        params: [EVENT_ID, { name: "sessionId", type: "string", required: true }],
        returns: `${SESSION_SHAPE.slice(0, -2)}, clashes: ${CLASH_SHAPE}[] }`,
        errors: [{ status: 404, error: "not_found", when: "no such session on this event" }],
      },
      {
        method: "PATCH",
        path: "/api/events/{id}/sessions/{sessionId}",
        summary: "Changes a session's kind, audience, name, look, length, room or staff; moving it is the layout's job.",
        access: "eventEditor",
        token: true,
        params: [EVENT_ID, { name: "sessionId", type: "string", required: true }],
        notes:
          "Only the fields given change. Someone already on its staff stays even if they have since left the event's Additional Staff.",
        body: {
          kind: "json",
          fields: [
            { name: "kind", type: '"main" | "breakout" | "unstructured"' },
            { name: "audience", type: '"both" | "general"' },
            { name: "name", type: "string" },
            { name: "emoji", type: "string" },
            { name: "color", type: "string" },
            { name: "minutes", type: "number" },
            { name: "description", type: "string" },
            { name: "typeId", type: "string | null" },
            { name: "roomId", type: "string | null" },
            { name: "staff", type: "{ email, leader: boolean }[]" },
          ],
        },
        returns: SESSION_SHAPE,
        errors: [
          { status: 400, error: "invalid", when: "the body fails validation" },
          { status: 400, error: "no_leader", when: "staff is given without exactly one leader" },
          { status: 400, error: "not_instructor", when: "someone added to the staff cannot run a session here; `email` names them" },
          { status: 400, error: "unknown_room", when: "the room is not one of the event's facility's" },
          { status: 404, error: "not_found", when: "no such session on this event" },
          { status: 409, error: "no_room", when: "made longer, it would push another session later" },
          { status: 409, error: "past_midnight", when: "made longer, it would run past midnight" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/events/{id}/sessions/{sessionId}",
        summary: "Removes a session; nothing else moves.",
        access: "eventEditor",
        token: true,
        params: [EVENT_ID, { name: "sessionId", type: "string", required: true }],
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "no such session on this event" }],
      },
      {
        method: "GET",
        path: "/api/events/{id}/sessions/{sessionId}/comments",
        summary: "Lists an event session's comments, a page at a time, newest first.",
        access: "eventReader",
        token: true,
        notes:
          'authorName and authorEmail are as they were when it was written. mentions are the people it tags; the body spells each as "@" and their fullName.',
        params: [EVENT_ID, { name: "sessionId", type: "string", required: true }],
        query: listQuery(SESSION_COMMENT_LIST.sorts, "the text or the author"),
        returns: `{ comments: ${COMMENT_SHAPE}[], ${PAGE_FIELDS} }`,
        errors: [{ status: 404, error: "not_found", when: "no such event or session on it, or an event you cannot open" }],
      },
      {
        method: "POST",
        path: "/api/events/{id}/sessions/{sessionId}/comments",
        summary: "Comments on an event session, tagging anyone named in mentions.",
        access: "eventEditor",
        token: true,
        notes:
          'Each person tagged sees the comment in their inbox (GET /api/me/mentions), which opens the session. Write "@" and their name in the body where they are tagged; the body is not checked for it.',
        params: [EVENT_ID, { name: "sessionId", type: "string", required: true }],
        body: {
          kind: "json",
          fields: [
            { name: "body", type: "string", required: true, note: `up to ${SCHEDULE_LIMITS.comment} characters` },
            {
              name: "mentions",
              type: "string[]",
              note: `emails of Events Administrators or the event's Additional Staff to tag; up to ${SCHEDULE_LIMITS.mentions}, each once`,
            },
          ],
        },
        returns: `201 ${COMMENT_SHAPE}`,
        errors: [
          { status: 400, error: "invalid", when: `body is empty or too long, or more than ${SCHEDULE_LIMITS.mentions} mentions` },
          {
            status: 400,
            error: "not_instructor",
            when: "a mention is not an Events Administrator or on the event's Additional Staff; email names it",
          },
          { status: 404, error: "not_found", when: "no such event or session on it" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/events/{id}/sessions/{sessionId}/comments/{commentId}",
        summary: "Removes a comment on an event session; only the person who wrote it can.",
        access: "eventEditor",
        token: true,
        params: [EVENT_ID, { name: "sessionId", type: "string", required: true }, { name: "commentId", type: "string", required: true }],
        returns: "{ ok: true }",
        errors: [
          { status: 403, error: "not_author", when: "someone else wrote it" },
          { status: 404, error: "not_found", when: "no such comment on that session of this event" },
        ],
      },
      {
        method: "GET",
        path: "/api/events/{id}/roster",
        summary: "Lists the event's roster a page at a time, with its counts and the rooms needed each night.",
        notes:
          "updatedAt is when anything about someone on the roster last changed: being put on it, by hand or the first time the rules find them in HiBob; being taken off or put back; their type, tracks, notes or details; leaving or coming back; and each RSVP they save. source is rule, added (by hand) or leader (put on only by a Leader Choice leader's choice). awaitingLeaders is each Leader Choice leader with anyone in their org still to decide, and how many people, most first.",
        access: "eventReader",
        token: true,
        params: [EVENT_ID],
        query: [
          ...listQuery(EVENT_ROSTER_LIST.sorts, "the name, email, role, department or site"),
          {
            name: "filter",
            type: '"in" | "required" | "optional" | "declined" | "excluded" | "left" | "all"',
            note: "default in: neither taken off nor left. required and optional narrow in to that type; declined is the required who said they cannot attend; excluded is everyone taken off or who has left the company (the Removed list, whose counts.excluded counts them), left only those who have left, and all is everyone",
          },
          { name: "track", type: "string", note: "only those on this track" },
          { name: "changed", type: '"today"', note: "only those whose entry changed since midnight today, Eastern" },
          {
            name: "format",
            type: '"csv"',
            note: "a CSV download instead of JSON: everyone the filter, track and search match, not a page, one row each with their type, tracks, RSVP, hotel days, notes and dates",
          },
        ],
        returns: `{ people: ${ROSTER_SHAPE}[], ${PAGE_FIELDS}, counts: { in, required, optional, excluded, left, attending, declined, requiredDeclined, tracks: Record<trackId, number> (every track), trackRsvp: Record<trackId, { required, requiredYes, optional, optionalYes }> (every track; yes is those who said they are coming) }; the counts but tracks and trackRsvp are of only the track asked for, if any, nights: { night, rooms, confirmed }[], awaitingLeaders: { email, fullName, people: number }[] }; text/csv with format=csv`,
        errors: [{ status: 400, error: "invalid_format", when: "format is set to anything but csv" }],
      },
      {
        method: "POST",
        path: "/api/events/{id}/roster",
        summary: "Adds someone by hand: an employee by email, or a guest from outside the company.",
        access: "eventEditor",
        token: true,
        notes:
          "An employee taken off earlier is put back. Without tracks, they go on every track with no Required or Optional group, which takes the whole roster.",
        params: [EVENT_ID],
        body: {
          kind: "json",
          fields: [
            { name: "email", type: "string", note: "an active employee's; or give guest instead" },
            {
              name: "guest",
              type: "{ firstName, lastName, role, email?, notes? }",
              note: `someone from outside the company; names up to ${EVENT_LIMITS.personName} characters, role up to ${EVENT_LIMITS.role}`,
            },
            { name: "tracks", type: "string[]", note: "the tracks they attend, picked by hand" },
            {
              name: "attendance",
              type: '"required" | "optional"',
              note: "their type; default required. The rules never change it, and an Ignored group does not take them off",
            },
            {
              name: "trackAttendance",
              type: 'Record<trackId, "required" | "optional">',
              note: "send with tracks: whether each is required or only optional for them; a track left out takes attendance. Their type becomes required if any is",
            },
            { name: "notes", type: "string", note: `an employee's, up to ${EVENT_LIMITS.notes} characters; a guest's go in guest` },
          ],
        },
        returns: "201 { id }",
        errors: [
          { status: 400, error: "invalid", when: "trackAttendance names a track that tracks does not" },
          { status: 400, error: "unknown_track", when: "a track is not this event's" },
          { status: 404, error: "not_employee", when: "no active employee has that email" },
          { status: 409, error: "exists", when: "they are on the roster already" },
          { status: 409, error: "full", when: `the roster holds ${EVENT_LIMITS.roster.toLocaleString()} already` },
        ],
      },
      {
        method: "POST",
        path: "/api/events/{id}/roster/refresh",
        summary: "Brings the roster up to date with its rules now, as a HiBob sync would.",
        access: "eventEditor",
        token: true,
        params: [EVENT_ID],
        body: {
          kind: "json",
          fields: [{ name: "force", type: "boolean", note: "still taken, from when a roster could be locked; does nothing" }],
        },
        returns: "{ joined: number, dropped: number }",
      },
      {
        method: "GET",
        path: "/api/events/{id}/roster/{rosterId}",
        summary: "Reads one person on the roster.",
        access: "eventReader",
        token: true,
        params: [EVENT_ID, { name: "rosterId", type: "string", required: true }],
        returns: ROSTER_SHAPE,
        errors: [{ status: 404, error: "not_found", when: "no such person on this roster" }],
      },
      {
        method: "GET",
        path: "/api/events/{id}/roster/{rosterId}/history",
        summary: "Lists what has changed someone's place on the roster, newest first, a page at a time.",
        access: "eventReader",
        token: true,
        notes:
          "Each change is found by their email (or, for a guest given none, by rosterId), so it outlives being dropped by the rules and put back. cause is what started it: hand (an edit on the roster), refresh (Refresh now), leader (a Leader Choice save), event (the event saved), rules (a rule group changed), sync (a HiBob sync), hibob (HiBob marking them inactive or active again), or rsvp (an RSVP saved, by them or for them). note is where they stood then, when it matters: their RSVP and hotel days, or the tracks they were on. by is whoever made it, or HiBob or System.",
        params: [
          EVENT_ID,
          { name: "rosterId", type: "string", required: true },
          { name: "page", type: "number", note: `1-based, ${PAGE_SIZE} a page` },
        ],
        returns: `{ changes: { id, at, cause, summary, note, by }[], ${PAGE_FIELDS} }`,
        errors: [{ status: 404, error: "not_found", when: "no such person on this roster" }],
      },
      {
        method: "PATCH",
        path: "/api/events/{id}/roster/{rosterId}",
        summary: "Takes someone off the roster or puts them back, picks their tracks or type, or changes a guest's details.",
        access: "eventEditor",
        token: true,
        params: [EVENT_ID, { name: "rosterId", type: "string", required: true }],
        body: {
          kind: "json",
          fields: [
            { name: "excluded", type: "boolean", note: "taken off by hand; the rules never put them back" },
            { name: "tracks", type: "string[] | null", note: "picked by hand; null goes back to what the rules give them" },
            {
              name: "attendance",
              type: '"required" | "optional" | null',
              note: "their type, picked by hand and kept through refreshes; null goes back to what the rules give them",
            },
            {
              name: "trackAttendance",
              type: 'Record<trackId, "required" | "optional">',
              note: "send with tracks: whether each is required or only optional for them; a track left out keeps what it was. Their type becomes required if any is",
            },
            { name: "notes", type: "string" },
            { name: "firstName", type: "string", note: "a guest's only" },
            { name: "lastName", type: "string", note: "a guest's only" },
            { name: "role", type: "string", note: "a guest's only" },
            { name: "email", type: "string | null", note: "a guest's only" },
            {
              name: "hotelArrival",
              type: "string | null",
              note: "YYYY-MM-DD, the day an organizer has them check in to the hotel, within the event's hotel dates, whatever their window or RSVP says; send with hotelDeparture, or both null to go back to what they picked",
            },
            { name: "hotelDeparture", type: "string | null", note: "YYYY-MM-DD, the day they check out; after hotelArrival" },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid", when: "a guest's field on an employee" },
          { status: 400, error: "unknown_track", when: "a track is not this event's" },
          {
            status: 400,
            error: "hotel_dates",
            when: "only one hotel date is given, check-out is not after check-in, or either is outside the event's hotel dates, or it has none",
          },
          { status: 404, error: "not_found", when: "no such person on this roster" },
          { status: 409, error: "exists", when: "another on the roster has that email" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/events/{id}/roster/{rosterId}",
        summary: "Removes someone added by hand.",
        access: "eventEditor",
        token: true,
        params: [EVENT_ID, { name: "rosterId", type: "string", required: true }],
        returns: "{ ok: true }",
        errors: [
          { status: 404, error: "not_found", when: "no such person on this roster" },
          { status: 409, error: "from_rules", when: "the rules or a leader's choice put them on; set excluded instead" },
        ],
      },
      {
        method: "PUT",
        path: "/api/events/{id}/rsvp/form",
        summary: "Saves the RSVP form's introduction and questions.",
        access: "eventEditor",
        token: true,
        params: [EVENT_ID],
        body: {
          kind: "json",
          fields: [
            { name: "introduction", type: "string", note: `up to ${INTAKE_LIMITS.introduction} characters` },
            {
              name: "questions",
              type: `${QUESTION_SHAPE}[]`,
              note: `up to ${INTAKE_LIMITS.questions}`,
            },
          ],
        },
        returns: "{ updatedAt }",
        errors: [{ status: 400, error: "invalid", when: "a question is incomplete, or two share an id" }],
      },
      {
        method: "POST",
        path: "/api/events/{id}/rsvp/template",
        summary: "Replaces the RSVP form with a copy of an Event Settings template.",
        access: "eventEditor",
        token: true,
        params: [EVENT_ID],
        body: { kind: "json", fields: [{ name: "templateId", type: "string", required: true }] },
        returns: `{ introduction, questions: ${QUESTION_SHAPE}[] }`,
        errors: [{ status: 404, error: "not_found", when: "no such template" }],
      },
      {
        method: "GET",
        path: "/api/events/{id}/rsvp/responses",
        summary: "Lists everyone's latest RSVP, a page at a time.",
        access: "eventReader",
        token: true,
        notes: "Answers to sensitive questions are left out below admin.",
        params: [EVENT_ID],
        query: [...listQuery(EVENT_RSVP_LIST.sorts, "the name or email", "desc"), { name: "attending", type: '"yes" | "no"' }],
        returns: `{ responses: { email, name, attending: boolean, declineReason, answers: Record<questionId, string | string[]>, hotelArrival: string | null, hotelDeparture: string | null, local: boolean (they said they need no hotel), submittedAt }[], ${PAGE_FIELDS} }`,
      },
      {
        method: "PUT",
        path: "/api/events/{id}/rsvp/responses",
        summary: "Saves an RSVP for someone on the roster, as they would have, even while it is closed.",
        access: "eventEditor",
        token: true,
        params: [EVENT_ID],
        body: {
          kind: "json",
          fields: [
            { name: "email", type: "string", required: true },
            {
              name: "tracks",
              type: "string[]",
              note: "the ids of the tracks they will attend, among the ones they are on; none to decline. Left out, attending says whether it is all of theirs or none",
            },
            { name: "attending", type: "boolean", note: "all of their tracks, or none, when tracks is left out; one of them is required" },
            {
              name: "local",
              type: "boolean",
              note: "they are local and need no hotel; default false. Their hotel days are those of the tracks Harness books one for that they attend",
            },
            {
              name: "declineReason",
              type: "string",
              note: `why they cannot attend, up to ${EVENT_LIMITS.declineReason} characters; needed when someone declines a required track (with no tracks, the event), and kept for no one else`,
            },
            { name: "answers", type: "Record<questionId, string | string[]>", required: true, note: "ignored when attending no track" },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "required", when: "a required question is unanswered; questionId names it" },
          { status: 400, error: "not_an_option", when: "an answer is not one of its question's options" },
          { status: 400, error: "unknown_track", when: "tracks names one they are not on" },
          { status: 400, error: "reason_required", when: "someone declined a required track and gave no declineReason" },
          { status: 404, error: "not_on_roster", when: "they are not on the roster" },
        ],
      },
      {
        method: "GET",
        path: "/api/events/{id}/rsvp/summary",
        summary: "Counts the RSVPs: who has answered, who is coming, and each question's answers.",
        access: "eventReader",
        token: true,
        notes:
          "Sensitive questions are left out below admin. The dietary checklist every RSVP asks comes first, titled Dietary needs: only the needs someone coming has, each with critical, how many marked it Critical, and each write-in as Other: what they wrote.",
        params: [EVENT_ID],
        returns:
          "{ invited, responded, attending, declined, questions: { id, title, kind, answered, options: { option, count, critical? }[] }[] }",
      },
      {
        method: "GET",
        path: "/api/events/{id}/rsvp/me",
        summary: "Reads your own RSVP to an event whose roster you are on, with its form.",
        access: "rosterMember",
        token: true,
        params: [EVENT_ID],
        notes:
          "tracks are the tracks you are on, in the event's order, each with its dates, hotel (whether Harness books one for it) and attendance. trackIds are those you will attend, none until you answer; local is that you need no hotel. required is whether your type is required, and so whether you give a declineReason if you decline a required track.",
        returns: `{ eventId, name, location, startDate, endDate, open, tracks: { id, name, startDate, endDate, hotel: boolean, attendance: "required" | "optional" }[], hotel: boolean (any track has one), trackIds: string[], local: boolean, form: { introduction, questions: ${QUESTION_SHAPE}[] }, required: boolean, attending: boolean | null, declineReason, answers, hotelArrival: string | null, hotelDeparture: string | null, submittedAt }`,
        errors: [{ status: 404, error: "not_found", when: "no such event, or you are not on its roster" }],
      },
      {
        method: "PUT",
        path: "/api/events/{id}/rsvp/me",
        summary: "Saves your RSVP. Each save is kept; the latest is your answer.",
        access: "rosterMember",
        token: true,
        params: [EVENT_ID],
        body: {
          kind: "json",
          fields: [
            {
              name: "tracks",
              type: "string[]",
              note: "the ids of the tracks they will attend, among the ones they are on; none to decline. Left out, attending says whether it is all of theirs or none",
            },
            { name: "attending", type: "boolean", note: "all of their tracks, or none, when tracks is left out; one of them is required" },
            {
              name: "local",
              type: "boolean",
              note: "they are local and need no hotel; default false. Their hotel days are those of the tracks Harness books one for that they attend",
            },
            {
              name: "declineReason",
              type: "string",
              note: `why they cannot attend, up to ${EVENT_LIMITS.declineReason} characters; needed when someone declines a required track (with no tracks, the event), and kept for no one else`,
            },
            { name: "answers", type: "Record<questionId, string | string[]>", required: true, note: "ignored when attending no track" },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "required", when: "a required question is unanswered; questionId names it" },
          { status: 400, error: "not_an_option", when: "an answer is not one of its question's options" },
          { status: 400, error: "unknown_track", when: "tracks names one they are not on" },
          { status: 400, error: "reason_required", when: "someone declined a required track and gave no declineReason" },
          { status: 404, error: "not_on_roster", when: "you are not on the roster" },
        ],
      },
      {
        method: "PATCH",
        path: "/api/events/{id}/rsvp/me",
        summary: "Saves only which tracks you will attend, before the rest of the form.",
        access: "rosterMember",
        token: true,
        notes:
          "A new row like PUT's, with no answers checked. Attending any keeps the answers you last saved, for the form to start from; attending none keeps none. Answer the rest with PUT.",
        params: [EVENT_ID],
        body: {
          kind: "json",
          fields: [
            { name: "tracks", type: "string[]", note: "the ids of the tracks they will attend; none to decline" },
            { name: "attending", type: "boolean", note: "all of their tracks, or none, when tracks is left out; one of them is required" },
            { name: "local", type: "boolean", note: "they are local and need no hotel; default false" },
            {
              name: "declineReason",
              type: "string",
              note: `why they cannot attend, up to ${EVENT_LIMITS.declineReason} characters; needed when someone declines a required track (with no tracks, the event), and kept for no one else`,
            },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 400, error: "unknown_track", when: "tracks names one you are not on" },
          { status: 400, error: "reason_required", when: "someone declined a required track and gave no declineReason" },
          { status: 404, error: "not_on_roster", when: "no such event, or you are not on its roster" },
        ],
      },
      {
        method: "GET",
        path: "/api/events/{id}/leader-choice",
        summary: "Reads your Leader Choice on an event: the tracks you decide on, and one level of your org chart.",
        access: "eventLeader",
        token: true,
        params: [EVENT_ID],
        query: [
          { name: "under", type: "email", note: "whose direct reports to list: you, or anyone in your org. Default you" },
          {
            name: "unselected",
            type: '"0" | "1"',
            note: "1 lists only those with, or with anyone below them with, a track you still have to decide. Default 1",
          },
          { name: "page", type: "number", note: "1-based, 100 a page" },
          {
            name: "as",
            type: "email",
            note: "a leader to read it as: for someone with Edit on the event, or anyone in that leader's org, so a leader can share their list by its link. Default you",
          },
        ],
        notes:
          "You decide, on each track you are a leader on, for everyone in your org whose nearest leader above on that track is you; a nearer leader's branch is listed with decides false and decidedBy naming them, and with unselected it is listed while still to decide. invited is false where the track's Ignored rules match them: they are not invited to it, decides is false, and nobody chooses for them there. leads is true where they are a leader on the track themselves: they are required on it, choice is null, rule is required, and nobody chooses for them there. decidesBelow is whether you decide for anyone below them on the track, invited there: whom a below choice for them reaches. In each slot, choice is what a leader saved, rule is where the track's rules alone put them (null for nowhere), and a slot is still to decide while both are null, setByStaff is false and you decide it. pending counts the people in your org with one; pendingBelow, those below each person. setByStaff is someone event staff picked for by hand on the roster, which no leader's choice changes. Being a leader opens nothing else of the event.",
        returns:
          '{ eventId, eventName, status, startDate, leader: { email, fullName, title }, tracks: { id, name }[], pending: number, people: { email, fullName, title, reports: number, pending: boolean, pendingBelow: number, setByStaff: boolean, slots: { trackId, choice: "required" | "optional" | "no" | null, rule: "required" | "optional" | "ignored" | null, decides: boolean, invited: boolean, leads: boolean, decidesBelow: boolean, decidedBy: string | null }[] }[], page: number, hasMore: boolean }',
        errors: [
          { status: 400, error: "invalid", when: "under, unselected or page is not that shape" },
          {
            status: 404,
            error: "not_found",
            when: "no such event, you are not a leader on any of its tracks, or as names someone you may not act for",
          },
          { status: 404, error: "not_in_org", when: "under is not you or anyone in your org" },
        ],
      },
      {
        method: "GET",
        path: "/api/events/{id}/team-details",
        summary: "Reads who in your org is on an event's roster, on the tracks you are on yourself: Leader Choice's list, to read.",
        access: "teamLeader",
        token: true,
        params: [EVENT_ID],
        query: [
          { name: "under", type: "email", note: "whose direct reports to list: you, or anyone in your org. Default you" },
          { name: "page", type: "number", note: "1-based, 100 a page" },
        ],
        notes:
          "For a people manager (someone still at the company reporting to them) with a place on the event's roster that is not excluded and has not left. tracks are only the tracks of that place. In each slot, choice is their attendance on the roster for that track, or no where they are not on it; decides, decidesBelow and leads are false, invited is true, and rule and decidedBy are null. invited at the top counts the people in your org on any of those tracks. It changes nothing.",
        returns:
          '{ eventId, eventName, status, startDate, leader: { email, fullName, title }, tracks: { id, name }[], invited: number, people: { email, fullName, title, reports: number, pending: boolean, pendingBelow: number, setByStaff: boolean, slots: { trackId, choice: "required" | "optional" | "no" | null, rule: null, decides: false, invited: true, leads: false, decidesBelow: false, decidedBy: null }[] }[], page: number, hasMore: boolean }',
        errors: [
          { status: 400, error: "invalid", when: "under or page is not that shape" },
          { status: 404, error: "not_found", when: "no such event, you manage nobody, or you are not on its roster" },
          { status: 404, error: "not_in_org", when: "under is not you or anyone in your org" },
        ],
      },
      {
        method: "PUT",
        path: "/api/events/{id}/leader-choice",
        summary: "Saves your Leader Choice for people in your org, then brings the roster up to date.",
        access: "eventLeader",
        token: true,
        params: [EVENT_ID],
        query: [
          {
            name: "as",
            type: "email",
            note: "a leader to save for: for someone with Edit on the event, so staff can choose for a leader who has not, or anyone in that leader's org, with the same rights as the leader, including for themselves; the save is recorded as the leader's choice, and the roster history names who made it and whose list they used. Default you",
          },
        ],
        notes:
          "Each choice puts someone on a track as required or optional, or keeps them off it, whatever the track's Required and Optional rules say, as a pick made by hand would; nobody is put on a track whose Ignored rules match them, and a choice for them there is not yours to make; null takes a choice back to the rules. below comes first, in order, each for everyone below under on its track whom you decide there, the track invites, and event staff did not pick for by hand (under as you is everyone you decide on it); then copy, in order, each putting what from holds for someone, saved, set by this same save or placed by the track's rules, onto to, for everyone you decide on to whom its Ignored rules do not match and event staff did not pick for by hand, replacing what they had there, except where below also picks for them on to, and giving nobody a choice who has none on from; then choices, each for one person, which beat it. A choice for someone who is not yours to make refuses the whole save. people is how many people end up with a choice saved or taken back; pending is how many in your org still have a track to decide afterwards. With dryRun, nothing is saved and pending is as things stand.",
        body: {
          kind: "json",
          fields: [
            {
              name: "choices",
              type: '{ email, trackId, choice: "required" | "optional" | "no" | null }[]',
              required: true,
              note: `up to ${EVENT_LIMITS.leaderChoices}; of two for one person and track, the last counts`,
            },
            {
              name: "below",
              type: '{ under: email, trackId, choice: "required" | "optional" | "no", unselected?: boolean }[]',
              note: `unselected true reaches only those still to decide on the track; up to ${EVENT_LIMITS.belowChoices}, applied in order before choices; choices and below together must hold at least one`,
            },
            {
              name: "copy",
              type: "{ from: trackId, to: trackId }[]",
              note: `up to ${EVENT_LIMITS.tracks}, applied in order after below and before choices, each for people on screen or not; choices, below and copy together must hold at least one`,
            },
            { name: "dryRun", type: "boolean", note: "says what saving would do, and saves nothing" },
          ],
        },
        returns: "{ ok: true, dryRun: boolean, people: number, saved: number, cleared: number, pending: number }",
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape, or has none of choices, below and copy" },
          { status: 400, error: "unknown_track", when: "a trackId, from or to is not a track you are a leader on" },
          {
            status: 403,
            error: "not_yours",
            when: "someone is not yours to decide on that track, has left, or was picked for by event staff; emails names them",
          },
          {
            status: 404,
            error: "not_found",
            when: "no such event, you are not a leader on any of its tracks, or as names someone you may not act for",
          },
          { status: 409, error: "complete", when: "the event is complete" },
        ],
      },
      {
        method: "GET",
        path: "/api/events/{id}/slack",
        summary: "Reads the event's Slack tab: whether it is on, its channel's name, and where Slack stands.",
        access: "eventReader",
        token: true,
        notes:
          "rsvpReminders is whether Daily RSVP Reminders are on: each day, everyone on the roster, required or optional, with no RSVP yet is sent a Slack message with a link to it; it is only ever on while enabled is. leaderReminders is whether Daily Leader Reminders are on: each day until the event starts, each leader in a track's Leader Choice with anyone in their org still to decide is sent a Slack message with a link to their Leader Choice page; it too is only ever on while enabled is. channel is blank while the event uses defaultChannel, the name made from its own (lowercased, with each run of anything but letters and digits made a hyphen). channelMode is whether the event's own channel is made public, private, or not at all (off). tracks lists each track's channel: channel is blank while the track uses defaultChannel, the name made from the track's own, and mode is public, private or off (off until turned on). live is whether the Slack sync is live (PUT /api/settings/slack-mode); in dry run, Sync now only logs what it would do. connected is whether Slack is connected; running whether one of this event's syncs is under way.",
        params: [EVENT_ID],
        returns:
          '{ enabled: boolean, rsvpReminders: boolean, leaderReminders: boolean, channel, defaultChannel, channelMode: "public" | "private" | "off", tracks: { id, name, channel, defaultChannel, mode: "public" | "private" | "off" }[], live: boolean, connected: boolean, running: boolean }',
      },
      {
        method: "PATCH",
        path: "/api/events/{id}/slack",
        summary: "Turns the event's Slack on or off, names its channels, and sets each channel public, private or off.",
        access: "eventEditor",
        token: true,
        params: [EVENT_ID],
        body: {
          kind: "json",
          fields: [
            {
              name: "enabled",
              type: "boolean",
              note: "off until turned on; Sync now does nothing while it is off; turning it off turns rsvpReminders and leaderReminders off too",
            },
            { name: "rsvpReminders", type: "boolean", note: "Daily RSVP Reminders; off until turned on, and only while enabled is on" },
            { name: "leaderReminders", type: "boolean", note: "Daily Leader Reminders; off until turned on, and only while enabled is on" },
            {
              name: "channel",
              type: "string",
              note: "the channel's name, as Slack takes it: lowercase letters, digits, hyphens and underscores, starting with a letter or digit, up to 80; blank for the one made from the event's name",
            },
            {
              name: "channelMode",
              type: "string",
              note: "public, private or off: whether the event's own channel is made public, private, or not at all",
            },
            {
              name: "tracks",
              type: "{ id: string, channel?: string, mode?: string }[]",
              note: "track channels to change, up to 100: each track's id, its channel name (blank for the one made from the track's name) and its mode, public, private or off",
            },
          ],
        },
        returns:
          '{ enabled: boolean, rsvpReminders: boolean, leaderReminders: boolean, channel, defaultChannel, channelMode: "public" | "private" | "off", tracks: { id, name, channel, defaultChannel, mode: "public" | "private" | "off" }[], live: boolean, connected: boolean, running: boolean }',
        errors: [
          {
            status: 400,
            error: "invalid",
            when: "no field is given, or a channel is not a name Slack takes, or a mode is not public, private or off",
          },
          { status: 400, error: "unknown_track", when: "tracks names a track that is not this event's" },
          { status: 409, error: "off", when: "rsvpReminders or leaderReminders is turned on while the event's Slack is off" },
        ],
      },
      {
        method: "POST",
        path: "/api/events/{id}/slack/sync",
        summary: "Sync now: makes the event's Slack channel if there is none, and invites everyone on the roster not yet in it.",
        access: "eventEditor",
        token: true,
        notes:
          "Everyone on the roster with an email is invited, but the excluded and those who have left; anyone Slack has no account for is logged as not_in_slack, outside guests among them. No one is ever removed. While the event's Daily Leader Reminders are on and today's have not gone out, it also sends each Leader Choice leader with anyone in their org still to decide a Slack direct message from Val with a link to Leader Choice (logged as messaged; one Slack has no account for as not_in_slack), and counts as today's. Each channel not off is made, public or private as set: the event's channel holds everyone on the roster, a track's holds those on that track who have not said they are not coming. The run is logged, and GET /api/events/{id}/slack/runs/{runId} says what it did, and to whom. In dry run, or with preview, it changes nothing and logs what it would do; a dry run with Slack not connected lists everyone as one to invite. With preview it runs whether or not the event's switch is on. Allows 300 seconds; Slack's rate limits can stop it part-way, when unfinished is true.",
        params: [EVENT_ID],
        body: { kind: "json", fields: [{ name: "preview", type: "boolean", note: "true for a dry run whether or not the sync is live" }] },
        returns:
          '{ ok: true, runId, status: "succeeded", dryRun: boolean, unfinished: boolean, notes: string[], invited, removed, messaged, notInSlack, failures: number }',
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 409, error: "off", when: "the event's Slack switch is off, and it is not a preview" },
          { status: 409, error: "already_running", when: "one of this event's syncs is under way" },
          { status: 409, error: "not_configured", when: "Slack is not connected, and the sync is live" },
          { status: 502, error: "slack_error", when: "Slack refused the sync; detail has its answer" },
        ],
      },
      {
        method: "GET",
        path: "/api/events/{id}/slack/runs",
        summary: "Lists the event's Slack syncs and previews, newest first, a page at a time.",
        access: "eventReader",
        token: true,
        notes: "A run that has said running for over 10 minutes is shown as failed.",
        params: [EVENT_ID],
        query: listQuery(SLACK_SYNC_LIST.sorts, "who started it, the trigger, the status or the error", "desc"),
        returns: `{ runs: { id, eventId, trigger: "manual", scope: "event", triggeredBy: string | null, status: "running" | "succeeded" | "failed", dryRun: boolean, startedAt, finishedAt, invited, removed, messaged, notInSlack, failures: number, unfinished: boolean, error: string | null, notes: string[] }[], ${PAGE_FIELDS} }`,
      },
      {
        method: "GET",
        path: "/api/events/{id}/slack/runs/{runId}",
        summary: "One of the event's Slack syncs, how many of its changes are of each kind, and a page of what it did, and to whom.",
        access: "eventReader",
        token: true,
        notes: "As GET /api/cohorts/slack/sync/{id}, for one of this event's runs.",
        params: [EVENT_ID, { name: "runId", type: "string", required: true, note: "the run's id" }],
        query: [
          {
            name: "kind",
            type: '"channels" | "messages" | "problems"',
            note: "only changes to the channel; only messages; or only refusals and emails with no Slack account",
          },
          ...listQuery(SLACK_SYNC_CHANGE_LIST.sorts, "the channel, the action, the email, the name or the detail"),
        ],
        returns: `{ run: { id, eventId, trigger: "manual", scope: "event", triggeredBy: string | null, status: "running" | "succeeded" | "failed", dryRun: boolean, startedAt, finishedAt, invited, removed, messaged, notInSlack, failures: number, unfinished: boolean, error: string | null, notes: string[] }, counts: { all, channels, messages, problems: number }, changes: { id, channelName, action, email, fullName: string | null, detail: string | null, at }[], ${PAGE_FIELDS} }`,
        errors: [{ status: 404, error: "not_found", when: "no such run of this event" }],
      },
      {
        method: "GET",
        path: "/api/events/{id}/meetings",
        summary:
          "Reads the event's Meetings tab: whether Google Meetings is on, whether Google emails guests, and each track's meeting title and description.",
        access: "eventReader",
        token: true,
        notes:
          "sendUpdates is whether Google emails guests about the invites and changes; false is silent, a separate switch per event. Each track's title is blank while its meetings use the track's name, and its description is blank for none. firstDay and lastDay are the dates of the track's first and last day; firstDayStart is when the first day's meeting starts and lastDayEnd when the last day's ends, as HH:MM (24-hour) in the event's time zone, 07:00 and 17:00 until changed. live is whether the Google Meetings sync is live (the same switch as eVals Settings → Google Meetings); in dry run, Sync now only logs what it would do. running is whether one of this event's syncs is under way.",
        params: [EVENT_ID],
        returns:
          "{ enabled: boolean, sendUpdates: boolean, tracks: { id, name, title, description, firstDay, lastDay, firstDayStart, lastDayEnd }[], live: boolean, running: boolean }",
      },
      {
        method: "PATCH",
        path: "/api/events/{id}/meetings",
        summary:
          "Turns the event's Google Meetings on or off, chooses silent or emailed updates, or sets tracks' meeting titles, descriptions and hours.",
        access: "eventEditor",
        token: true,
        params: [EVENT_ID],
        body: {
          kind: "json",
          fields: [
            { name: "enabled", type: "boolean", note: "off until turned on; Sync now does nothing while it is off" },
            { name: "sendUpdates", type: "boolean", note: "true for Google to email guests about invites and changes; false for silent" },
            {
              name: "tracks",
              type: "{ id: string, title?: string, description?: string, firstDayStart?: string, lastDayEnd?: string }[]",
              note: "the tracks to change, by id; a blank title is the track's name, up to 200; a description up to 8000, blank for none; firstDayStart and lastDayEnd as HH:MM, 24-hour, in the event's time zone",
            },
          ],
        },
        returns: "As GET /api/events/{id}/meetings.",
        errors: [
          { status: 400, error: "invalid", when: "no field is given, or one is not that shape" },
          { status: 400, error: "unknown_track", when: "a track in tracks is not one of the event's" },
          {
            status: 400,
            error: "invalid_times",
            when: "a day of a track would start at or after it ends: the first day starts at or after 17:00, or the last day ends at or before 07:00",
          },
        ],
      },
      {
        method: "POST",
        path: "/api/events/{id}/meetings/sync",
        summary:
          "Sync now: makes a Google meeting on the GTM calendar for each day of each track still to come, and invites everyone attending it.",
        access: "eventEditor",
        token: true,
        notes:
          "Each day is one timed calendar event with no video call (no Google Meet link), titled and described as its track's fields say, in the event's time zone (Eastern when it has none). A track's first day starts at its firstDayStart and every other day at 07:00; its last day ends at its lastDayEnd and every other day at 17:00; a one-day track runs from firstDayStart to lastDayEnd. It invites everyone on the track with an email, but the excluded, those who have left and anyone whose latest RSVP says they are not coming. A later run adds anyone since put on the track, takes off anyone since declined or left (only those it invited), follows a changed title, description or hours, and takes off the calendar a meeting whose day or track has gone. Google emails guests only while sendUpdates is on. The run is logged, and GET /api/events/{id}/meetings/runs/{runId} says what it did, and to whom. While the Google Meetings sync is in dry run, or with preview, it changes nothing and logs what it would do; with preview it runs whether or not the event's switch is on. The timed Google Meetings sync runs this for every active event with Meetings on. Allows 300 seconds.",
        params: [EVENT_ID],
        body: { kind: "json", fields: [{ name: "preview", type: "boolean", note: "true for a dry run whether or not the sync is live" }] },
        returns:
          '{ ok: true, runId: string | null, status: "succeeded" | "skipped", dryRun: boolean, unfinished: boolean, notes: string[], created, invited, removed, failures: number }',
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 409, error: "off", when: "the event's Meetings switch is off, and it is not a preview" },
          { status: 409, error: "already_running", when: "one of this event's syncs is under way" },
          { status: 409, error: "not_configured", when: "Google is not configured on this deployment" },
          { status: 409, error: "not_connected", when: "no Google account is connected, and the sync is live" },
          { status: 409, error: "revoked", when: "Google no longer accepts the connected account's token" },
          { status: 502, error: "google_error", when: "Google refused the sync; detail has its answer" },
        ],
      },
      {
        method: "GET",
        path: "/api/events/{id}/meetings/runs",
        summary: "Lists the event's Meetings syncs and previews, newest first, a page at a time.",
        access: "eventReader",
        token: true,
        notes: "A run that has said running for over 10 minutes is shown as failed.",
        params: [EVENT_ID],
        query: listQuery(EVENT_MEETING_RUN_LIST.sorts, "who started it, the trigger, the status or the error", "desc"),
        returns: `{ runs: { id, eventId, trigger: "schedule" | "manual", triggeredBy: string | null, status: "running" | "succeeded" | "failed", dryRun: boolean, startedAt, finishedAt, created, invited, removed, failures: number, error: string | null, notes: string[] }[], ${PAGE_FIELDS} }`,
      },
      {
        method: "GET",
        path: "/api/events/{id}/meetings/runs/{runId}",
        summary: "One of the event's Meetings syncs and a page of what it did, and to whom.",
        access: "eventReader",
        token: true,
        params: [EVENT_ID, { name: "runId", type: "string", required: true, note: "the run's id" }],
        query: listQuery(EVENT_MEETING_CHANGE_LIST.sorts, "the track, the action, the email or the detail"),
        returns: `{ run: { id, eventId, trigger: "schedule" | "manual", triggeredBy: string | null, status: "running" | "succeeded" | "failed", dryRun: boolean, startedAt, finishedAt, created, invited, removed, failures: number, error: string | null, notes: string[] }, changes: { id, trackName, day: string | null, action: "created" | "updated" | "cancelled" | "invited" | "removed" | "failed", email, detail: string | null, at }[], ${PAGE_FIELDS} }`,
        errors: [{ status: 404, error: "not_found", when: "no such run of this event" }],
      },
      {
        method: "GET",
        path: "/api/events/{id}/attendees",
        summary: "Lists who a session on one of the event's tracks is taught to, as its breakout groups are made from.",
        access: "eventReader",
        token: true,
        notes: `Everyone on the roster attending the track with an email, but the excluded, those who have left and anyone whose latest RSVP says they are not coming. title is an employee's title or a guest's role; track is null, since an event's sessions are taught to everyone on the track. Sorted by name; at most ${SCHEDULE_LIMITS.groupPeople}, with hasMore when there are more.`,
        params: [EVENT_ID],
        query: [{ name: "track", type: "string", required: true, note: "one of the event's track ids" }],
        returns: "{ track, attendees: { email, fullName, title, track: null }[], hasMore: boolean }",
        errors: [
          { status: 400, error: "invalid", when: "track is missing or not an id" },
          { status: 404, error: "not_found", when: "the track is not the event's" },
        ],
      },
      {
        method: "GET",
        path: "/api/events/{id}/sessions/{sessionId}/groups",
        summary: "Reads a breakout's groups: which instructor each attendee goes with.",
        access: "eventReader",
        token: true,
        notes: `As GET /api/scheduler/bootcamps/{id}/sessions/{sessionId}/groups. At most ${SCHEDULE_LIMITS.groupPeople}.`,
        params: [EVENT_ID, SESSION_ID],
        returns: "{ groups: { email, fullName, instructorEmail, track: string | null }[] }",
        errors: [{ status: 404, error: "not_found", when: "no such session on this event" }],
      },
      {
        method: "PUT",
        path: "/api/events/{id}/sessions/{sessionId}/groups",
        summary: "Replaces a breakout's groups.",
        access: "eventEditor",
        token: true,
        notes:
          "As PUT /api/scheduler/bootcamps/{id}/sessions/{sessionId}/groups: each instructorEmail on the session's staff, and each email someone GET /api/events/{id}/attendees lists for its track, or already in one of its groups. The schedule's Auto-assign shares out whoever is not assigned, each to the smallest group then, and saves them this way.",
        params: [EVENT_ID, SESSION_ID],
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
        returns: "{ groups: { email, fullName, instructorEmail, track: string | null }[] }",
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape, or an attendee is named twice" },
          { status: 400, error: "not_staff", when: "an instructorEmail is not on the session's staff; email names it" },
          { status: 400, error: "not_attendee", when: "an email is not on the track; email names it" },
          { status: 404, error: "not_found", when: "no such session on this event" },
          { status: 409, error: "not_breakout", when: "the session is not a breakout" },
        ],
      },
      {
        method: "POST",
        path: "/api/events/{id}/sessions/{sessionId}/slide",
        summary:
          "Makes a one-slide Google Slides deck for a breakout, as POST /api/scheduler/bootcamps/{id}/sessions/{sessionId}/slide does.",
        access: "eventEditor",
        token: true,
        notes: "Takes no body, and draws the breakout as saved: a card for each instructor, the leader first, with their room and group.",
        params: [EVENT_ID, SESSION_ID],
        returns: "201 { url: string, instructors: number, attendees: number }",
        errors: [
          { status: 404, error: "not_found", when: "no such session on this event" },
          { status: 409, error: "not_breakout", when: "the session is not a breakout" },
          {
            status: 409,
            error: "google_not_configured | google_not_connected | google_reconnect | no_email",
            when: "Google is not set up for it, or the Google account needs connecting again; message says which",
          },
          { status: 502, error: "failed", when: "Google refused or could not be reached" },
        ],
      },
      {
        method: "GET",
        path: "/api/events/{id}/schedule/copy",
        summary: "Lists the earlier events whose schedule this one can be started from, latest first.",
        access: "eventEditor",
        token: true,
        notes: "Only events with at least one session, up to 20.",
        params: [EVENT_ID],
        returns: `{ sources: { id, startDate: "YYYY-MM-DD", sessions: number, name }[] }`,
      },
      {
        method: "POST",
        path: "/api/events/{id}/schedule/copy",
        summary: "Makes an event's schedule a copy of another event's.",
        access: "eventEditor",
        token: true,
        notes:
          "As POST /api/scheduler/bootcamps/{id}/schedule/copy, between two events. Each of this event's tracks is filled from the other's track of the same name, or else from the one in the same place; a track of the other with nowhere to go is left out, and notes says so. Sessions keep their day of their track. Checklists come with the days copied; an event has no Prep Day.",
        params: [EVENT_ID],
        body: {
          kind: "json",
          fields: [
            { name: "from", type: "string", required: true, note: "the event to copy" },
            { name: "replace", type: "boolean", note: "true to replace the sessions it has" },
            {
              name: "parts",
              type: "{ sessions?: boolean, staff?: boolean, rooms?: boolean, assessments?: boolean, checklists?: boolean }",
              note: "as for a bootcamp; assessments does nothing here, an event's breakout keeping No assessment",
            },
          ],
        },
        returns: "{ sessions: number, checklistItems: number, notes: string[] }",
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 400, error: "same_bootcamp", when: "from is this event" },
          { status: 400, error: "nothing_picked", when: "parts leaves out both sessions and checklists" },
          { status: 404, error: "not_found", when: "from is not an event" },
          { status: 409, error: "has_sessions", when: "it has sessions and replace is not true" },
        ],
      },
      {
        method: "GET",
        path: "/api/events/{id}/checklist",
        summary:
          "Counts the checklist items of each half of each track-day, and how many are done, and lists those the schedule marks at their time.",
        access: "eventReader",
        token: true,
        notes:
          "As GET /api/scheduler/bootcamps/{id}/checklist, on the event's tracks by id. An event has no Prep Day: every item is on day 1 or later of its track.",
        params: [EVENT_ID],
        returns:
          '{ days: { track, day: number, period: "am" | "pm", total: number, done: number }[], marks: { id, track, day: number, alarm: number, name, ownerEmail: string | null, ownerName, mentions: { email, fullName }[] }[] }',
      },
      {
        method: "GET",
        path: "/api/events/{id}/checklist/{track}/{day}",
        summary: "Lists what is to be done on one day of one of the event's tracks, Day and Evening together.",
        access: "eventReader",
        token: true,
        notes: `As GET /api/scheduler/bootcamps/{id}/checklist/{track}/{day}. Whole: a track-day holds at most ${CHECKLIST_LIMITS.itemsPerDay} items.`,
        params: CHECKLIST_DAY,
        returns: `{ items: ${CHECKLIST_ITEM_ROW}[] }`,
        errors: [{ status: 404, error: "not_found", when: "track is not an id, or day is not 0 to 30" }],
      },
      {
        method: "POST",
        path: "/api/events/{id}/checklist/{track}/{day}",
        summary: "Adds an item to the Day or Evening half of one track-day's checklist, recording you as who wrote it.",
        access: "eventEditor",
        token: true,
        notes:
          "The body and answers are those of POST /api/scheduler/bootcamps/{id}/checklist/{track}/{day}; the owner and anyone tagged must be on the event's staff: an Events Administrator or on its Additional Staff.",
        params: CHECKLIST_DAY,
        body: {
          kind: "json",
          fields: [
            { name: "name", type: "string", required: true, note: `up to ${CHECKLIST_LIMITS.name} characters` },
            { name: "period", type: `"am" | "pm"`, note: "am is Day, pm is Evening; am when omitted" },
            { name: "alarm", type: "number | null", note: "when it is due, in minutes after midnight (0 to 1439)" },
            { name: "ownerEmail", type: "string | null", note: "someone on the event's staff; omit for nobody" },
            { name: "mentions", type: "string[]", note: `the emails its name tags with "@", up to ${SCHEDULE_LIMITS.mentions}` },
          ],
        },
        returns: `201 ${CHECKLIST_ITEM_ROW}`,
        errors: [
          { status: 400, error: "invalid", when: "name is empty or too long, or period is neither am nor pm" },
          { status: 400, error: "no_day", when: "the track is not the event's, or does not run that day" },
          { status: 400, error: "not_instructor", when: "ownerEmail or a mention is not on the event's staff; email names it" },
          { status: 404, error: "not_found", when: "track is not an id, or day is not 0 to 30" },
          { status: 409, error: "full", when: `the day already has ${CHECKLIST_LIMITS.itemsPerDay} items` },
        ],
      },
      {
        method: "PATCH",
        path: "/api/events/{id}/checklist/items/{itemId}",
        summary: "Ticks a checklist item done or back to do, changes its name, owner or time, or moves it.",
        access: "eventReader",
        token: true,
        notes:
          "As PATCH /api/scheduler/bootcamps/{id}/checklist/items/{itemId}, with Edit on the event in place of a Training Administrator: anyone at View ticks only an item they own; changing or moving one takes Edit. track is one of the event's track ids.",
        params: [EVENT_ID, { name: "itemId", type: "string", required: true, note: "the item's id" }],
        body: {
          kind: "json",
          fields: [
            { name: "done", type: "boolean" },
            { name: "track", type: "string", note: "one of the event's track ids, to move it there" },
            { name: "day", type: "number", note: "to move it to another day of the track, from 1" },
            { name: "period", type: `"am" | "pm"` },
            { name: "position", type: "number", note: `its place in the half-day, first at 0; 0 to ${CHECKLIST_LIMITS.itemsPerDay}` },
            { name: "name", type: "string" },
            { name: "alarm", type: "number | null" },
            { name: "ownerEmail", type: "string | null" },
            { name: "mentions", type: "string[]", note: "with name" },
          ],
        },
        returns: CHECKLIST_ITEM_ROW,
        errors: [
          { status: 400, error: "invalid", when: "nothing to change is given, or a field is the wrong type" },
          { status: 400, error: "no_day", when: "the track is not the event's, or does not run that day" },
          { status: 400, error: "not_instructor", when: "ownerEmail or a mention is not on the event's staff" },
          { status: 403, error: "forbidden", when: "you are at View and name, alarm, ownerEmail, track, day, period or position is given" },
          { status: 403, error: "not_owner", when: "you are at View and it is not yours" },
          { status: 404, error: "not_found", when: "no such item on this event" },
          { status: 409, error: "full", when: `the day it is moved to already has ${CHECKLIST_LIMITS.itemsPerDay} items` },
        ],
      },
      {
        method: "DELETE",
        path: "/api/events/{id}/checklist/items/{itemId}",
        summary: "Removes a checklist item.",
        access: "eventEditor",
        token: true,
        params: [EVENT_ID, { name: "itemId", type: "string", required: true, note: "the item's id" }],
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "no such item on this event" }],
      },
      {
        method: "GET",
        path: "/api/events/{id}/surveys",
        summary: "Lists the track-days that have a daily survey out, as the schedule's Assign Surveys buttons read them.",
        access: "eventReader",
        token: true,
        notes: "An unassigned survey is left out. assigned is how many people were sent it, answered how many have answered.",
        params: [EVENT_ID],
        returns: `{ days: ${EVENT_SURVEY_DAY_SHAPE}[] }`,
      },
      {
        method: "POST",
        path: "/api/events/{id}/surveys",
        summary: "Sends one day of one track's daily survey to everyone on the roster attending that track.",
        access: "eventEditor",
        token: true,
        notes: `It asks about every session of that track's day but the unstructured, in the order they start, as they stand now, and goes to everyone on the roster on that track but the excluded, those who have left, outside guests and anyone whose latest RSVP says they are not coming, at most ${SURVEY_LIMITS.people} of them; hasMore says there were more. Each person has one copy: calling it again sends it to anyone on the track since, and nobody twice, with the sessions it was first sent with. One that was unassigned is brought back with the day's sessions as they now stand, keeping the answers to those still on it. A day with no sessions to ask about makes the survey and sends it to no one. Nothing is posted in Slack; the roster finds it at /intake (GET /api/me/forms).`,
        params: [EVENT_ID],
        body: {
          kind: "json",
          fields: [
            { name: "track", type: "string", required: true, note: "one of the event's track ids" },
            { name: "day", type: "integer", required: true, note: "the day of that track, from 1" },
          ],
        },
        returns: `{ surveys: { id, sessions: number, created: boolean, sent: number, hasMore: boolean }[], slack: null, days: ${EVENT_SURVEY_DAY_SHAPE}[] }`,
        errors: [
          { status: 400, error: "invalid", when: "the body is not that shape" },
          { status: 404, error: "no_such_day", when: "the track is not the event's, or does not run that day" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/events/{id}/surveys",
        summary: "Unassigns one day of one track's daily survey, keeping every answer given.",
        access: "eventEditor",
        token: true,
        notes:
          "The roster no longer sees it; its results stay on the event's Surveys tab. unassigned is how many surveys were taken back, 0 or 1.",
        params: [EVENT_ID],
        body: {
          kind: "json",
          fields: [
            { name: "track", type: "string", required: true, note: "one of the event's track ids" },
            { name: "day", type: "integer", required: true, note: "the day of that track, from 1" },
          ],
        },
        returns: `{ unassigned: number, days: ${EVENT_SURVEY_DAY_SHAPE}[] }`,
        errors: [{ status: 400, error: "invalid", when: "the body is not that shape" }],
      },
      {
        method: "GET",
        path: "/api/events/{id}/superlatives",
        summary: "Says whether the event's superlatives are out, as its Superlatives tab's Send Superlatives button reads it.",
        access: "eventReader",
        token: true,
        notes: "status is null while they are not out.",
        params: [EVENT_ID],
        returns: "{ status: { assigned: number, answered: number } | null }",
      },
      {
        method: "POST",
        path: "/api/events/{id}/superlatives",
        summary: "Sends the event's superlatives survey to its roster, to vote for one another.",
        access: "eventEditor",
        token: true,
        notes: `It asks the standing list of superlatives, edited on Logistics settings (PUT /api/logistics/superlatives), of everyone on the roster a daily survey would go to, on any track, at most ${SURVEY_LIMITS.people}; hasMore says there were more. An event has at most one. Once out, calling it again sends it to anyone on the roster since, and they can be voted for too. One that was unassigned is brought back with the list and the roster as they now stand, keeping each vote that still fits. Nothing is posted in Slack.`,
        params: [EVENT_ID],
        returns:
          "{ survey: { id, created: boolean, sent: number, hasMore: boolean, superlatives: number }, slack: null, status: { assigned: number, answered: number } | null }",
        errors: [
          { status: 409, error: "no_superlatives", when: "the standing list is empty" },
          { status: 409, error: "no_class", when: "fewer than two people on the roster can answer" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/events/{id}/superlatives",
        summary: "Unassigns the event's superlatives survey, keeping every vote given.",
        access: "eventEditor",
        token: true,
        params: [EVENT_ID],
        returns: "{ unassigned: number, status: null }",
      },
      {
        method: "GET",
        path: "/api/events/{id}/survey-results",
        summary: "Lists the event's daily surveys and its superlatives, as its Surveys tab shows them.",
        access: "eventReader",
        token: true,
        notes: `Every daily survey sent to anyone, unassigned ones included, by the day of the event it is about and then by track, at most ${PAGE_SIZE}. average is the mean of the day-overall ratings, null before anyone has answered. superlatives is null until they have been sent. Read each survey's results with GET /api/survey-results/{id} and GET /api/survey-results/superlatives/{id}, which take View on the event for an event's.`,
        params: [EVENT_ID],
        returns:
          "{ surveys: { id, trackId, trackName, day: number, date, sessions: number, assigned: number, responses: number, average: number | null, unassigned: boolean }[], superlatives: { id, superlatives: number, assigned: number, responses: number, unassigned: boolean } | null }",
      },
    ],
  },
  {
    id: "event-settings",
    title: "Event Settings",
    intro: "The rule groups that decide who should attend an event, and the RSVP forms an event can start from.",
    endpoints: [
      {
        method: "GET",
        path: "/api/event-settings/rule-groups",
        summary: "Lists the rule groups, a page at a time.",
        access: "eventsUser",
        token: true,
        query: listQuery(EVENT_RULE_GROUP_LIST.sorts, "the name"),
        returns: `{ ruleGroups: { id, name, match, rules: ${RULE_SHAPE}[], events: number, updatedAt }[], ${PAGE_FIELDS} }`,
        notes: "events is how many event tracks have the group in one of their spaces.",
      },
      {
        method: "POST",
        path: "/api/event-settings/rule-groups",
        summary: "Adds a rule group.",
        access: "eventsAdmin",
        token: true,
        body: { kind: "json", fields: RULE_GROUP_BODY },
        returns: "201 { id }",
        errors: [
          { status: 400, error: "invalid", when: "a rule's field, operator or values do not fit" },
          { status: 409, error: "duplicate", when: "a group has that name" },
          { status: 409, error: "full", when: `there are ${EVENT_LIMITS.ruleGroups} already` },
        ],
      },
      {
        method: "POST",
        path: "/api/event-settings/rule-groups/preview",
        summary: "Shows who a group of rules would match now, before it is saved.",
        access: "eventsAdmin",
        token: true,
        changesNothing: true,
        body: {
          kind: "json",
          fields: [
            { name: "match", type: '"all" | "any"' },
            { name: "rules", type: `${RULE_SHAPE}[]`, required: true },
            { name: "q", type: "string", note: "narrows the people listed by name, email or title" },
            { name: "page", type: "number" },
          ],
        },
        returns: `{ total: number, people: { email, fullName, title, department, site }[], ${PAGE_FIELDS} }`,
        errors: [{ status: 400, error: "invalid", when: "a rule's field, operator or values do not fit" }],
      },
      {
        method: "GET",
        path: "/api/event-settings/rule-groups/{id}",
        summary: "Reads one rule group.",
        access: "eventsUser",
        token: true,
        params: [{ name: "id", type: "string", required: true }],
        returns: `{ id, name, match, rules: ${RULE_SHAPE}[], events: number, updatedAt }`,
        errors: [{ status: 404, error: "not_found", when: "no such group" }],
      },
      {
        method: "PATCH",
        path: "/api/event-settings/rule-groups/{id}",
        summary: "Changes a rule group, then refreshes the roster of every event with a track that has it.",
        access: "eventsAdmin",
        token: true,
        params: [{ name: "id", type: "string", required: true }],
        body: { kind: "json", fields: RULE_GROUP_BODY.map((f) => ({ ...f, required: false })) },
        returns: "{ refreshed: number }",
        errors: [
          { status: 400, error: "invalid", when: "a rule's field, operator or values do not fit" },
          { status: 404, error: "not_found", when: "no such group" },
          { status: 409, error: "duplicate", when: "another group has that name" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/event-settings/rule-groups/{id}",
        summary: "Removes a rule group, from every track that had it. Their rosters stay as they stand until the next refresh.",
        access: "eventsAdmin",
        token: true,
        params: [{ name: "id", type: "string", required: true }],
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "no such group" }],
      },
      {
        method: "GET",
        path: "/api/event-settings/fields/{field}",
        summary: "Lists the values a text field holds across active employees, most common first, at most 100.",
        access: "eventsAdmin",
        token: true,
        params: [{ name: "field", type: "string", required: true, note: "a text field of the rules" }],
        query: [{ name: "q", type: "string", note: "only values containing this" }],
        returns: "{ values: { value, count }[] }",
        errors: [{ status: 404, error: "not_found", when: "not a text field" }],
      },
      {
        method: "GET",
        path: "/api/event-settings/session-types",
        summary:
          "Lists the session types that start a new session on an event's schedule, a page at a time, in the order the session dialog offers them.",
        access: "eventsUser",
        token: true,
        notes: "Not the Scheduler's list: events and bootcamps each keep their own.",
        query: listQuery(SESSION_TYPE_LIST.sorts, "the name or the description"),
        returns: `{ sessionTypes: ${SESSION_TYPE_SHAPE}[], ${PAGE_FIELDS} }`,
      },
      {
        method: "POST",
        path: "/api/event-settings/session-types",
        summary: "Adds a session type for events.",
        access: "eventsAdmin",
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
        path: "/api/event-settings/session-types/{id}",
        summary: "Changes an events session type.",
        access: "eventsAdmin",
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
        path: "/api/event-settings/session-types/{id}",
        summary: "Removes an events session type.",
        access: "eventsAdmin",
        token: true,
        notes: "Sessions started from it keep everything they took from it.",
        params: [{ name: "id", type: "string", required: true, note: "the type's id" }],
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "no such type" }],
      },
      {
        method: "GET",
        path: "/api/event-settings/templates",
        summary: "Lists the RSVP templates, a page at a time.",
        access: "eventsUser",
        token: true,
        query: listQuery(EVENT_TEMPLATE_LIST.sorts, "the name"),
        returns: `{ templates: { id, name, introduction, questions: ${QUESTION_SHAPE}[], updatedAt }[], ${PAGE_FIELDS} }`,
      },
      {
        method: "POST",
        path: "/api/event-settings/templates",
        summary: "Adds an RSVP template.",
        access: "eventsAdmin",
        token: true,
        body: { kind: "json", fields: TEMPLATE_BODY },
        returns: "201 { id }",
        errors: [
          { status: 400, error: "invalid", when: "a question is incomplete, or two share an id" },
          { status: 409, error: "duplicate", when: "a template has that name" },
          { status: 409, error: "full", when: `there are ${EVENT_LIMITS.templates} already` },
        ],
      },
      {
        method: "GET",
        path: "/api/event-settings/templates/{id}",
        summary: "Reads one RSVP template.",
        access: "eventsUser",
        token: true,
        params: [{ name: "id", type: "string", required: true }],
        returns: `{ id, name, introduction, questions: ${QUESTION_SHAPE}[], updatedAt }`,
        errors: [{ status: 404, error: "not_found", when: "no such template" }],
      },
      {
        method: "PUT",
        path: "/api/event-settings/templates/{id}",
        summary: "Replaces an RSVP template. Events started from it keep their own copy.",
        access: "eventsAdmin",
        token: true,
        params: [{ name: "id", type: "string", required: true }],
        body: { kind: "json", fields: TEMPLATE_BODY },
        returns: "{ ok: true }",
        errors: [
          { status: 404, error: "not_found", when: "no such template" },
          { status: 409, error: "duplicate", when: "another template has that name" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/event-settings/templates/{id}",
        summary: "Removes an RSVP template.",
        access: "eventsAdmin",
        token: true,
        params: [{ name: "id", type: "string", required: true }],
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "no such template" }],
      },
    ],
  },
];
