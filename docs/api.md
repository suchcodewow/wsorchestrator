# The API

Everything the site does goes through `/api/*` route handlers, and almost all of
them take a personal access token in place of a browser session. A script can
read what a page shows and make the changes a page makes, as you and with your
roles.

The reference for every endpoint is published on the site itself at
[`/api`](https://harnessevents.io/api). It covers each endpoint's role, body,
response and errors. It is built from
[`frontend/src/lib/api-reference/`](../frontend/src/lib/api-reference/), and
`test/unit/api-reference.test.ts` fails when a route handler is missing from
that catalog, or when an entry describes a handler that no longer exists or
gets session-only wrong. A new route therefore needs a catalog entry before
the unit suite passes. This file covers the parts that sit behind the
reference.

## Getting a token

**My settings → My API tokens** (`/me/api-tokens`).

- A token looks like `wo_<16 hex>_<secret>`. Only its SHA-256 is stored, so it
  is shown once, when it is created.
- It never expires. It stops working when it is revoked or when its owner's
  account is deleted (the delete removes every token the account held). Either
  takes effect on the next request.
- Each account can have 5 active tokens (`MAX_TOKENS_PER_USER`). Tokens marked
  "in a download" came with the contributor bundle, which has been removed. They
  still work until they expire and do not count toward the limit.
- A token has no scopes. It carries its owner's roles, which are read from
  `users` on every request. Changing someone's roles therefore changes what
  their tokens can do straight away.

## Using it

```bash
export TOKEN="wo_..."
curl -H "Authorization: Bearer $TOKEN" https://harnessevents.io/api/me
curl -H "Authorization: Bearer $TOKEN" "https://harnessevents.io/api/runs/calendar?scope=all"
curl -X PATCH -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"themePreference":"dark"}' https://harnessevents.io/api/me
```

If a request carries both a session cookie and a token, the session wins.
Responses are JSON:

- `401 {"error":"unauthorized"}`: no session, or the token is missing, revoked,
  expired or malformed.
- `403 {"error":"forbidden"}`: the owner's roles do not allow the request.
- `403 {"error":"impersonating"}`: a change asked of a browser session that
  a platform administrator is using to view the app as an employee. Only
  `DELETE /api/me/impersonation`, which ends it, gets through. A token is
  never impersonating.

The gate is `requireCaller` in
[`frontend/src/lib/api-auth.ts`](../frontend/src/lib/api-auth.ts).

Every request that changes something is written to the audit trail under the
token's owner, marked as made with a token. This covers requests that are
refused with 403 or that fail. Administrators can read the trail on the Audit
Trail page or through `GET /api/audit`.

### Lists come 100 rows at a time

A `GET` that returns a table's rows takes the same parameters as the page's
URL, and returns at most 100 rows:

| Parameter | Meaning |
| --- | --- |
| `q` | Search text, matched case-insensitively against the columns the entry at `/api` lists |
| `sort` | A column name from that entry. Anything else falls back to the default |
| `dir` | `asc` or `desc` |
| `page` | 1-based |

The response has `page` and `hasMore`. Keep incrementing `page` until
`hasMore` is false:

```bash
curl -H "Authorization: Bearer $TOKEN" "https://harnessevents.io/api/audit?q=lab-guides&sort=at&dir=desc&page=2"
```

`GET /api/evals/titles` returns all three title lists together. Pass
`list=sales|engineer|ignored` to get only one of them, as each table on the page
does.

## Session-only routes

These refuse a token with 401, even when it belongs to someone who could do the
same thing in a browser. Each one either touches every account at once or can
escalate itself:

| Route | Why |
| --- | --- |
| `/api/backups/**` | Taking, restoring and importing backups |
| `POST /api/users`, `PATCH`/`DELETE /api/users/[id]`, `POST /api/users/invites`, `POST /api/invites/accept`, `POST /api/users/test-accounts`, `POST /api/users/test-accounts/[id]/reset` | Granting roles and creating accounts |
| `POST /api/settings/domains`, `PATCH`/`DELETE /api/settings/domains/[id]` | Who can sign in at all |
| `POST /api/settings/frame-domains`, `PATCH`/`DELETE /api/settings/frame-domains/[id]` | Which sites can put the app, signed in, inside their own page |
| `GET /api/cohorts/slack/install`, `GET /api/evals/google-meetings/connect`, `GET /api/evals/google-meetings/zoom/connect` | Admin Settings → External Connectors: each hands the app a standing token for an outside account and ends in a browser; platform administrators only |
| `/api/tokens/**` | Minting tokens (a token must not be able to mint its own replacement) |
| `POST /api/frame-session/ticket` | Signing in a page framed by another site: the ticket stands for the session that asked for it |
| `/api/me/impersonation` | Viewing the app as an employee, which changes what a browser session is; a token has no session to change |
| `GET /api/evals/google-meetings/connect` | Connecting the Google account that adds the cohort to the Revenue Enablement calendar's meetings: a browser sign-in, and a standing token for the app |
| `GET /api/evals/google-meetings/zoom/connect` | Connecting the Zoom user whose meetings' attendance the sync reads: a browser sign-in, and a standing token for the app |
| `GET /api/auth/callback/google` with a `wo.` state | The one OAuth callback the connections above return to, shared with Auth.js's sign-in (see `frontend/src/lib/oauth-callback.ts`) |

You can still *read* users (`GET /api/users`), sign-in domains
(`GET /api/settings/domains`) and frame domains
(`GET /api/settings/frame-domains`) with a token.

Val's answers in Slack read these same GET routes as the person asking, so a
token-taking GET is one Val can read for them; a session-only one is not. See
[val-assistant.md](val-assistant.md).

To make a new route session-only, call `auth()` directly instead of going
through `requireCaller`. Then mark it `sessionOnly: true` in the e2e matrix
(`frontend/test/e2e/roles.test.ts`), give its catalog entry `token: false`, and
add it to the table above.

## What a page shows, and where to read it

| Page | Endpoint |
| --- | --- |
| Workshops | `GET /api/runs`, `GET /api/runs/calendar?scope=own\|all` |
| A workshop | `GET /api/runs/[id]` |
| Stranded workshops | `GET /api/runs/stranded` |
| (no page) Components and contributed sets | `GET /api/components`, `GET /api/component-sets`, `GET /api/component-sets/[id]` |
| Cloud status | `GET /api/cloud-status` |
| Orchestrator Settings → org secrets / templates / repos / flags | `GET /api/workshop-settings/org-secrets`, `GET /api/workshop-settings/templates[?status=1]`, `GET /api/workshop-settings/repos`, `GET /api/workshop-settings/flag-groups` |
| My Harness tokens | `GET /api/me/harness-tokens` |
| My org secrets / templates / flags | `GET /api/me/org-secrets`, `GET /api/me/templates[?status=1]`, `GET /api/me/flag-groups` |
| Create workshop → feature flags | `GET /api/runs/flag-groups` |
| Contribute → Capture Content, and its Capture content dialog | `GET /api/contribute/captures`, `GET /api/contribute/workshops` |
| A capture's Harness Org and cloud tabs | `GET /api/contribute/captures/[id]`, `GET /api/contribute/captures/[id]/changes?source=harness\|aws\|azure\|gcp` |
| Contribute → My Content, and Create workshop → My Content | `GET /api/contribute/my-content[?enabled=1]` |
| Contribute Settings → Recommendations | `GET /api/contribute/recommendations` |
| My settings (theme, calendar scope) | `GET`/`PATCH /api/me` |
| Account menu → View as an employee | `GET /api/me/impersonation`; the search is `GET /api/evals/employees?match=person` |
| Users | `GET /api/users` |
| Admin settings → Allowed Domains | `GET /api/settings/domains`, `GET /api/settings/frame-domains` |
| Admin settings → External Connectors' Google Meetings and Slack modes | `GET /api/settings/google-meetings-mode`, `GET /api/settings/google-meetings-invites`, `GET /api/settings/slack-mode` |
| eVals → Bootcamp / Intermediate | `GET /api/evals/scoring?stage=bootcamp\|intermediate` |
| eVals → an assessment's attendees | `GET /api/evals/scoring/[assessmentId]` |
| eVals → an attendee's scoring form | `GET /api/evals/scoring/[assessmentId]/[employeeId]` |
| eVals settings → Google Meetings | `GET /api/evals/google-meetings`, `GET /api/evals/google-meetings/sync`, `GET /api/evals/google-meetings/sync/[id]` |
| eVals settings → Assessments | `GET /api/evals/assessments`, `GET /api/evals/assessments/[id]` |
| eVals settings → Participation | `GET /api/evals/participation/settings` |
| The participation popup | `GET /api/evals/participation/[employeeId]`, `GET /api/evals/scoring/[assessmentId]/[employeeId]/group` |
| Reporting Settings → Feedback Management: the Generate and Release buttons, and the release message log | `GET /api/reporting/bootcamp/participation`, `GET /api/reporting/release-notices`, `GET /api/reporting/release-notices/[id]` |
| Admin Settings → HiBob, Employees, Workday, Workday Employees, Automation, Organization | `GET /api/evals/employees`, `GET /api/evals/organization`, `GET /api/evals/hibob/sync`, `GET /api/evals/workday/sync`, `GET /api/evals/workday/employees`, `GET /api/evals/titles?list=` |
| Reporting → Live Sessions, and the active cohort above it | `GET /api/reporting/bootcamp`, `GET /api/reporting/bootcamp/cohort` |
| A person's page under Reporting → Live Sessions | `GET /api/reporting/bootcamp/people/[key]` |
| Reporting → Canary Wire, and the six-month dots beside each rep | `GET /api/evals/canary-wire?month=…[&format=csv]`, `GET /api/evals/canary-wire/history[?format=csv]`, `GET /api/evals/canary-wire/pull` |
| eVals settings → Additional Slack Contacts | `GET /api/evals/slack-contacts` |
| Scheduler, and a bootcamp's dialog with its Additional Staff | `GET /api/scheduler/bootcamps`, `GET /api/scheduler/bootcamps/[id]` |
| A bootcamp's schedule, its sessions and their comments | `GET /api/scheduler/bootcamps/[id]/schedule`, `GET /api/scheduler/bootcamps/[id]/sessions/[sessionId]`, `GET /api/scheduler/bootcamps/[id]/sessions/[sessionId]/comments?page=`, `GET /api/scheduler/bootcamps/[id]/availability`, `GET /api/scheduler/bootcamps/[id]/schedule/copy` |
| A bootcamp's day checklists | `GET /api/scheduler/bootcamps/[id]/checklist`, `GET /api/scheduler/bootcamps/[id]/checklist/[track]/[day]` |
| My inbox (checklist items I own, and everywhere I'm tagged) | `GET /api/me/checklist?status=open\|done\|all`, `GET /api/me/mentions` |
| Scheduler settings → Facilities / Session types | `GET /api/scheduler/facilities`, `GET /api/scheduler/facilities/[id]`, `GET /api/scheduler/session-types` |
| Coach Canary → Chat, and its Coach Options dialog | `GET /api/mimir/coach`, `GET /api/mimir/me` |
| Coach Canary Settings → Coaching | `GET /api/mimir/settings` |
| Events | `GET /api/events[?past=1]`, `GET /api/events/[id]`, `GET /api/events/track-sources` |
| An event's schedule, roster, RSVP form and responses | `GET /api/events/[id]/schedule`, `GET /api/events/[id]/roster`, `GET /api/events/[id]/roster/changes`, `GET /api/events/[id]/rsvp/summary`, `GET /api/events/[id]/rsvp/responses` |
| The RSVP page someone fills in | `GET /api/events/[id]/rsvp/me` |
| Event Settings → RSVP Templates / Rules | `GET /api/event-settings/templates`, `GET /api/event-settings/templates/[id]`, `GET /api/event-settings/rule-groups`, `GET /api/event-settings/rule-groups/[id]` |
| Audit Trail | `GET /api/audit` |
| Labs | `GET /api/lab-workshops`, `GET /api/lab-workshops/[id or slug]`, `GET /api/lab-guides`, `GET /api/lab-guides/[id or slug]`, `GET /api/lab-images` |

Changes go through the same routes the pages call: `POST`, `PATCH` and `DELETE`
on the paths above. The e2e matrix in `roles.test.ts` lists every route along
with the role it needs.

Lab workshops and guides can be read without signing in. If an editor's token
is attached, the response also includes unpublished workshops and, for a guide,
the workshops that use it.
