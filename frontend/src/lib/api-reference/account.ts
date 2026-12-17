import { FLAG_GROUP_LIST, MY_CHECKLIST_LIST, MY_MENTION_LIST, ORG_SECRET_LIST, REPO_LIST } from "@/lib/list-specs";
import { PAGE_FIELDS, listQuery } from "./paging";
import type { EndpointGroup } from "./types";

/** One checklist item, as the Scheduler's routes and the inbox return it. */
export const CHECKLIST_ITEM_ROW =
  '{ id, track: "btc" | "int" | "btc_se" | "int_se", day: number, period: "am" | "pm", position: number, name, alarm: number | null, ownerEmail: string | null, ownerName, done: boolean, doneAt: string | null, doneByName, createdBy: string | null, createdByName, createdByEmail, createdAt, mentions: { email, fullName }[] }';

const ORG_SECRET_SEARCH = "the id, the file name, the kind or who last stored it";

const ORG_SECRET_ROW =
  '{ id, identifier, kind: "text" | "file", fileName: string | null, bytes: number, createdAt, updatedAt, updatedBy: string | null, usable: boolean }';

const TEMPLATE_SOURCE_ROW =
  "{ id, accountId, accountName: string | null, orgIdentifier, orgName: string | null, projectIdentifier: string | null, projectName: string | null, tail, createdAt, addedBy: string | null, usable: boolean, mine: boolean }";

const SOURCE_STATUS = "{ tokenOk: boolean, orgOk: boolean, projectOk: boolean | null, ok: boolean, detail?: string }";

const HARNESS_TOKEN_SUMMARY =
  '{ id, kind: "pat" | "sat", accountId, accountName: string | null, principal: string | null, principalType: string | null, tail, permissions: { permission, resourceType, permitted: boolean }[], verifiedAt: string | null, createdAt, usable: boolean, lastDeploy: { orgName, orgIdentifier, orgUrl, at, content: { official: boolean, mySecrets: boolean, myTemplates: string[] } | null } | null, scrub: { pending, scrubbed, skipped, failed, dueAt: string | null, scrubbedAt: string | null, orgs: string[], problems: { secretIdentifier, orgIdentifier, status, note: string | null }[] } }';

const SCRUB_RUN =
  '{ scrubbed: number, skipped: number, failed: number, problems: { secretIdentifier, status: "skipped" | "failed", note: string | null }[] }';

const FLAG_GROUP_SEARCH = "the name, the description, a flag or who last saved it";

const FLAG_GROUP_ROW = "{ id, name, description, flags: string[], updatedAt, updatedBy: string | null }";

const FLAG_GROUP_BODY = [
  { name: "name", type: "string", required: true, note: "trimmed, 1–120 characters; unique, ignoring case, among the same owner's groups" },
  { name: "description", type: "string", note: "trimmed; cut at 1000 characters" },
  {
    name: "flags[]",
    type: "string[]",
    required: true,
    note: "Harness feature flag identifiers (letters, digits, _ . $ -, 200 characters at most), each turned on for the account; blanks and repeats are dropped; 200 at most",
  },
];

const FLAG_GROUP_ERRORS = [
  { status: 400, error: "malformed", when: "the body is not JSON, or name or flags is missing or the wrong type" },
  { status: 400, error: "invalid_name", when: "name is blank or over 120 characters" },
  { status: 400, error: "invalid_flag", when: "a flag is not a Harness feature flag identifier" },
  { status: 400, error: "too_many", when: "more than 200 flags" },
  { status: 409, error: "duplicate", when: "another group of the same owner already has that name" },
];

/** The four routes of one owner's feature flag groups, the site's or the caller's. */
function flagGroupEndpoints(base: string, access: "signedIn" | "workshopAdmin", whose: string) {
  return [
    {
      method: "GET" as const,
      path: base,
      summary: `Lists ${whose} feature flag groups a page at a time.`,
      access,
      token: true,
      query: listQuery(FLAG_GROUP_LIST.sorts, FLAG_GROUP_SEARCH),
      returns: `{ groups: ${FLAG_GROUP_ROW}[], ${PAGE_FIELDS} }`,
    },
    {
      method: "POST" as const,
      path: base,
      summary: `Adds one of ${whose} feature flag groups, for workshops to tick when they are booked.`,
      access,
      token: true,
      body: { kind: "json" as const, fields: FLAG_GROUP_BODY },
      returns: `201 { group: ${FLAG_GROUP_ROW} }`,
      errors: FLAG_GROUP_ERRORS,
    },
    {
      method: "PATCH" as const,
      path: `${base}/{id}`,
      summary: `Replaces one of ${whose} feature flag groups.`,
      access,
      token: true,
      notes: "A full replace: send the name, description and every flag again. Workshops already built keep the flags they turned on.",
      params: ID_PARAM("feature flag group"),
      body: { kind: "json" as const, fields: FLAG_GROUP_BODY },
      returns: `{ group: ${FLAG_GROUP_ROW} }`,
      errors: [...FLAG_GROUP_ERRORS, { status: 404, error: "not_found", when: "no such group" }],
    },
    {
      method: "DELETE" as const,
      path: `${base}/{id}`,
      summary: `Removes one of ${whose} feature flag groups.`,
      access,
      token: true,
      notes: "Flags it already turned on stay on in Harness. A booked workshop that named it builds without it.",
      params: ID_PARAM("feature flag group"),
      returns: '{ id, status: "removed" }',
      errors: [{ status: 404, error: "not_found", when: "no such group" }],
    },
  ];
}

const ID_PARAM = (what: string) => [{ name: "id", type: "string", required: true, note: `UUID of the ${what}` }];

const ORG_SECRET_FORM = [
  {
    name: "identifier",
    type: "string",
    required: true,
    note: "Harness identifier: a letter or _ first, then letters, digits, _ $ -; 128 characters at most; trimmed",
  },
  { name: "kind", type: '"text" | "file"', required: true },
  {
    name: "value",
    type: "string",
    note: "required when kind is text; 1 byte to 256 KiB",
  },
  {
    name: "file",
    type: "file",
    note: "required when kind is file; 1 byte to 256 KiB of UTF-8 text; its file name is kept (255 characters at most)",
  },
];

const ORG_SECRET_ERRORS = [
  { status: 400, error: "malformed", when: "the body is not form data, kind is not text or file, or the value or file is missing" },
  { status: 400, error: "invalid_identifier", when: "identifier does not match the Harness rules" },
  { status: 400, error: "empty", when: "the value or file is empty" },
  { status: 413, error: "too_large", when: "the value or file is over 256 KiB" },
  { status: 415, error: "binary", when: "the file is not valid UTF-8 text" },
  { status: 409, error: "duplicate", when: "another secret of the same owner already has that identifier" },
  { status: 503, error: "no_key", when: "secrets encryption isn't configured (no HARNESS_TOKEN_ENC_KEY or AUTH_SECRET)" },
];

const TEMPLATE_SOURCE_BODY = [
  { name: "token", type: "string", required: true, note: "a Harness pat. or sat. token that can read the organization" },
  { name: "org", type: "string", required: true, note: "the Harness organization identifier to read templates from" },
  { name: "project", type: "string", note: "a project identifier in that organization; omit to read at org level" },
];

const TEMPLATE_SOURCE_ERRORS = [
  { status: 400, error: "malformed", when: "token or org is missing, or the token is not shaped like a Harness token" },
  { status: 409, error: "duplicate", when: "the same token is already saved for that organization and project" },
  { status: 409, error: "too_many", when: "the owner already has 25 template sources" },
  { status: 409, error: "invalid_token", when: "Harness answered 401, or could not be reached" },
  { status: 409, error: "org_not_found", when: "org is blank, or the token cannot see that organization" },
  { status: 409, error: "project_not_found", when: "the token cannot see that project" },
  { status: 503, error: "no_key", when: "secrets encryption isn't configured" },
];

const LOOKUP_BODY = [
  { name: "token", type: "string", required: true, note: "a Harness pat. or sat. token; not stored" },
  {
    name: "org",
    type: "string",
    note: "an organization identifier; when given, lists its projects instead of the account's organizations",
  },
];

const LOOKUP_ERRORS = [
  { status: 400, error: "malformed", when: "token is missing or blank, or not shaped like a Harness token" },
  { status: 409, error: "invalid_token", when: "Harness answered 401 or 403" },
  { status: 502, error: "harness_error", when: "Harness answered with another error" },
  { status: 504, error: "unreachable", when: "Harness could not be reached" },
];

const REPO_BODY = [
  {
    name: "url",
    type: "string",
    required: true,
    note: "a github.com repository URL, owner/name only (no file, branch or PR links); 500 characters at most",
  },
  {
    name: "identifier",
    type: "string",
    note: "the Harness Code repository name; defaults to the GitHub name; a letter or digit first, then letters, digits, . _ -; 100 characters at most",
  },
  {
    name: "scope",
    type: '"org" | "project"',
    required: true,
    note: "import once into the workshop's organization, or into every attendee's project",
  },
];

const REPO_ERRORS = [
  { status: 400, error: "invalid_url", when: "the body is not JSON, or url is missing or not a GitHub owner/name URL" },
  { status: 400, error: "invalid_identifier", when: "the identifier breaks the naming rules" },
  { status: 400, error: "invalid_scope", when: "scope is not org or project" },
  { status: 409, error: "duplicate", when: "another repository already has that identifier in that scope" },
];

export const ACCOUNT_GROUPS: EndpointGroup[] = [
  {
    id: "account",
    title: "Your account",
    endpoints: [
      {
        method: "GET",
        path: "/api/me",
        summary: "Returns who you are, your roles, and your saved preferences.",
        access: "signedIn",
        token: true,
        returns:
          '{ id, email: string | null, access: { event, training: string | null, assessments: string | null, iris: string | null, platform: boolean, activeBootcampStaff: boolean, manager: boolean }, preferences: { themePreference: "light" | "dark" | "system", calendarScope: "own" | "all", favoriteTabs: { href: string, label: string }[], videoLanguage: "en" | "es", lightningBugMode: boolean }, preferredName: string | null, nameOnRecord: string | null }',
        notes:
          "preferredName is the first name you chose, null if none; nameOnRecord is the full name the app shows for you, null if you are not an employee.",
      },
      {
        method: "PATCH",
        path: "/api/me",
        summary: "Saves whichever preferences you send.",
        access: "signedIn",
        token: true,
        notes: "Every field is checked before anything is saved, so one bad field saves nothing. An empty object changes nothing.",
        body: {
          kind: "json",
          fields: [
            { name: "themePreference", type: '"light" | "dark" | "system"' },
            { name: "calendarScope", type: '"own" | "all"', note: "Workshop Manager or above only" },
            {
              name: "favoriteTabs",
              type: "{ href: string, label: string }[]",
              note: "replaces the whole list shown under Favorites in the sidebar; 25 at most; href is an in-app path, label 80 characters at most",
            },
            {
              name: "videoLanguage",
              type: '"en" | "es"',
              note: "the language Coach Canary videos play in; one not yet in it plays in English",
            },
            {
              name: "lightningBugMode",
              type: "boolean",
              note: "true shows drifting, glowing dots behind every page, lit for the light and dark themes; false (the default) shows none",
            },
            {
              name: "preferredName",
              type: "string",
              note: "the first name the app shows for you in place of the one HiBob has, as the Pre-Bootcamp form sets it; empty clears it; 100 characters at most",
            },
          ],
        },
        returns: "{ preferences: { themePreference, calendarScope, favoriteTabs, videoLanguage, lightningBugMode } }",
        errors: [
          { status: 400, error: "invalid_body", when: "the body is not a JSON object" },
          { status: 400, error: "invalid", when: "a value is not one of the allowed ones" },
          { status: 403, error: "forbidden", when: "calendarScope is sent by someone below Workshop Manager" },
          { status: 409, error: "not_an_employee", when: "preferredName is sent by an account with no employee record" },
        ],
      },
      {
        method: "GET",
        path: "/api/welcome/live-training",
        summary:
          "Returns what the Welcome page's Running a Live Training Session steps show: the active bootcamp, the current cohort, the active schedule, how far scoring has got, and which classes have been released.",
        access: "signedIn",
        token: true,
        notes:
          "training is null below Training Viewer, and assessments below Assessments Viewer. attendees counts everyone on the active bootcamp's Cohort tab. sessions and issues are null with no bootcamp active; a track the active bootcamp does not hold has null sessions, and issues counts what the schedule page's warning button lists. In assessments, total is one for each attendee on each active assessment that applies to them and scored those with a submission at the active bootcamp; btc and int are sales attendees, btc_se and int_se engineers. feedback is null with no bootcamp active; each of its released values is when that class's scores were released to managers on Reporting → Live Sessions, or null until then.",
        returns:
          '{ training: { active: { id, startDate: "YYYY-MM-DD", btcDays: number | null, intDays: number | null, btcStartDay: number, intStartDay: number } | null, attendees: { bootcamp: number, intermediate: number }, sessions: { btc, int, btc_se, int_se: number | null } | null, issues: number | null } | null, assessments: { btc, int, btc_se, int_se: { scored: number, total: number } } | null, feedback: { intermediate: boolean, released: { bootcamp: string | null, intermediate: string | null } } | null }',
      },
      {
        method: "GET",
        path: "/api/welcome/next-classes",
        summary:
          "Returns what the Welcome page's Next Classes cards show: for Bootcamp and for Intermediate, the Google Meetings picked for the people heading to it, and its next class.",
        access: "evalsReader",
        token: true,
        notes:
          "meetings are those picked on eVals Settings → Google Meetings for that stage, by name, at most 100. nextStartsAt is when the next occurrence starts, as of the last sync, or null with none to come; upcoming counts the occurrences still to start. invited and accepted count the cohort members holding, or having accepted, an invite to one of those; attended counts those Zoom saw join or an administrator marked attended. Test-group invites are left out. next is the active bootcamp's class of that stage if it holds one, else the soonest scheduled one not yet started, or null with neither; endDate is the class's last day and facility null before one is picked. attendees counts the current cohort in that stage on each track, and registered those of them who registered for it.",
        returns:
          '{ bootcamp: Class, intermediate: Class }, where Class is { meetings: { id, name, track: "sales" | "engineer" | "both", nextStartsAt: string | null, upcoming: number, invited: number, accepted: number, attended: number }[], next: { bootcampId, startDate: "YYYY-MM-DD", endDate: "YYYY-MM-DD", active: boolean, facility: string | null, attendees: { sales, engineer, other, undecided: number }, registered: number } | null }',
      },
      {
        method: "GET",
        path: "/api/welcome/upcoming-sessions",
        summary:
          "Returns what the Welcome page's Upcoming Sessions card shows: every bootcamp that is not complete and has not ended, soonest first.",
        access: "signedIn",
        token: true,
        notes:
          "At most 12. A bootcamp has ended once its last day is before today; its last day is where the later-ending of its classes ends. intDays is null for a bootcamp with no intermediate class.",
        returns: '{ sessions: { id, startDate: "YYYY-MM-DD", endDate: "YYYY-MM-DD", btcDays: number | null, intDays: number | null }[] }',
      },
      {
        method: "GET",
        path: "/api/welcome/upcoming-events",
        summary:
          "Returns what the Welcome page's Upcoming Events card shows: every active event and bootcamp that has not ended, soonest first, whatever your roles.",
        access: "signedIn",
        token: true,
        notes:
          "At most 100. An event's title is its name with its tracks in brackets; a bootcamp's says which classes it holds. invited is, for an event, whether you have a place on its roster that is not excluded and has not left; for a bootcamp, whether it is the next Bootcamp or Intermediate class for your stage in the current cohort. rsvpHref is your RSVP page while the event's RSVP is open. team, on an event, is Leader Choice where you are a leader on any of its tracks, else Team Details where you are invited and manage someone.",
        returns:
          '{ events: { kind: "event" | "bootcamp", id, title, startDate: "YYYY-MM-DD", endDate: "YYYY-MM-DD", invited: boolean, rsvpHref: string | null, team: { kind: "leader-choice" | "team-details", href } | null }[] }',
      },
      {
        method: "GET",
        path: "/api/me/impersonation",
        summary: "Returns whom you are viewing the app as, if anyone.",
        access: "signedIn",
        token: false,
        notes: "Session only: impersonation belongs to a browser session, which a token does not have.",
        returns:
          "{ impersonating: { id, email: string | null, name: string | null } | null, impersonator: { id, email: string | null, name: string | null } | null }",
      },
      {
        method: "POST",
        path: "/api/me/impersonation",
        summary: "Starts viewing the app as an employee, or as a test account.",
        access: "platform",
        token: false,
        notes:
          "Session only. From the next request this session is the employee's: every route answers with their roles and their data. It changes nothing: every other POST, PUT, PATCH and DELETE is refused with 403 `impersonating` until DELETE ends it. Anyone on the employee list may be chosen; someone who has never signed in is shown as a new account, with an id of the form `employee:{hibobId}`. Outside production a test account (GET /api/users/test-accounts) may be chosen too, and is the exception: changes made as it go through, save on session-only routes, which are still refused with `impersonating`. Sent while already viewing as someone, it switches to the new person. The audit trail records the administrator as the actor, with `impersonating` in the detail.",
        body: {
          kind: "json",
          fields: [{ name: "email", type: "string", required: true, note: "an employee's or a test account's email; case is ignored" }],
        },
        returns: "{ impersonating: { id, email, name: string | null }, impersonator: { id, email: string | null, name: string | null } }",
        errors: [
          { status: 400, error: "invalid_email", when: "email is missing or blank" },
          { status: 404, error: "not_found", when: "no employee has that email, nor, outside production, any test account" },
          { status: 409, error: "self", when: "the email is your own" },
          { status: 409, error: "platform_admin", when: "the employee is a platform administrator, who already sees everything" },
          { status: 409, error: "no_session", when: "the request carries no session cookie of yours to set it on" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/me/impersonation",
        summary: "Stops viewing the app as someone else.",
        access: "signedIn",
        token: false,
        notes: "Session only. The one change allowed while impersonating. Not impersonating, it changes nothing and answers the same.",
        returns: "{ impersonating: null, impersonator: null }",
      },
      {
        method: "POST",
        path: "/api/frame-session/ticket",
        summary: "Issues a one-minute ticket that signs in a page framed by another site, such as a Mindtickle course.",
        access: "signedIn",
        token: false,
        notes:
          "Session only: the sign-in popup at /frame-signin asks for it and posts it to the framed page that opened it. The ticket works once, within 60 seconds, and stands for you to POST /api/frame-session/claim. Refused with 403 `impersonating` while viewing the app as someone else.",
        returns: "{ token: string, expiresIn: 60 }",
      },
      {
        method: "POST",
        path: "/api/frame-session/claim",
        summary: "Trades a frame sign-in ticket for a session of the framed page's own.",
        access: "public",
        token: true,
        notes:
          "Starts a new 30-day session for the ticket's user and sets it in a `__Host-frame-session` cookie that is `SameSite=None; Partitioned`, so the browser sends it only to this app framed under the same site. The app reads that cookie as the session on GET and HEAD, and on other methods only when they come from its own pages. The ticket is used up even if the response is lost.",
        body: {
          kind: "json",
          fields: [{ name: "token", type: "string", required: true, note: "the ticket from POST /api/frame-session/ticket" }],
        },
        returns: "{ email: string | null, name: string | null }",
        errors: [
          { status: 400, error: "invalid_body", when: "token is missing or longer than 200 characters" },
          { status: 403, error: "cross_site", when: "a browser sent it from another site's page" },
          { status: 410, error: "expired", when: "the ticket is unknown, already used, or past its 60 seconds" },
        ],
      },
      {
        method: "GET",
        path: "/api/tokens",
        summary: "Lists your personal access tokens, including expired and revoked ones.",
        access: "signedIn",
        token: false,
        notes: "Session only: a personal access token gets 401. The token values are never returned.",
        returns:
          '{ tokens: { id, name, source: "manual" | "bundle", prefix, status: "active" | "expired" | "revoked", createdAt, expiresAt: string | null, lastUsedAt: string | null }[] }',
      },
      {
        method: "POST",
        path: "/api/tokens",
        summary: "Creates a personal access token.",
        access: "signedIn",
        token: false,
        notes:
          "Session only, so a token cannot mint its own replacement. The token never expires (expiresAt is null); it lasts until revoked or its owner is deleted. Its value is in this response only; just its SHA-256 is stored. You can hold 5 active tokens; old bundle tokens do not count.",
        body: {
          kind: "json",
          fields: [{ name: "name", type: "string", required: true, note: "trimmed; cut to 80 characters" }],
        },
        returns: "201 { token: { id, name, prefix, expiresAt: null, token } }",
        errors: [
          { status: 400, error: "invalid_name", when: "name is missing or blank (with a message)" },
          { status: 409, error: "too_many", when: "you already have 5 active tokens (with a message)" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/tokens/{id}",
        summary: "Revokes one of your personal access tokens.",
        access: "signedIn",
        token: false,
        notes: "Session only. Takes effect on the next request made with that token.",
        params: ID_PARAM("token"),
        returns: '{ id, status: "revoked" }',
        errors: [{ status: 404, error: "not_found", when: "no such token of yours, or it is already revoked" }],
      },
    ],
  },
  {
    id: "transcription",
    title: "Transcription",
    intro:
      "Speech-to-text through Deepgram, as Check PC's test recording uses it. Every request to Deepgram sends mip_opt_out=true, so Deepgram keeps neither the audio nor the transcript. Nothing is stored here either; the audit row records only the size of what was sent.",
    endpoints: [
      {
        method: "POST",
        path: "/api/transcription/token",
        summary: "Mints a short-lived Deepgram token for one live-transcription socket.",
        access: "signedIn",
        token: true,
        notes:
          'Open wss://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&interim_results=true&mip_opt_out=true with the WebSocket subprotocols ["bearer", token]. The token need only be valid while the socket opens; an open socket outlives it. No body.',
        returns: "{ token, expiresIn: number }",
        errors: [
          { status: 502, error: "upstream", when: "Deepgram refused the key or could not be reached" },
          { status: 503, error: "unconfigured", when: "no DEEPGRAM_API_KEY is set on this deployment" },
        ],
      },
      {
        method: "POST",
        path: "/api/transcription/transcribe",
        summary: "Returns the transcript of a whole recording.",
        access: "signedIn",
        token: true,
        notes:
          'Deepgram\'s nova-3 model, with punctuation, number formatting and a blank line between paragraphs; when more than one voice is heard, each change of speaker starts a paragraph with "Speaker 1:", "Speaker 2:" and so on. The audio is passed through and not kept.',
        body: {
          kind: "multipart",
          fields: [
            {
              name: "audio",
              type: "file",
              required: true,
              note: "a recording in any container Deepgram reads (webm, ogg, mp4, wav, mp3…); 25 MiB at most",
            },
          ],
        },
        returns: "{ transcript: string } — empty when nothing was heard",
        errors: [
          { status: 400, error: "malformed", when: "the body is not form data, or has no audio file" },
          { status: 400, error: "empty", when: "the audio file is empty" },
          { status: 413, error: "too_large", when: "the audio file is over 25 MiB" },
          { status: 502, error: "upstream", when: "Deepgram refused the request or could not be reached" },
          { status: 503, error: "unconfigured", when: "no DEEPGRAM_API_KEY is set on this deployment" },
        ],
      },
    ],
  },
  {
    id: "inbox",
    title: "Your inbox",
    intro:
      "What has been put on you: what you still have to do (RSVPs, Leader Choice, forms, surveys, the Diagnostic), the checklist items you own, and everywhere you are tagged with \"@\" — a session comment, a checklist item, or the comment on one criterion of an eVals score. Both match your account's email, so a guest judge sees theirs whatever role they hold. A token's own account's email is the one matched.",
    endpoints: [
      {
        method: "GET",
        path: "/api/me/todos",
        summary: "Lists what you still have to answer or finish outside a checklist, the dated ones first.",
        access: "signedIn",
        token: true,
        notes:
          "The same conditions the Slack reminders act on, read for you: an event RSVP you are on the roster of and have not answered (until the event ends); a Leader Choice page with people in your org still to decide (until the event starts); your registration form, daily surveys and superlatives not yet answered; and Diagnostic tests not yet finished. due is the event's start day, null for the rest. Each source lists at most 100.",
        returns:
          '{ todos: { kind: "rsvp" | "leader-choice" | "registration" | "survey" | "superlatives" | "diagnostic", id, title, detail, href, due: string | null }[] }',
      },
      {
        method: "GET",
        path: "/api/me/checklist",
        summary: "Lists the checklist items you own, across every bootcamp, a page at a time.",
        access: "signedIn",
        token: true,
        notes:
          "date is the day the item is for; for Prep Day (btc, day 0), the day before the bootcamp starts. open counts every item of yours still to do, whatever the search or status. Tick one with PATCH /api/scheduler/bootcamps/{id}/checklist/items/{itemId}.",
        query: [
          { name: "status", type: '"open" | "done" | "all"', note: "default open" },
          ...listQuery(MY_CHECKLIST_LIST.sorts, "the name or who wrote it"),
        ],
        returns: `{ items: (${CHECKLIST_ITEM_ROW} & { bootcampId: string | null, bootcampStartDate: string | null, eventId: string | null, eventName: string | null, trackName: string | null, date })[], ${PAGE_FIELDS}, open: number }`,
      },
      {
        method: "GET",
        path: "/api/me/mentions",
        summary: "Lists everywhere you are tagged, across every bootcamp, a page at a time.",
        access: "signedIn",
        token: true,
        notes:
          "One row per tag. text is the comment, or the checklist item's name; mentions is everyone it tags. kind says which: a comment and a checklist item carry track and day, a comment also its session, and a score its assessment, criterion and attendee, with employeeId null if the attendee has left the employee list. A score's tag is listed only while you can use eVals or judge that bootcamp. total counts every tag listed for you, whatever the search.",
        query: listQuery(MY_MENTION_LIST.sorts, "the text, who tagged you, the session's or assessment's name, or the attendee"),
        returns: `{ mentions: { mentionId, kind: "comment" | "checklist" | "score", text, mentions: { email, fullName }[], taggedByName, taggedByEmail, createdAt, bootcampId, bootcampStartDate, track: "btc" | "int" | "btc_se" | "int_se" | null, day: number | null, sessionId: string | null, sessionName: string | null, assessmentId: string | null, assessmentName: string | null, stage: string | null, criterionName: string | null, attendeeEmail: string | null, attendeeName: string | null, employeeId: string | null }[], ${PAGE_FIELDS}, total: number }`,
      },
    ],
  },
  {
    id: "harness-tokens",
    title: "Your Harness tokens",
    intro:
      "Harness platform tokens you save so content can be deployed into that Harness account. The token value is write-only: responses show only its last four characters (tail).",
    endpoints: [
      {
        method: "GET",
        path: "/api/me/harness-tokens",
        summary: "Lists your saved Harness tokens and what a deploy could put in.",
        access: "signedIn",
        token: true,
        notes:
          "configured is false when secrets encryption isn't set up. scrubDays is how long a deployed secret keeps its real value (default 7).",
        returns: `{ tokens: ${HARNESS_TOKEN_SUMMARY}[], choices: { official: { secrets: number, sources: number }, mySecrets: number, myTemplates: ${TEMPLATE_SOURCE_ROW}[] }, configured: boolean, scrubDays: number }`,
      },
      {
        method: "POST",
        path: "/api/me/harness-tokens",
        summary: "Checks a Harness token with Harness and saves it, encrypted.",
        access: "signedIn",
        token: true,
        notes:
          "Calls the Harness account the token belongs to (ACL check, account name, current user) to record its permissions. You can save 10 tokens. Error bodies carry Harness's message in detail when it gave one.",
        body: {
          kind: "json",
          fields: [{ name: "token", type: "string", required: true, note: "pat.<account>.<id>.<secret> or sat.…" }],
        },
        returns: `201 { token: ${HARNESS_TOKEN_SUMMARY} }`,
        errors: [
          { status: 400, error: "malformed", when: "token is missing, blank or not shaped like a Harness token" },
          { status: 409, error: "duplicate", when: "you already saved this token" },
          { status: 409, error: "too_many", when: "you already have 10 saved tokens" },
          { status: 409, error: "invalid_token", when: "Harness answered 401 or 403" },
          { status: 502, error: "harness_error", when: "Harness answered with another error" },
          { status: 504, error: "unreachable", when: "Harness could not be reached" },
          { status: 503, error: "no_key", when: "secrets encryption isn't configured" },
        ],
      },
      {
        method: "POST",
        path: "/api/me/harness-tokens/{id}",
        summary: "Re-checks a saved token with Harness and refreshes its permissions.",
        access: "signedIn",
        token: true,
        notes: "Calls the token's Harness account. If Harness rejects it, the token is marked unverified (verifiedAt becomes null).",
        params: ID_PARAM("saved Harness token"),
        returns: `{ token: ${HARNESS_TOKEN_SUMMARY} }`,
        errors: [
          { status: 404, error: "not_found", when: "no such token of yours" },
          { status: 409, error: "unreadable", when: "the stored token can no longer be decrypted" },
          { status: 409, error: "invalid_token", when: "Harness answered 401 or 403" },
          { status: 502, error: "harness_error", when: "Harness answered with another error" },
          { status: 504, error: "unreachable", when: "Harness could not be reached" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/me/harness-tokens/{id}",
        summary: "Scrubs what the token deployed, then forgets the token.",
        access: "signedIn",
        token: true,
        notes:
          "Before deleting, it runs the same scrub as POST …/scrub against the real Harness account, if the token can still be decrypted. A failed scrub does not stop the delete (scrub is then null). Any secret it could not scrub keeps its real value in Harness; remove it by hand.",
        params: ID_PARAM("saved Harness token"),
        returns: `{ id, status: "removed", scrub: ${SCRUB_RUN} | null }`,
        errors: [
          { status: 404, error: "not_found", when: "no such token of yours" },
          {
            status: 409,
            error: "in_use",
            when: "a workshop booked with the token has not been torn down yet; `detail` is its name, quoted",
          },
        ],
      },
      {
        method: "POST",
        path: "/api/me/harness-tokens/{id}/deploy",
        summary: "Creates a Harness organization with the token and fills it with the content you pick.",
        access: "workshopAdmin",
        token: true,
        notes:
          "Writes to the real Harness account the token belongs to, and the token needs core_account_edit there. It creates the organization, then writes org secrets with their real values (your own win over the site's when identifiers match), then copies connectors, variables, templates, environments and infrastructure, services, policies, policy sets and filters from each template source, creating projects for project-level sources. Each deployed secret is overwritten with a placeholder after the scrub window. Sending the same org name as this token's last deploy re-runs into that organization and leaves what is already there alone. Problems with single items are reported in steps, not as HTTP errors. Can take up to 300 seconds.",
        params: ID_PARAM("saved Harness token"),
        body: {
          kind: "json",
          fields: [
            { name: "org", type: "string", required: true, note: "the organization's name; its identifier is derived from it" },
            { name: "official", type: "boolean", note: "the site's org secrets and template sources; default false" },
            { name: "mySecrets", type: "boolean", note: "your own org secrets; default false" },
            { name: "myTemplates", type: "string[]", note: "ids of your own template sources to copy from; default []" },
          ],
        },
        returns:
          '{ report: { orgIdentifier, orgName, orgUrl, steps: { scope, kind, identifier, outcome: "created" | "existed" | "failed" | "skipped", detail?: string }[], counts: { created, existed, failed, skipped }, sources: number } }',
        errors: [
          { status: 400, error: "invalid_name", when: "org is missing, or has no letter, digit or underscore in it" },
          { status: 400, error: "nothing_selected", when: "official, mySecrets and myTemplates are all off or empty" },
          { status: 404, error: "not_found", when: "no such token of yours" },
          { status: 409, error: "unreadable", when: "the stored token can no longer be decrypted" },
          { status: 409, error: "invalid_token", when: "Harness rejected the token, or it is not shaped like one" },
          { status: 403, error: "not_permitted", when: "the token no longer has core_account_edit on the account" },
          { status: 409, error: "org_exists", when: "an organization with that identifier already exists and this is not a re-run" },
          { status: 502, error: "org_failed", when: "Harness would not create the organization; nothing else was deployed" },
          { status: 502, error: "harness_error", when: "the permission check got another error from Harness" },
          { status: 504, error: "unreachable", when: "Harness could not be reached" },
        ],
      },
      {
        method: "POST",
        path: "/api/me/harness-tokens/{id}/scrub",
        summary: "Overwrites the secret values this token deployed, now rather than when the window ends.",
        access: "workshopAdmin",
        token: true,
        notes:
          "Writes to the real Harness account the token belongs to. Nothing is deleted: each deployed secret not yet scrubbed or skipped gets its value replaced with the placeholder 123 and a placeholder tag. A secret someone changed in Harness since the deploy is skipped and left alone; one already gone counts as scrubbed. The organization and copied content stay. Can take up to 120 seconds.",
        params: ID_PARAM("saved Harness token"),
        returns: `{ run: ${SCRUB_RUN} }`,
        errors: [
          { status: 404, error: "not_found", when: "no such token of yours" },
          { status: 409, error: "unreadable", when: "the stored token can no longer be decrypted" },
        ],
      },
    ],
  },
  {
    id: "my-org-secrets-templates",
    title: "Your org secrets, templates and feature flags",
    intro:
      "Your own content for deploys made with your Harness tokens, and the feature flag groups you can tick on a workshop you book. Secret values and template-source tokens are write-only: no endpoint returns them.",
    endpoints: [
      ...flagGroupEndpoints("/api/me/flag-groups", "signedIn", "your own"),
      {
        method: "GET",
        path: "/api/me/org-secrets",
        summary: "Lists your own org secrets a page at a time, without their values.",
        access: "signedIn",
        token: true,
        notes: "configured is false when secrets encryption isn't set up. usable is false when a value can no longer be decrypted.",
        query: listQuery(ORG_SECRET_LIST.sorts, ORG_SECRET_SEARCH),
        returns: `{ secrets: ${ORG_SECRET_ROW}[], ${PAGE_FIELDS}, configured: boolean }`,
      },
      {
        method: "POST",
        path: "/api/me/org-secrets",
        summary: "Adds one of your own org secrets, encrypted.",
        access: "signedIn",
        token: true,
        notes:
          "Write-only: the value is never returned. A deploy that ticks mySecrets writes it, and it wins over a site secret with the same identifier.",
        body: { kind: "multipart", fields: ORG_SECRET_FORM },
        returns: `201 { secret: ${ORG_SECRET_ROW} }`,
        errors: ORG_SECRET_ERRORS,
      },
      {
        method: "PATCH",
        path: "/api/me/org-secrets/{id}",
        summary: "Replaces one of your own org secrets.",
        access: "signedIn",
        token: true,
        notes: "A full replace: send the identifier, kind and value or file again. Write-only, like POST.",
        params: ID_PARAM("org secret"),
        body: { kind: "multipart", fields: ORG_SECRET_FORM },
        returns: `{ secret: ${ORG_SECRET_ROW} }`,
        errors: [...ORG_SECRET_ERRORS, { status: 404, error: "not_found", when: "no such secret of yours" }],
      },
      {
        method: "DELETE",
        path: "/api/me/org-secrets/{id}",
        summary: "Removes one of your own org secrets.",
        access: "signedIn",
        token: true,
        notes: "Copies already deployed into Harness are not touched.",
        params: ID_PARAM("org secret"),
        returns: '{ id, status: "removed" }',
        errors: [{ status: 404, error: "not_found", when: "no such secret of yours" }],
      },
      {
        method: "GET",
        path: "/api/me/templates",
        summary: "Lists your own template sources.",
        access: "signedIn",
        token: true,
        notes: "With ?status=1 it checks each source live with Harness, which is slow. The stored tokens are never returned.",
        query: [{ name: "status", type: '"1"', note: "add a live check of each source" }],
        returns: `{ sources: ${TEMPLATE_SOURCE_ROW}[], status?: Record<id, ${SOURCE_STATUS}>, configured: boolean }`,
      },
      {
        method: "POST",
        path: "/api/me/templates",
        summary: "Checks a Harness token can see an organization or project, and saves it as one of your template sources.",
        access: "signedIn",
        token: true,
        notes:
          "Calls Harness with the token. The token is stored encrypted and is write-only. You can save 25 sources. Error bodies carry Harness's message in detail when it gave one.",
        body: { kind: "json", fields: TEMPLATE_SOURCE_BODY },
        returns: `201 { source: ${TEMPLATE_SOURCE_ROW} }`,
        errors: TEMPLATE_SOURCE_ERRORS,
      },
      {
        method: "DELETE",
        path: "/api/me/templates/{id}",
        summary: "Forgets one of your own template sources.",
        access: "signedIn",
        token: true,
        notes: "Only the saved token goes; nothing changes in Harness.",
        params: ID_PARAM("template source"),
        returns: '{ id, status: "removed" }',
        errors: [{ status: 404, error: "not_found", when: "no such source of yours" }],
      },
      {
        method: "POST",
        path: "/api/me/templates/lookup",
        summary: "Lists the organizations a Harness token can see, or one organization's projects.",
        access: "signedIn",
        token: true,
        changesNothing: true,
        notes: "Calls Harness with the token you send and stores nothing.",
        body: { kind: "json", fields: LOOKUP_BODY },
        returns: "{ scopes: { identifier, name }[] }  (sorted by name)",
        errors: LOOKUP_ERRORS,
      },
    ],
  },
  {
    id: "workshop-settings",
    title: "Orchestrator settings",
    intro:
      "The site's own org secrets, template sources and repositories, which every workshop and every deploy with official ticked uses, and the feature flag groups anyone booking a workshop can tick.",
    endpoints: [
      ...flagGroupEndpoints("/api/workshop-settings/flag-groups", "workshopAdmin", "the site's"),
      {
        method: "GET",
        path: "/api/workshop-settings/org-secrets",
        summary: "Lists the site's org secrets a page at a time, without their values.",
        access: "workshopAdmin",
        token: true,
        notes: "configured is false when secrets encryption isn't set up. usable is false when a value can no longer be decrypted.",
        query: listQuery(ORG_SECRET_LIST.sorts, ORG_SECRET_SEARCH),
        returns: `{ secrets: ${ORG_SECRET_ROW}[], ${PAGE_FIELDS}, configured: boolean }`,
      },
      {
        method: "POST",
        path: "/api/workshop-settings/org-secrets",
        summary: "Adds an org secret every workshop's Harness organization gets.",
        access: "workshopAdmin",
        token: true,
        notes: "Write-only: the value is stored encrypted and never returned.",
        body: { kind: "multipart", fields: ORG_SECRET_FORM },
        returns: `201 { secret: ${ORG_SECRET_ROW} }`,
        errors: ORG_SECRET_ERRORS,
      },
      {
        method: "PATCH",
        path: "/api/workshop-settings/org-secrets/{id}",
        summary: "Replaces one of the site's org secrets.",
        access: "workshopAdmin",
        token: true,
        notes: "A full replace: send the identifier, kind and value or file again. Write-only, like POST.",
        params: ID_PARAM("org secret"),
        body: { kind: "multipart", fields: ORG_SECRET_FORM },
        returns: `{ secret: ${ORG_SECRET_ROW} }`,
        errors: [...ORG_SECRET_ERRORS, { status: 404, error: "not_found", when: "no such site secret" }],
      },
      {
        method: "DELETE",
        path: "/api/workshop-settings/org-secrets/{id}",
        summary: "Removes one of the site's org secrets.",
        access: "workshopAdmin",
        token: true,
        params: ID_PARAM("org secret"),
        returns: '{ id, status: "removed" }',
        errors: [{ status: 404, error: "not_found", when: "no such site secret" }],
      },
      {
        method: "GET",
        path: "/api/workshop-settings/templates",
        summary: "Lists the site's template sources.",
        access: "workshopAdmin",
        token: true,
        notes: "With ?status=1 it checks each source live with Harness, which is slow. The stored tokens are never returned.",
        query: [{ name: "status", type: '"1"', note: "add a live check of each source" }],
        returns: `{ sources: ${TEMPLATE_SOURCE_ROW}[], status?: Record<id, ${SOURCE_STATUS}>, configured: boolean }`,
      },
      {
        method: "POST",
        path: "/api/workshop-settings/templates",
        summary: "Checks a Harness token can see an organization or project, and saves it as a site template source.",
        access: "workshopAdmin",
        token: true,
        notes:
          "Calls Harness with the token. The token is stored encrypted and is write-only. The site can hold 25 sources. Error bodies carry Harness's message in detail when it gave one.",
        body: { kind: "json", fields: TEMPLATE_SOURCE_BODY },
        returns: `201 { source: ${TEMPLATE_SOURCE_ROW} }`,
        errors: TEMPLATE_SOURCE_ERRORS,
      },
      {
        method: "DELETE",
        path: "/api/workshop-settings/templates/{id}",
        summary: "Forgets a site template source.",
        access: "workshopAdmin",
        token: true,
        notes: "Only the saved token goes; nothing changes in Harness.",
        params: ID_PARAM("template source"),
        returns: '{ id, status: "removed" }',
        errors: [{ status: 404, error: "not_found", when: "no such site source" }],
      },
      {
        method: "POST",
        path: "/api/workshop-settings/templates/lookup",
        summary: "Lists the organizations a Harness token can see, or one organization's projects.",
        access: "workshopAdmin",
        token: true,
        changesNothing: true,
        notes: "Calls Harness with the token you send and stores nothing.",
        body: { kind: "json", fields: LOOKUP_BODY },
        returns: "{ scopes: { identifier, name }[] }  (sorted by name)",
        errors: LOOKUP_ERRORS,
      },
      {
        method: "GET",
        path: "/api/workshop-settings/repos",
        summary: "Lists the GitHub repositories every workshop imports into Harness, a page at a time.",
        access: "workshopAdmin",
        token: true,
        query: listQuery(REPO_LIST.sorts, "the address, the GitHub or Harness name, the level or who added it"),
        returns: `{ repos: { id, url, providerRepo, identifier, scope: "org" | "project", createdAt, addedBy: string | null }[], ${PAGE_FIELDS} }`,
      },
      {
        method: "POST",
        path: "/api/workshop-settings/repos",
        summary: "Adds a GitHub repository for workshops to import.",
        access: "workshopAdmin",
        token: true,
        body: { kind: "json", fields: REPO_BODY },
        returns: "201 { ok: true }",
        errors: REPO_ERRORS,
      },
      {
        method: "PATCH",
        path: "/api/workshop-settings/repos/{id}",
        summary: "Edits one of the repositories workshops import.",
        access: "workshopAdmin",
        token: true,
        notes: "A full replace: url and scope are required again, and a blank identifier resets it to the GitHub name.",
        params: ID_PARAM("repository"),
        body: { kind: "json", fields: REPO_BODY },
        returns: "{ ok: true }",
        errors: [...REPO_ERRORS, { status: 404, error: "not_found", when: "no such repository" }],
      },
      {
        method: "DELETE",
        path: "/api/workshop-settings/repos/{id}",
        summary: "Forgets one of the repositories workshops import.",
        access: "workshopAdmin",
        token: true,
        notes: "Repositories already imported into Harness are not touched.",
        params: ID_PARAM("repository"),
        returns: "{ ok: true }",
        errors: [{ status: 404, error: "not_found", when: "no such repository" }],
      },
      {
        method: "GET",
        path: "/api/settings/timed-jobs",
        summary: "Lists the timed jobs, with their schedules, switches and last runs, and what the routine checks last found.",
        access: "platform",
        token: true,
        notes:
          'A fixed handful of jobs, all in one response. via "dispatcher" is one of the app\'s own jobs, started by POST /api/settings/timed-jobs/tick on the schedule PATCH sets; via "cloud-scheduler" is the reaper or the scheduler, whose schedule is set in Terraform; via "runner-tick" is the routine checks, which the runner runs on the scheduler\'s tick about once an hour. cron, timeZone and schedule are what the job runs on; defaultCron and defaultTimeZone what it runs on unless changed, and custom whether it has been. nextRunAt is null when it does not fall due in the coming year. A job that has never run has null last-run fields. checks is the last result of each routine check, one per credential, quota or leftover a workshop build depends on, ordered failing first; empty until the routine checks have run once. changedAt is when its status last changed.',
        returns:
          '{ jobs: { key, name, summary, via: "dispatcher" | "cloud-scheduler" | "runner-tick", cron, timeZone, schedule, defaultCron, defaultTimeZone, custom: boolean, nextRunAt: string | null, resource, offWarning?: string, enabled: boolean, lastStartedAt: string | null, lastFinishedAt: string | null, lastStatus: "running" | "succeeded" | "failed" | "skipped" | null, lastDetail: string | null }[], checks: { key: string, label: string, status: "ok" | "warn" | "fail" | "skipped", detail: string, checkedAt: string, changedAt: string }[] }',
      },
      {
        method: "PATCH",
        path: "/api/settings/timed-jobs/{key}",
        summary: "Switches one timed job on or off, sets when it runs, or both.",
        access: "platform",
        token: true,
        notes:
          'A job that is off still falls due and answers { skipped: "off" }; it does nothing and shows as Skipped. schedule is a five-field cron, numbers only, read in an IANA time zone; every minute it names must be a multiple of 5, since jobs are started every five minutes, and it must fall due within the coming year. null, or the job\'s default, puts it back on the default. A new schedule counts from now: a time already past is not caught up on. Only a job with via "dispatcher" takes one. Intake form reminders follow the HiBob sync\'s cohort Slack sync, so they keep its schedule.',
        params: [{ name: "key", type: "string", required: true, note: "the job's key, as GET /api/settings/timed-jobs lists it" }],
        body: {
          kind: "json",
          fields: [
            { name: "enabled", type: "boolean", required: false, note: "at least one of enabled and schedule" },
            { name: "schedule", type: "{ cron: string, timeZone: string } | null", required: false },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid_enabled", when: "neither field is given, or enabled is not true or false" },
          { status: 400, error: "invalid_schedule", when: "schedule cannot be run; detail says why" },
          { status: 404, error: "not_found", when: "no such job" },
          { status: 409, error: "fixed_schedule", when: "the job's schedule is set in Terraform" },
        ],
      },
      {
        method: "GET",
        path: "/api/settings/enabled-pages",
        summary: "Lists the sidebar pages that can be hidden, and whether each is shown.",
        access: "platform",
        token: true,
        notes:
          "In sidebar order, one entry per page. Welcome, My inbox, My settings and Admin Settings are never listed: they cannot be hidden. A page's settings page is hidden with it and has no entry of its own. enabled is false for a page hidden from everyone's menus; its address still opens.",
        returns: "{ pages: { href: string, label: string, section: string, enabled: boolean }[] }",
      },
      {
        method: "PATCH",
        path: "/api/settings/enabled-pages",
        summary: "Hides a sidebar page for everyone, or shows it again.",
        access: "platform",
        token: true,
        notes:
          "Takes the page out of the sidebar and the account menu on the next page load. It does not block the page: anyone with its address can still open it.",
        body: {
          kind: "json",
          fields: [
            { name: "href", type: "string", required: true, note: "a page's href, as GET /api/settings/enabled-pages lists it" },
            { name: "enabled", type: "boolean", required: true, note: "false hides it, true shows it" },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid_body", when: "href is not a string, or enabled is not true or false" },
          { status: 404, error: "not_found", when: "no such page, or one that cannot be hidden" },
        ],
      },
    ],
  },
];
