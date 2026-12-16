import type { EndpointGroup } from "./types";

export const WORKSHOP_GROUPS: EndpointGroup[] = [
  {
    id: "workshops",
    title: "Workshops",
    intro:
      "A workshop is a `Run` row: { id, userId, name, mode, slug, userCount, clouds, scenarios, status, scheduledStart, orgUnitPath, gcpProjectId, statePrefix, harnessOnly, componentSetId, featureFlagGroupIds, harnessTokenId, harnessAccountId, siteOrgSecrets, myOrgSecrets, siteTemplates, templateSourceIds, myContentCaptureIds, outputs, error, ttlSeconds, deleteRequested, expiresAt, destroyAttempts, destroyStartedAt, createdAt, destroyedAt, environment }. " +
      "`status` is one of scheduled, requested, provisioning, applying, ready, destroying, destroy_failed, destroyed, failed; `mode` is workshop or challenge; `clouds` holds aws, azure, gcp. " +
      "On the /api/runs/{id} routes a workshop you may not act on is a 404, never a 403.",
    endpoints: [
      {
        method: "GET",
        path: "/api/runs",
        summary: "Lists the workshops you booked, newest first.",
        access: "contributor",
        token: true,
        notes: "Only the caller's own workshops, even for a Workshop Manager. Use /api/runs/calendar to see everyone's.",
        returns: "{ runs: Run[] }",
      },
      {
        method: "POST",
        path: "/api/runs",
        summary: "Books a new workshop, and optionally starts it now.",
        access: "operator",
        token: true,
        notes:
          "With `startNow`, this starts the runner's Cloud Run job at once, and the job provisions real Google Workspace users, a Harness org and cloud accounts. The run's `scheduledStart` is set to an hour from now, which leaves the build that long to finish. " +
          "Without it, the scheduler starts the workshop at `scheduledStart`. A past `scheduledStart` is not rejected. " +
          "Scenarios that need a cluster also add that cloud's cluster scenario.",
        body: {
          kind: "json",
          fields: [
            { name: "name", type: "string", required: true, note: "trimmed, 1–200 characters" },
            { name: "mode", type: `"workshop" | "challenge"`, note: `default "workshop"` },
            {
              name: "userCount",
              type: "number",
              required: true,
              note: "integer; 1–50 for a workshop, 1–8 for a challenge",
            },
            { name: "ttlDays", type: "number", note: "integer 1–7, default 1; how long it runs before teardown" },
            {
              name: "clouds[]",
              type: `("aws" | "azure" | "gcp")[]`,
              required: true,
              note: "a workshop takes 1–3 clouds, a challenge exactly 1; duplicates are dropped",
            },
            {
              name: "scenarios[]",
              type: "string[]",
              note: "default []; ids gcp-cluster, gcp-connectivity-egress, gcp-connectivity-binauthz, gcp-delegate-blocked-manager, aws-cluster, aws-connectivity-egress, azure-cluster, azure-connectivity-egress; each must belong to a cloud in `clouds`",
            },
            {
              name: "featureFlagGroupIds[]",
              type: "string[]",
              note: "default []; UUIDs from GET /api/runs/flag-groups, the site's groups or your own; each group's flags are turned on in the Harness account when the workshop is built",
            },
            {
              name: "harnessTokenId",
              type: "string | null",
              note: "default null, this deployment's own Harness account; otherwise the id of one of your saved tokens from GET /api/me/harness-tokens, whose account the workshop is built in and torn down from. The token must administer its account",
            },
            { name: "siteOrgSecrets", type: "boolean", note: "default true; apply the site's org secrets to the workshop's organization" },
            {
              name: "myOrgSecrets",
              type: "boolean",
              note: "default false; apply your own org secrets too, applied after the site's so one with the same identifier wins",
            },
            { name: "siteTemplates", type: "boolean", note: "default true; copy the content of every site template source" },
            {
              name: "templateSourceIds[]",
              type: "string[]",
              note: "default []; UUIDs of your own template sources (GET /api/me/templates) to copy as well",
            },
            {
              name: "myContentCaptureIds[]",
              type: "string[]",
              note: "default []; UUIDs of your own My Content cards that are switched on (GET /api/contribute/my-content?enabled=1), whose kept changes are built in after the official content",
            },
            {
              name: "scheduledStart",
              type: "ISO 8601 string",
              note: "UTC with a Z suffix; required unless `startNow` is true, and ignored when it is",
            },
            { name: "startNow", type: "boolean", note: "start provisioning immediately; the workshop's start time is set an hour ahead" },
          ],
        },
        returns:
          "201 { run: Run, started: boolean } — `started` is false when the job could not be started now; the scheduler then picks it up",
        errors: [
          {
            status: 400,
            error: "invalid_body",
            when: "the body fails validation, breaks the mode's limits, has a scenario for a missing cloud, or has neither `startNow` nor `scheduledStart`",
          },
          { status: 400, error: "unknown_flag_group", when: "a feature flag group id is neither the site's nor yours" },
          { status: 400, error: "unknown_template_source", when: "a template source id is not one of yours" },
          { status: 400, error: "unknown_my_content", when: "a My Content id is not one of yours, is switched off, or keeps no change" },
          { status: 400, error: "unknown_harness_token", when: "`harnessTokenId` is not one of your saved tokens" },
          { status: 400, error: "harness_token_unreadable", when: "the saved token can no longer be decrypted; save it again" },
          { status: 400, error: "harness_token_not_admin", when: "the saved token does not administer its Harness account" },
        ],
      },
      {
        method: "GET",
        path: "/api/runs/flag-groups",
        summary: "Lists the feature flag groups you can tick when booking a workshop.",
        access: "operator",
        token: true,
        notes: "The site's groups, then your own, each A to Z and at most 100 of each.",
        returns: "{ groups: { id, name, description, flags: string[], mine: boolean }[] }",
      },
      {
        method: "GET",
        path: "/api/runs/{id}",
        summary: "Reads one workshop with its build log, attendee accounts, resources and owner.",
        access: "workshopOwner",
        token: true,
        notes:
          "`accounts` includes each attendee's temporary password and Azure access pass. Workshops imported from production are readable here, though the other /api/runs/{id} routes treat them as not found.",
        params: [{ name: "id", type: "string", required: true, note: "workshop UUID" }],
        returns:
          "{ run: Run, logs: { id, runId, ts, stream, message }[], accounts: { id, runId, email, tempPassword, azureAccessPass, azureAccessPassExpiresAt, claimedName, claimedFrom, claimedVacation, claimedAt, createdAt }[], resources: { id, runId, kind, key, label, detail, url, done, total, createdAt, updatedAt }[], owner: { id, name, email } | null }",
        errors: [{ status: 404, error: "not_found", when: "no such workshop, or not yours to see" }],
      },
      {
        method: "PATCH",
        path: "/api/runs/{id}",
        summary: "Changes a workshop's attendee count, clouds and scenarios.",
        access: "workshopOwner",
        token: true,
        notes:
          "A scheduled workshop can change freely. A ready workshop can only grow: the change is saved and the runner's Cloud Run job is started to apply it, which creates real accounts and cloud resources. Turning a scenario off on a ready workshop destroys that scenario's layer. " +
          "If the job cannot be started, the change stays saved but the live environment is unchanged and `applying` is false. Scenarios for a cloud not in `clouds` are dropped silently.",
        params: [{ name: "id", type: "string", required: true, note: "workshop UUID" }],
        body: {
          kind: "json",
          fields: [
            { name: "userCount", type: "number", required: true, note: "integer 1–50, and within the mode's limit" },
            { name: "clouds[]", type: `("aws" | "azure" | "gcp")[]`, required: true, note: "within the mode's cloud limits" },
            { name: "scenarios[]", type: "string[]", note: "scenario ids; omit to keep the current ones" },
          ],
        },
        returns: "{ run: Run, applying: boolean } — `applying` is true when the runner job was started",
        errors: [
          { status: 400, error: "invalid_body", when: "the body fails validation" },
          { status: 400, error: "exceeds_mode_limits", when: "userCount or the cloud count is outside the workshop mode's limits" },
          { status: 404, error: "not_found", when: "no such workshop, not yours, or imported from another deployment" },
          { status: 409, error: "locked", when: "the workshop is neither scheduled nor ready" },
          { status: 409, error: "shrink_not_allowed", when: "a ready workshop's userCount would go down" },
          { status: 409, error: "cloud_removal_not_allowed", when: "a ready workshop would lose a cloud" },
        ],
      },
      {
        method: "DELETE",
        path: "/api/runs/{id}",
        summary: "Deletes a workshop, tearing down whatever it built first.",
        access: "workshopOwner",
        token: true,
        notes:
          "A scheduled or destroyed workshop is deleted at once. Any other workshop is marked for deletion: the reaper destroys its accounts, org unit and cloud resources within a few minutes, then removes the row and its logs. This cannot be undone. On a destroy_failed workshop it restarts the teardown from the start.",
        params: [{ name: "id", type: "string", required: true, note: "workshop UUID" }],
        returns: `{ outcome: "deleted" | "teardown_requested" }`,
        errors: [
          { status: 404, error: "not_found", when: "no such workshop, not yours, or imported from another deployment" },
          { status: 409, error: "in_flight", when: "the workshop is requested, provisioning or applying" },
        ],
      },
      {
        method: "POST",
        path: "/api/runs/{id}/end",
        summary: "Ends a live workshop now, so it tears down as if it had reached its end time.",
        access: "workshopOwner",
        token: true,
        notes:
          "Sets `expiresAt` to now. The reaper then destroys the workshop's accounts and cloud resources within a few minutes, which cannot be undone. The workshop and its log stay on record as destroyed.",
        params: [{ name: "id", type: "string", required: true, note: "workshop UUID" }],
        returns: "{ run: Run }",
        errors: [
          { status: 404, error: "not_found", when: "no such workshop, not yours, or imported from another deployment" },
          { status: 409, error: "not_running", when: "the workshop is not ready, or is already being deleted" },
        ],
      },
      {
        method: "POST",
        path: "/api/runs/{id}/extend",
        summary: "Adds one day to a workshop's lifetime.",
        access: "workshopOwner",
        token: true,
        notes:
          "A live workshop's `expiresAt` moves a day later; a workshop that has not gone live gets a day added to `ttlSeconds`. Each call adds a day, past the 3 days booking allows.",
        params: [{ name: "id", type: "string", required: true, note: "workshop UUID" }],
        returns: "{ run: Run }",
        errors: [
          { status: 404, error: "not_found", when: "no such workshop, not yours, or imported from another deployment" },
          {
            status: 409,
            error: "not_extendable",
            when: "the workshop is being deleted, or is destroying, destroy_failed, destroyed or failed",
          },
        ],
      },
      {
        method: "POST",
        path: "/api/runs/{id}/retry",
        summary: "Retries a failed provision.",
        access: "workshopOwner",
        token: true,
        notes:
          "Clears the error, sets the workshop to requested and starts the runner's Cloud Run job, which provisions real accounts and cloud resources.",
        params: [{ name: "id", type: "string", required: true, note: "workshop UUID" }],
        returns: "{ ok: true }",
        errors: [
          { status: 404, error: "not_found", when: "no such workshop, or not yours" },
          { status: 409, error: "not_retryable", when: "the workshop is not failed, or was imported from another deployment" },
          { status: 502, error: "trigger_failed", when: "the runner job could not be started; the workshop goes back to failed" },
        ],
      },
      {
        method: "POST",
        path: "/api/runs/{id}/retry-teardown",
        summary: "Restarts a teardown that gave up.",
        access: "workshopOwner",
        token: true,
        notes: "Sets the workshop back to destroying, and the reaper starts the teardown again from the top within a few minutes.",
        params: [{ name: "id", type: "string", required: true, note: "workshop UUID" }],
        returns: "{ ok: true }",
        errors: [
          { status: 404, error: "not_found", when: "no such workshop, not yours, or imported from another deployment" },
          { status: 409, error: "not_retryable", when: "the workshop is not destroy_failed" },
        ],
      },
      {
        method: "GET",
        path: "/api/runs/calendar",
        summary: "Lists the events the Events calendar shows: yours, or everyone's.",
        access: "contributor",
        token: true,
        notes:
          "Without `scope`, a Workshop Manager gets their saved calendar scope and everyone else gets their own workshops. Sorted by `scheduledStart`, latest first.",
        query: [
          {
            name: "scope",
            type: `"own" | "all"`,
            note: `"all" needs Workshop Manager or above; overrides the saved scope`,
          },
        ],
        returns: `{ scope: "own" | "all", runs: { id, name, mode, status, scheduledStart, ttlSeconds, expiresAt, userCount, clouds, ownerId, ownerName, ownerEmail }[] }`,
        errors: [
          { status: 400, error: "invalid_scope", when: "`scope` is not own or all" },
          { status: 403, error: "forbidden", when: "`scope=all` from someone below Workshop Manager" },
        ],
      },
      {
        method: "GET",
        path: "/api/runs/stranded",
        summary: "Lists the workshops a database restore to a given time would strand.",
        access: "platform",
        token: true,
        notes:
          "A workshop is stranded when it was created at or after `since` and is provisioning, applying, ready or destroying, so it holds cloud resources a restored database would not know about. Read-only.",
        query: [{ name: "since", type: "ISO 8601 string", required: true, note: "the backup's time" }],
        returns: "{ runs: { id, name, status }[] }",
        errors: [{ status: 400, error: "invalid_since", when: "`since` is missing or not a date" }],
      },
    ],
  },
  {
    id: "cloud-status",
    title: "Cloud status",
    endpoints: [
      {
        method: "GET",
        path: "/api/cloud-status",
        summary: "Runs the cloud audit behind the Cloud Status page's Refresh button.",
        access: "workshopAdmin",
        token: true,
        notes:
          "Lists live resources in GCP, AWS, Azure and Harness and matches each to the workshop that owns it. Read-only, but it calls all four providers, so it is slow. One provider failing does not fail the request; that target reports `ok: false`.",
        returns: `{ report: Record<"gcp" | "aws" | "azure" | "harness", { ok: true, audit: { target, scope, columns, resources, missing, counts } } | { ok: false, error: "not_configured" | "permission_denied" | "unavailable" }> }`,
      },
    ],
  },
  {
    id: "attendees",
    title: "Attendee page",
    intro:
      "The endpoints behind a workshop's attendee page, which attendees open without an account. The workshop's UUID in the link is the only key.",
    endpoints: [
      {
        method: "GET",
        path: "/api/attend/{id}",
        summary: "Reads a workshop's attendee page: its console links and every attendee's sign-in details.",
        access: "public",
        token: true,
        notes: "Includes each attendee's temporary password, AWS password and Azure access pass, so treat the link as a secret.",
        params: [{ name: "id", type: "string", required: true, note: "workshop UUID" }],
        returns: `{ name, mode: "workshop" | "challenge", status, links: { cloud, url }[], harnessOrgUrl: string | null, accounts: { id, email, tempPassword, azureAccessPass, azureAccessPassExpiresAt, awsPassword, claimedName, claimedFrom, claimedVacation, claimedAt, links: { cloud, url }[], harnessProjectUrl }[] }`,
        errors: [{ status: 404, error: "not_found", when: "`id` is not a UUID, or no such workshop" }],
      },
      {
        method: "PATCH",
        path: "/api/attend/{id}",
        summary: "Claims an attendee account by saving the attendee's name and answers.",
        access: "public",
        token: true,
        notes:
          "Anyone with the URL can overwrite any account's claim on that event. Values are trimmed; an empty `name` releases the claim and clears `claimedAt`.",
        params: [{ name: "id", type: "string", required: true, note: "workshop UUID" }],
        body: {
          kind: "json",
          fields: [
            { name: "accountId", type: "number", required: true, note: "positive integer; an account on this workshop" },
            { name: "name", type: "string", required: true, note: "at most 80 characters; may be empty" },
            { name: "from", type: "string", required: true, note: "at most 80 characters; may be empty" },
            { name: "vacation", type: "string", required: true, note: "at most 120 characters; may be empty" },
          ],
        },
        returns: "{ ok: true }",
        errors: [
          { status: 400, error: "invalid", when: "the body fails validation" },
          { status: 404, error: "not_found", when: "`id` is not a UUID, or the account is not on this workshop" },
        ],
      },
    ],
  },
];
