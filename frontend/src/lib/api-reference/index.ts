/**
 * The catalog behind the public API reference at /api.
 *
 * Every exported method of every `src/app/api/**\/route.ts` has exactly one
 * entry here, and `token` is false exactly where the handler calls `auth()`
 * itself. `test/unit/api-reference.test.ts` holds both to the route files, so
 * a new route fails the unit suite until it is documented here.
 */

import { ACCOUNT_GROUPS } from "./account";
import { ADMIN_GROUPS } from "./admin";
import { CONTENT_GROUPS } from "./content";
import { CONTRIBUTE_GROUPS } from "./contribute";
import { WORKSHOP_GROUPS } from "./workshops";
import { EVENTS_GROUPS } from "./events";
import { GAMES_GROUPS } from "./games";
import { IRIS_GROUPS } from "./iris";
import { MIMIR_GROUPS } from "./mimir";
import { PRESENTATIONS_GROUPS } from "./presentations";
import type { EndpointGroup } from "./types";

export * from "./types";

const byId = (groups: EndpointGroup[], id: string): EndpointGroup => {
  const group = groups.find((g) => g.id === id);
  if (!group) throw new Error(`no API reference group "${id}"`);
  return group;
};

const ALL = [
  ...ACCOUNT_GROUPS,
  ...WORKSHOP_GROUPS,
  ...CONTRIBUTE_GROUPS,
  ...EVENTS_GROUPS,
  ...CONTENT_GROUPS,
  ...ADMIN_GROUPS,
  ...IRIS_GROUPS,
  ...MIMIR_GROUPS,
  ...GAMES_GROUPS,
  ...PRESENTATIONS_GROUPS,
];

/** In reading order: yourself, then workshops, then content, then administration. */
export const GROUPS: EndpointGroup[] = [
  "account",
  "inbox",
  "workshops",
  "attendees",
  "contribute",
  "components",
  "lab-workshops",
  "lab-guides",
  "lab-images",
  "harness-tokens",
  "my-org-secrets-templates",
  "workshop-settings",
  "cloud-status",
  "events",
  "event-settings",
  "scheduler",
  "cohorts",
  "mimir-map",
  "mimir-studio",
  "mimir",
  "logistics",
  "daily-surveys",
  "superlatives",
  "recordings",
  "presentations",
  "training-games",
  "video-feedback",
  "evals-scoring",
  "transcription",
  "reporting-bootcamp",
  "canary-wire",
  "evals",
  "iris",
  "page-tours",
  "users",
  "platform",
  "audit",
  "internal",
].map((id) => byId(ALL, id));
