/**
 * What Val may read of the app: every GET in the API reference
 * (`lib/api-reference/`) that answers with JSON to a token, less a few. Also
 * how an answer is made fit to read: credentials hidden, and cut to size.
 * Pure, so the unit suite covers it. The routes themselves decide what the
 * asker may see; `listedFor` only spares Val from trying what they never could.
 */

import { GROUPS, type AccessKey, type Endpoint } from "@/lib/api-reference";
import { endpointFor } from "@/lib/audit-shape";
import {
  canCreateEvents,
  canCreateWorkshops,
  canManageAnyWorkshop,
  canManageEvalsSettings,
  canManageEvents,
  canManageTrainingSettings,
  canManageUsers,
  canManageWorkshopSettings,
  canSeeCanaryWire,
  canSeeCurrentCohort,
  canSeeEvals,
  canSeeScheduler,
  canSearchEmployees,
  canUseEvals,
  canUseEvents,
  canUseTraining,
  canUseWorkshops,
  type Access,
} from "@/lib/roles";

/** Never read, whoever asks: passwords handed to attendees, and calls out to other services. */
const EXCLUDED = new Set(["/api/attend/{id}", "/api/cloud-status", "/api/contribute/accounts/{tokenId}/scopes"]);

const isReadable = (e: Endpoint) =>
  e.method === "GET" && e.token && e.access !== "internal" && !EXCLUDED.has(e.path) && /[{[]/.test(e.returns);

/** Every page of data Val may read for someone. */
export const READABLE: Endpoint[] = GROUPS.flatMap((g) => g.endpoints).filter(isReadable);

/** The checks a person's roles decide on their own; the rest turn on the row, so the route is left to say. */
const DECIDED: Partial<Record<AccessKey, (access: Access) => boolean>> = {
  contributor: canUseWorkshops,
  operator: canCreateWorkshops,
  manager: canManageAnyWorkshop,
  workshopAdmin: canManageWorkshopSettings,
  trainingViewer: canUseTraining,
  scheduleReader: canSeeScheduler,
  scheduleEditor: canSeeScheduler,
  cohortReader: canSeeCurrentCohort,
  trainingAdmin: canManageTrainingSettings,
  assessmentsViewer: canUseEvals,
  assessmentsAdmin: canManageEvalsSettings,
  mimirStudio: canManageEvalsSettings,
  employeeSearch: canSearchEmployees,
  evalsReader: canSeeEvals,
  scorer: canSeeEvals,
  canaryWire: canSeeCanaryWire,
  eventsUser: canUseEvents,
  eventsCreator: canCreateEvents,
  eventReader: canUseEvents,
  eventEditor: canUseEvents,
  eventsAdmin: canManageEvents,
  userAdmin: canManageUsers,
  platform: (access) => access.platform,
};

/** What of it someone could ever get an answer from. */
export const listedFor = (access: Access): Endpoint[] => READABLE.filter((e) => DECIDED[e.access]?.(access) ?? true);

/** The list as Val reads it: one line each, with the query it takes. */
export function pageList(access: Access): string {
  return listedFor(access)
    .map((e) => `${e.path}${e.query?.length ? `?${e.query.map((q) => q.name).join("&")}` : ""}: ${e.summary}`)
    .join("\n");
}

/** A path and query Val asked for, or null when it is not one it may read. */
export function readablePath(path: string, query: Record<string, string> = {}): { endpoint: Endpoint; url: URL } | null {
  const base = "http://app.invalid";
  let url: URL;
  try {
    url = new URL(path, base);
  } catch {
    return null;
  }
  if (url.origin !== base || !path.startsWith("/api/")) return null;
  url.pathname = url.pathname.replace(/\/+$/, "");
  url.hash = "";
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  const endpoint = endpointFor("GET", url.pathname);
  return endpoint && isReadable(endpoint) ? { endpoint, url } : null;
}

/** What Val is told of some pages: all the reference says that helps to read them. */
export function describePages(paths: string[]) {
  return paths.map((path) => {
    const e = READABLE.find((r) => r.path === path) ?? readablePath(path)?.endpoint;
    if (!e) return { path, error: "There is no such page." };
    return { path: e.path, summary: e.summary, notes: e.notes, params: e.params, query: e.query, returns: e.returns };
  });
}

const CREDENTIAL = /password|passphrase|access_?pass|secret|credential|api_?key|private_?key|token$/i;
const MAX_STRING = 2_000;

/** A route's answer with the words under any credential-like key hidden, and very long text cut. */
export function hideCredentials(value: unknown, key = ""): unknown {
  if (typeof value === "string") {
    if (CREDENTIAL.test(key)) return "[hidden]";
    return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  }
  if (Array.isArray(value)) return value.map((v) => hideCredentials(v, key));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, hideCredentials(v, k)]));
  return value;
}

function shortenLists(value: unknown, most: number): unknown {
  if (Array.isArray(value)) {
    const kept = value.slice(0, most).map((v) => shortenLists(v, most));
    return value.length > most ? [...kept, `(${value.length - most} more left out here)`] : kept;
  }
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shortenLists(v, most)]));
  return value;
}

/** The longest answer Val reads from one page, in characters. */
export const MAX_READ = 40_000;

/** An answer cut to size, its lists shortened evenly and saying so. */
export function fitToRead(value: unknown, max = MAX_READ): { data: unknown; cut: boolean } {
  if (JSON.stringify(value ?? null).length <= max) return { data: value, cut: false };
  for (const most of [100, 50, 25, 10, 5, 2]) {
    const data = shortenLists(value, most);
    if (JSON.stringify(data).length <= max) return { data, cut: true };
  }
  return { data: `${JSON.stringify(value).slice(0, max)}…`, cut: true };
}
