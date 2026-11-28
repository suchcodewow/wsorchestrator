import { EVENT_LIMITS, INTAKE_LIMITS, SCHEDULE_LIMITS } from "@/db/schema";
import { EVENT_FIELDS, OPERATORS } from "@/lib/events/fields";
import { EVENT_LIST, EVENT_ROSTER_LIST, EVENT_RSVP_LIST, EVENT_RULE_GROUP_LIST, EVENT_TEMPLATE_LIST } from "@/lib/list-specs";
import { PAGE_FIELDS, listQuery } from "./paging";
import type { EndpointGroup, Field } from "./types";

const EVENT_ID: Field = { name: "id", type: "string", required: true, note: "the event's id" };

const TRACK_SHAPE =
  "{ id, name, startDay: number, days: number, hotelFrom: number | null, hotelTo: number | null, ruleGroupId: string | null, sessions: number }";
const ACCESS_SHAPE = '{ email, level: "view" | "edit" | "admin", name: string | null }';
const QUESTION_SHAPE =
  '{ id, kind: "short" | "paragraph" | "choice" | "checkboxes" | "dropdown", title, description, required: boolean, options: string[], other: boolean, sensitive: boolean }';
const SESSION_SHAPE =
  "{ id, trackId, day: number, start: number, minutes: number, lane: number, name, description, emoji, color, roomId: string | null, presenter, updatedAt }";
const ROSTER_SHAPE =
  '{ id, email: string | null, external: boolean, name, firstName, lastName, role, department, site, source: "rule" | "added", excluded: boolean, left: boolean, tracks: string[], tracksPinned: boolean, notes, rsvp: boolean | null, addedAt }';
const RULE_SHAPE = "{ id, field, operator, values: string[] }";

const fieldList = Object.entries(EVENT_FIELDS)
  .map(([id, f]) => `${id} (${f.kind}: ${OPERATORS[f.kind].map((o) => o.id).join(", ")})`)
  .join("; ");

const EVENT_BODY: Field[] = [
  { name: "name", type: "string", required: true, note: `up to ${EVENT_LIMITS.name} characters` },
  { name: "location", type: "string", note: `where it is held, up to ${EVENT_LIMITS.location} characters` },
  { name: "startDate", type: "string", required: true, note: "YYYY-MM-DD, day 1 of the event" },
  { name: "facilityId", type: "string | null", note: "a Scheduler settings facility, whose rooms its sessions use" },
  { name: "ruleGroupId", type: "string | null", note: "the rule group its roster follows" },
  { name: "rosterLocked", type: "boolean", note: "true keeps the roster as it is through HiBob syncs, apart from marking leavers" },
  {
    name: "tracks",
    type: "{ id?, name, startDay, days, hotelFrom, hotelTo, ruleGroupId, copyFrom? }[]",
    required: true,
    note:
      `1 to ${EVENT_LIMITS.tracks}, in order. Give a track's id to keep it, its schedule and who is on it; a track left out is removed with its schedule. ` +
      `startDay is the event day it begins, 1 to ${EVENT_LIMITS.trackStart}; days is 1 to ${EVENT_LIMITS.trackDays}. hotelFrom and hotelTo are the event days whose nights its attendees need a room, 0 being the night before day 1, both null for none. ` +
      "ruleGroupId narrows the track to those of the roster that group matches. copyFrom, on a new track, is another event's track whose sessions it starts with.",
  },
  {
    name: "access",
    type: '{ email, level: "view" | "edit" | "admin" }[]',
    note: `Access controls, up to ${EVENT_LIMITS.access}: anyone at all, employee or not, by email. It replaces the whole list. Only an Events Administrator adds or removes someone at admin.`,
  },
];

const EVENT_ERRORS = [
  { status: 400, error: "invalid", when: "the body is not that shape" },
  { status: 400, error: "unknown_track", when: "a track id is not one of this event's, or copyFrom names a track you cannot open" },
  { status: 400, error: "unknown_reference", when: "the facility or a rule group does not exist" },
  { status: 400, error: "duplicate_access", when: "an email appears twice in access" },
];

const RULE_GROUP_BODY: Field[] = [
  { name: "name", type: "string", required: true, note: `up to ${EVENT_LIMITS.name} characters, unique ignoring case` },
  { name: "match", type: '"all" | "any"', note: "everyone matching each rule, or anyone matching one; default all" },
  {
    name: "rules",
    type: `${RULE_SHAPE}[]`,
    required: true,
    note: `up to ${EVENT_LIMITS.rules}. A rule with several values matches any of them. Fields and their operators: ${fieldList}. matches takes * as a wildcard. A date takes one YYYY-MM-DD; a yes/no takes Yes or No; a person or chain takes emails.`,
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
      "Events Viewers and above read every event and Events Administrators change any of them; anyone else reaches an event only through its Access controls, at view, edit or admin. " +
      "Admin is edit plus the answers to sensitive RSVP questions. On the /api/events/{id} routes an event you cannot open is a 404, never a 403.",
    endpoints: [
      {
        method: "GET",
        path: "/api/events",
        summary: "Lists events, a page at a time.",
        access: "eventsUser",
        token: true,
        notes: "Everyone below Events Viewer sees only the events they are named on. Events that have ended are left out unless past=1.",
        query: [
          ...listQuery(EVENT_LIST.sorts, "the name or location", "desc"),
          { name: "past", type: '"1"', note: "include events that have ended" },
        ],
        returns: `{ events: { id, name, location, startDate, endDate, tracks: number, roster: number, ruleGroupName: string | null }[], ${PAGE_FIELDS} }`,
      },
      {
        method: "POST",
        path: "/api/events",
        summary: "Creates an event with its tracks and Access controls, and fills its roster from its rule group.",
        access: "eventsAdmin",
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
        summary: "Reads one event, with its tracks, Access controls and RSVP form, and your level on it.",
        access: "eventReader",
        token: true,
        params: [EVENT_ID],
        returns: `{ id, name, location, startDate, endDate, facilityId, facilityName, ruleGroupId, ruleGroupName, rosterLocked, rosterRefreshedAt, rsvpOpen, rsvpIntroduction, rsvpQuestions: ${QUESTION_SHAPE}[], rsvpTemplateId, tracks: ${TRACK_SHAPE}[], access: ${ACCESS_SHAPE}[], level }`,
        errors: [{ status: 404, error: "not_found", when: "no such event, or one you cannot open" }],
      },
      {
        method: "PATCH",
        path: "/api/events/{id}",
        summary: "Changes an event: any of its fields, its tracks or its Access controls.",
        access: "eventEditor",
        token: true,
        notes: "Changing its tracks or rule group, or unlocking its roster, refreshes the roster.",
        params: [EVENT_ID],
        body: { kind: "json", fields: EVENT_BODY.map((f) => ({ ...f, required: false })) },
        returns: "{ ok: true }",
        errors: [
          ...EVENT_ERRORS,
          { status: 403, error: "admin_only", when: "access adds or removes someone at admin, and you are not an Events Administrator" },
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
        summary: "Reads the event's schedule: each track's days and their sessions, and the rooms of its facility.",
        access: "eventReader",
        token: true,
        params: [EVENT_ID],
        returns: `{ startDate, rooms: { id, name, capacity }[], tracks: { id, name, startDay, days, sessions: ${SESSION_SHAPE}[][] }[] }`,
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
              type: "{ trackId, day, sessions: { id, start, minutes, lane? }[] }[]",
              required: true,
              note: `each track-day that changed, with every session it now holds, up to ${SCHEDULE_LIMITS.sessionsPerDay}`,
            },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid", when: "a day or a session is named twice" },
          { status: 400, error: "no_day", when: "a day is past its track's last" },
          { status: 400, error: "overlap", when: "two sessions of one lane overlap, or one runs past midnight" },
          { status: 409, error: "stale", when: "a day named no longer holds exactly those sessions" },
        ],
      },
      {
        method: "POST",
        path: "/api/events/{id}/sessions",
        summary: "Adds a session to one day of one track.",
        access: "eventEditor",
        token: true,
        params: [EVENT_ID],
        body: {
          kind: "json",
          fields: [
            { name: "trackId", type: "string", required: true },
            { name: "day", type: "number", required: true, note: "1-based within the track" },
            { name: "start", type: "number", note: "minutes after midnight; left out, after the day's last session" },
            { name: "lane", type: "number", note: "0 for the main line, 1 or 2 beside it" },
            { name: "name", type: "string", required: true },
            { name: "minutes", type: "number", required: true, note: "15 to 600, on the quarter hour" },
            { name: "description", type: "string" },
            { name: "emoji", type: "string" },
            { name: "color", type: "string" },
            { name: "roomId", type: "string | null", note: "one of the event's facility's rooms" },
            { name: "presenter", type: "string", note: `up to ${EVENT_LIMITS.presenter} characters` },
          ],
        },
        returns: `201 { session: ${SESSION_SHAPE} }`,
        errors: [
          { status: 400, error: "no_day", when: "the day is past the track's last" },
          { status: 400, error: "unknown_room", when: "the room is not one of the event's facility's" },
          { status: 404, error: "not_found", when: "no such track on this event" },
          { status: 409, error: "day_full", when: `the day already has ${SCHEDULE_LIMITS.sessionsPerDay} sessions` },
          { status: 409, error: "no_room", when: "it would push another session later" },
          { status: 409, error: "past_midnight", when: "it would run past midnight" },
        ],
      },
      {
        method: "PATCH",
        path: "/api/events/{id}/sessions/{sessionId}",
        summary: "Changes a session's name, look, length, room or presenter.",
        access: "eventEditor",
        token: true,
        params: [EVENT_ID, { name: "sessionId", type: "string", required: true }],
        body: {
          kind: "json",
          fields: ["name", "emoji", "color", "minutes", "description", "roomId", "presenter"].map((name) => ({
            name,
            type: name === "minutes" ? "number" : "string",
          })),
        },
        returns: `{ session: ${SESSION_SHAPE} }`,
        errors: [
          { status: 404, error: "not_found", when: "no such session on this event" },
          { status: 409, error: "no_room", when: "made longer, it would push another session later" },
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
        path: "/api/events/{id}/roster",
        summary: "Lists the event's roster a page at a time, with its counts and the rooms needed each night.",
        access: "eventReader",
        token: true,
        params: [EVENT_ID],
        query: [
          ...listQuery(EVENT_ROSTER_LIST.sorts, "the name, email, role, department or site"),
          { name: "filter", type: '"in" | "excluded" | "left" | "all"', note: "default in: neither taken off nor left" },
          { name: "track", type: "string", note: "only those on this track" },
        ],
        returns: `{ people: ${ROSTER_SHAPE}[], ${PAGE_FIELDS}, counts: { in, excluded, left, attending, declined, tracks: Record<trackId, number> }, nights: { night, rooms, confirmed }[] }`,
      },
      {
        method: "POST",
        path: "/api/events/{id}/roster",
        summary: "Adds someone by hand: an employee by email, or a guest from outside the company.",
        access: "eventEditor",
        token: true,
        notes: "An employee taken off earlier is put back. Without tracks, they go on every track that has no rule group of its own.",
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
          ],
        },
        returns: "201 { id }",
        errors: [
          { status: 400, error: "unknown_track", when: "a track is not this event's" },
          { status: 404, error: "not_employee", when: "no active employee has that email" },
          { status: 409, error: "exists", when: "they are on the roster already" },
          { status: 409, error: "full", when: `the roster holds ${EVENT_LIMITS.roster.toLocaleString()} already` },
        ],
      },
      {
        method: "GET",
        path: "/api/events/{id}/roster/changes",
        summary: "Shows whom a refresh would add and drop, the first 100 of each, without changing anything.",
        access: "eventReader",
        token: true,
        params: [EVENT_ID],
        query: [{ name: "ruleGroupId", type: "string", note: "a group to compare with in place of the event's own" }],
        returns:
          "{ joining: { total, people: { email, fullName, title, department, site }[] }, leaving: { total, people: { email, name }[] } }",
      },
      {
        method: "POST",
        path: "/api/events/{id}/roster/refresh",
        summary: "Brings the roster up to date with its rules now, as a HiBob sync would.",
        access: "eventEditor",
        token: true,
        notes: "A locked roster only has its leavers marked, unless force is true.",
        params: [EVENT_ID],
        body: { kind: "json", fields: [{ name: "force", type: "boolean", note: "refresh a locked roster too" }] },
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
        method: "PATCH",
        path: "/api/events/{id}/roster/{rosterId}",
        summary: "Takes someone off the roster or puts them back, picks their tracks, or changes a guest's details.",
        access: "eventEditor",
        token: true,
        params: [EVENT_ID, { name: "rosterId", type: "string", required: true }],
        body: {
          kind: "json",
          fields: [
            { name: "excluded", type: "boolean", note: "taken off by hand; the rules never put them back" },
            { name: "tracks", type: "string[] | null", note: "picked by hand; null goes back to what the rules give them" },
            { name: "notes", type: "string" },
            { name: "firstName", type: "string", note: "a guest's only" },
            { name: "lastName", type: "string", note: "a guest's only" },
            { name: "role", type: "string", note: "a guest's only" },
            { name: "email", type: "string | null", note: "a guest's only" },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid", when: "a guest's field on an employee" },
          { status: 400, error: "unknown_track", when: "a track is not this event's" },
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
          { status: 409, error: "from_rules", when: "the rules put them on; set excluded instead" },
        ],
      },
      {
        method: "PUT",
        path: "/api/events/{id}/rsvp/form",
        summary: "Saves the RSVP form's introduction and questions, or only opens or closes it.",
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
              note: `up to ${INTAKE_LIMITS.questions}; leave out with introduction to send only open`,
            },
            { name: "open", type: "boolean", note: "whether those on the roster can answer it" },
          ],
        },
        returns: "{ updatedAt } or { ok: true }",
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
        returns: `{ responses: { email, name, attending: boolean, answers: Record<questionId, string | string[]>, submittedAt }[], ${PAGE_FIELDS} }`,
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
            { name: "attending", type: "boolean", required: true },
            { name: "answers", type: "Record<questionId, string | string[]>", required: true, note: "ignored when not attending" },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "required", when: "a required question is unanswered; questionId names it" },
          { status: 400, error: "not_an_option", when: "an answer is not one of its question's options" },
          { status: 404, error: "not_on_roster", when: "they are not on the roster" },
        ],
      },
      {
        method: "GET",
        path: "/api/events/{id}/rsvp/summary",
        summary: "Counts the RSVPs: who has answered, who is coming, and each question's answers.",
        access: "eventReader",
        token: true,
        notes: "Sensitive questions are left out below admin.",
        params: [EVENT_ID],
        returns: "{ invited, responded, attending, declined, questions: { id, title, kind, answered, options: { option, count }[] }[] }",
      },
      {
        method: "GET",
        path: "/api/events/{id}/rsvp/me",
        summary: "Reads your own RSVP to an event whose roster you are on, with its form.",
        access: "rosterMember",
        token: true,
        params: [EVENT_ID],
        returns: `{ eventId, name, location, startDate, open, form: { introduction, questions: ${QUESTION_SHAPE}[] }, attending: boolean | null, answers, submittedAt }`,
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
            { name: "attending", type: "boolean", required: true },
            { name: "answers", type: "Record<questionId, string | string[]>", required: true, note: "ignored when not attending" },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "required", when: "a required question is unanswered; questionId names it" },
          { status: 400, error: "not_an_option", when: "an answer is not one of its question's options" },
          { status: 404, error: "not_on_roster", when: "you are not on the roster" },
          { status: 409, error: "closed", when: "the RSVP is not open" },
        ],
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
        summary: "Changes a rule group, then refreshes the roster of every unlocked event that follows it.",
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
        summary: "Removes a rule group. Events that followed it keep their roster and follow no rules.",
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
