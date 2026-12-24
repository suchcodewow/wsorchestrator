import { CAPTURE_CHANGE_LIST, CAPTURE_LIST, MY_CONTENT_LIST, RECOMMENDATION_LIST } from "@/lib/list-specs";
import { PAGE_FIELDS, listQuery } from "./paging";
import type { EndpointGroup } from "./types";

const CAPTURE =
  "Capture { id, runId: string | null, workshopName, status, error: string | null, baseline: " +
  '"start" | "official" | null, requestedAt, capturedAt: string | null, myContentName: string | null, myContentEnabled: boolean, projects: string[] | null, kind: "workshop" | "account", accountLevel: boolean, orgs: string[] | null, createdAt, updatedAt }';

const CHANGE =
  "Change { id, captureId, source, changeType, title, summary, officialParent: { key, kind, name } | null, items: { key, kind, name, group?, project?, org?, type, body, before?, hash }[], choice, present: boolean, position, recipeStatus: " +
  '"preparing" | "ready" | "failed" | null, recipeError: string | null, choiceAt: string | null }';

const NOT_YOURS = { status: 404, error: "not_found", when: "no such capture, or not yours" };

export const CONTRIBUTE_GROUPS: EndpointGroup[] = [
  {
    id: "contribute",
    title: "Contribute",
    intro:
      "Capturing what changed in one of your live workshops, choosing what becomes of each change, and keeping the chosen ones as My Content to build into workshops you book later. " +
      "A capture's `status` is queued, capturing, ready or failed; `error` also carries notes on a ready capture, such as parts that could not be read. " +
      "A change's `source` is harness, aws, azure or gcp; `changeType` is added, changed or removed; `choice` is ignore (the default), recommend or my_content. " +
      "Captures and changes are only ever your own: anyone else's is a 404, never a 403.",
    endpoints: [
      {
        method: "GET",
        path: "/api/contribute/workshops",
        summary: "Lists your live workshops that can be captured.",
        access: "contributor",
        token: true,
        notes:
          "Workshops you booked, in workshop mode, ready now and built by this deployment; the most recently started first, at most 100. `capture` is the workshop's capture when it has one.",
        returns:
          '{ workshops: { id, name, clouds: ("aws" | "azure" | "gcp")[], scheduledStart: string | null, capture: { id, status } | null }[] }',
      },
      {
        method: "GET",
        path: "/api/contribute/workshops/{id}/projects",
        summary: "Lists the Harness projects in one of your capturable workshops.",
        access: "contributor",
        token: true,
        params: [{ name: "id", type: "string", required: true, note: "workshop UUID from GET /api/contribute/workshops" }],
        notes:
          "Read live from Harness with the token the workshop was built with, attendees' projects included; sorted by name, at most 100. Empty when the workshop has no Harness org.",
        returns: "{ projects: { identifier, name }[] }",
        errors: [
          { status: 404, error: "not_found", when: "no such workshop, not yours, or not capturable" },
          {
            status: 502,
            error: "harness_unreadable",
            when: "the workshop's token cannot be opened, or Harness refused the list; `detail` says which",
          },
        ],
      },
      {
        method: "GET",
        path: "/api/contribute/accounts/{tokenId}/scopes",
        summary: "Lists what one of your saved Harness tokens can capture.",
        access: "contributor",
        token: true,
        params: [{ name: "tokenId", type: "string", required: true, note: "a saved token's UUID from GET /api/me/harness-tokens" }],
        notes:
          "`account` is whether the token can read the account's own level, tried against Harness. `orgs` are the orgs it can see, sorted by name, at most 100.",
        returns: "{ account: boolean, orgs: { identifier, name }[] }",
        errors: [
          { status: 404, error: "not_found", when: "no such saved token, or not yours" },
          {
            status: 502,
            error: "harness_unreadable",
            when: "the token cannot be opened, or Harness refused the list; `detail` says which",
          },
        ],
      },
      {
        method: "GET",
        path: "/api/contribute/captures",
        summary: "Lists your captured workshops, the most recently updated first.",
        access: "contributor",
        token: true,
        query: listQuery(CAPTURE_LIST.sorts, "the workshop's name or the My Content card's name", CAPTURE_LIST.dir),
        returns: `{ captures: ${CAPTURE}[], ${PAGE_FIELDS} }`,
      },
      {
        method: "POST",
        path: "/api/contribute/captures",
        summary: "Captures one of your live workshops, or captures it again; or everything in a Harness account you saved a token for.",
        access: "contributor",
        token: true,
        notes:
          "Queues the capture and starts the runner's Cloud Run job, which reads the workshop's Harness org, the chosen projects in it, and its clouds, and compares them with how the workshop started. " +
          "A workshop has one capture: capturing it again re-queues the same one, and its changes keep their choices. One already queued or capturing is returned unchanged with `already: true`. " +
          "If the job cannot be started now, `started` is false and the runner's scheduler picks the capture up within a few minutes. " +
          "Capture Content sends `tokenId` instead of `runId`: it reads every item at the account's own level and in each org ticked, projects included, with no comparison and never a cloud. " +
          "Each such call is a new capture, `kind` is `account` and `workshopName` is the account's name.",
        body: {
          kind: "json",
          fields: [
            {
              name: "runId",
              type: "string",
              note: "UUID of a workshop from GET /api/contribute/workshops; required unless `tokenId` is sent",
            },
            {
              name: "tokenId",
              type: "string",
              note: "a saved token's UUID from GET /api/me/harness-tokens, to capture its account instead of a workshop",
            },
            {
              name: "account",
              type: "boolean",
              note: "with `tokenId`: read the account's own level; offered when `account` is true in GET /api/contribute/accounts/{tokenId}/scopes",
            },
            { name: "orgs", type: "string[]", note: "with `tokenId`: org identifiers from the same list, at most 100" },
            {
              name: "projects",
              type: "string[]",
              note: "project identifiers from GET /api/contribute/workshops/{id}/projects, at most 100; every project in the org when left out",
            },
          ],
        },
        returns: `201 for a first capture, else 200: { capture: ${CAPTURE}, already: boolean, started: boolean }`,
        errors: [
          { status: 400, error: "invalid_body", when: "`runId` is missing or not a UUID, or `projects` is not a list of identifiers" },
          { status: 400, error: "nothing_chosen", when: "with `tokenId`, neither `account` nor any org was chosen" },
          { status: 404, error: "not_found", when: "no such workshop or saved token, or not yours" },
          { status: 409, error: "not_capturable", when: "the workshop is a challenge, or is not ready" },
        ],
      },
      {
        method: "GET",
        path: "/api/contribute/captures/{id}",
        summary: "Reads one of your captures, with how many changes each source holds.",
        access: "contributor",
        token: true,
        params: [{ name: "id", type: "string", required: true, note: "capture UUID" }],
        returns: `{ capture: ${CAPTURE}, counts: Record<"harness" | "aws" | "azure" | "gcp", number> }`,
        errors: [NOT_YOURS],
      },
      {
        method: "PATCH",
        path: "/api/contribute/captures/{id}",
        summary: "Renames a capture's My Content card, or switches it on or off for new workshops.",
        access: "contributor",
        token: true,
        params: [{ name: "id", type: "string", required: true, note: "capture UUID" }],
        body: {
          kind: "json",
          fields: [
            {
              name: "myContentName",
              type: "string | null",
              note: "trimmed, at most 120 characters; blank or null shows the workshop's name",
            },
            { name: "myContentEnabled", type: "boolean", note: "whether the card is offered when booking a workshop" },
          ],
        },
        returns: `{ capture: ${CAPTURE} }`,
        errors: [
          { status: 400, error: "invalid_body", when: "neither field is given, or one has the wrong type" },
          { status: 400, error: "invalid_name", when: "`myContentName` is longer than 120 characters" },
          NOT_YOURS,
        ],
      },
      {
        method: "GET",
        path: "/api/contribute/captures/{id}/changes",
        summary: "Lists the changes on one of your captures, one source's or every source's.",
        access: "contributor",
        token: true,
        notes: "`items` hold full copies of each captured piece, with secrets removed.",
        params: [{ name: "id", type: "string", required: true, note: "capture UUID" }],
        query: [
          {
            name: "source",
            type: '"harness" | "aws" | "azure" | "gcp"',
            required: false,
            note: "which tab's changes; omit for every source's",
          },
          ...listQuery(CAPTURE_CHANGE_LIST.sorts, "a change's title or summary"),
        ],
        returns: `{ changes: ${CHANGE}[], ${PAGE_FIELDS} }`,
        errors: [{ status: 400, error: "invalid_source", when: "`source` is given but is not one of the four" }, NOT_YOURS],
      },
      {
        method: "PATCH",
        path: "/api/contribute/changes/{id}",
        summary: "Chooses what becomes of one change: recommend it, keep it as My Content, or ignore it.",
        access: "contributor",
        token: true,
        notes:
          "my_content sets `recipeStatus` to preparing and starts the runner's Cloud Run job to write the change's recipe; if the job cannot start, the runner's scheduler picks it up. " +
          "Any other choice drops a recipe the change had. Choosing what it already has changes nothing.",
        params: [{ name: "id", type: "string", required: true, note: "change UUID" }],
        body: { kind: "json", fields: [{ name: "choice", type: '"ignore" | "recommend" | "my_content"', required: true }] },
        returns: `{ change: ${CHANGE}, started: boolean }`,
        errors: [
          { status: 400, error: "invalid_body", when: "`choice` is missing or not one of the three" },
          { status: 400, error: "removal_only_recommend", when: "my_content for a change whose `changeType` is removed" },
          { status: 404, error: "not_found", when: "no such change, or not on a capture of yours" },
        ],
      },
      {
        method: "GET",
        path: "/api/contribute/my-content",
        summary: "Lists your My Content: each capture holding a change you kept, with those changes.",
        access: "contributor",
        token: true,
        notes:
          "`name` is the card's own name, else the workshop's. `changes` lists at most 100 of a card's kept changes in order; `keptCount` counts them all.",
        query: [
          ...listQuery(MY_CONTENT_LIST.sorts, "the card's name or the workshop's", MY_CONTENT_LIST.dir),
          { name: "enabled", type: '"1"', note: "only the cards switched on for new workshops, as the booking form offers them" },
        ],
        returns: `{ cards: { id, name, myContentName: string | null, workshopName, enabled: boolean, keptCount: number, changes: { id, title, source, recipeStatus, recipeError }[], createdAt }[], ${PAGE_FIELDS} }`,
      },
      {
        method: "GET",
        path: "/api/contribute/recommendations",
        summary: "Lists every change anyone recommended for official content, the newest first.",
        access: "workshopAdmin",
        token: true,
        query: listQuery(RECOMMENDATION_LIST.sorts, "the change's title", RECOMMENDATION_LIST.dir),
        returns: `{ recommendations: { id, captureId, title, source, changeType, workshopName, recommendedBy: string | null, recommendedByEmail: string | null, choiceAt: string | null }[], ${PAGE_FIELDS} }`,
      },
    ],
  },
];
