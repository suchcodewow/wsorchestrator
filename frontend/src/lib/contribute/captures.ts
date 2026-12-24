/**
 * Contribute: capturing what changed in a live workshop, choosing what becomes
 * of each change, and keeping the chosen ones as My Content to build into the
 * next workshop. The runner does the reading and the recipe writing
 * (`runner/src/contribute/`); this is where a person starts it and chooses.
 *
 * Everything here is the caller's own: a capture is one person's, and another
 * person's is not found rather than forbidden. Only the Recommendations list
 * reads across everyone, for a Workshop Administrator.
 */

import "server-only";
import { and, count, eq, getTableColumns, inArray, notInArray, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import {
  CAPTURE_SOURCES,
  CHANGE_CHOICES,
  CONTRIBUTION_LIMITS,
  contributionCaptures,
  contributionChanges,
  harnessTokens,
  users,
  workshopRuns,
  type CaptureSource,
  type CaptureStatus,
  type ChangeChoice,
  type ChangeType,
  type Cloud,
  type ContributionCapture,
  type ContributionChange,
  type RecipeStatus,
} from "@/db/schema";
import { localRun } from "@/lib/deployment";
import { canReadAccountLevel, listHarnessOrgs, listHarnessProjects } from "@/lib/harness-platform";
import { harnessTokenSecret } from "@/lib/harness-tokens";
import type { CaptureChangeSort, CaptureSort, MyContentSort, RecommendationSort } from "@/lib/list-specs";
import { PAGE_SIZE, pageWindow, toPage, type ListQuery, type Page } from "@/lib/paging";
import { orderFor, searchAny } from "@/lib/paging-sql";
import { triggerContribute } from "@/lib/trigger";
import { isUuid } from "@/lib/utils";

export type ContributeError =
  | "invalid_body"
  | "invalid_name"
  | "invalid_source"
  | "not_found"
  | "not_capturable"
  | "removal_only_recommend"
  | "harness_unreadable"
  | "nothing_chosen";

export const CONTRIBUTE_STATUS: Record<ContributeError, number> = {
  invalid_body: 400,
  invalid_name: 400,
  invalid_source: 400,
  removal_only_recommend: 400,
  not_found: 404,
  not_capturable: 409,
  harness_unreadable: 502,
  nothing_chosen: 400,
};

/* ------------------------------------------------------------------ */
/* Captures                                                            */
/* ------------------------------------------------------------------ */

export type CaptureSummary = {
  id: string;
  runId: string | null;
  workshopName: string;
  status: CaptureStatus;
  error: string | null;
  baseline: "start" | "official" | null;
  requestedAt: string;
  capturedAt: string | null;
  myContentName: string | null;
  myContentEnabled: boolean;
  /** The Harness projects it reads; every project in the org when null. */
  projects: string[] | null;
  /** `account` is a Harness account's own content, read whole with a saved token; `workshop` is a live workshop. */
  kind: "workshop" | "account";
  /** An account capture reads the account's own level. */
  accountLevel: boolean;
  /** The orgs an account capture reads, each with every project in it. */
  orgs: string[] | null;
  createdAt: string;
  updatedAt: string;
};

const summarize = (c: ContributionCapture): CaptureSummary => ({
  id: c.id,
  runId: c.runId,
  workshopName: c.workshopName,
  status: c.status,
  error: c.error,
  baseline: c.baseline,
  requestedAt: c.requestedAt.toISOString(),
  capturedAt: c.capturedAt?.toISOString() ?? null,
  myContentName: c.myContentName,
  myContentEnabled: c.myContentEnabled,
  projects: c.projects,
  kind: c.kind,
  accountLevel: c.accountLevel,
  orgs: c.orgs,
  createdAt: c.createdAt.toISOString(),
  updatedAt: c.updatedAt.toISOString(),
});

/** Whether a capture's runner is still at work on it, so a second capture would only collide. */
export const isCapturing = (status: CaptureStatus) => status === "queued" || status === "capturing";

/** The runs `userId` can capture: their own workshops, live now, built by this deployment. */
const capturableBy = (userId: string) =>
  and(eq(workshopRuns.userId, userId), eq(workshopRuns.mode, "workshop"), eq(workshopRuns.status, "ready"), localRun());

export type CapturableWorkshop = {
  id: string;
  name: string;
  clouds: Cloud[];
  scheduledStart: string | null;
  /** Its capture, when it has been captured before. */
  capture: { id: string; status: CaptureStatus } | null;
};

/** The caller's live workshops, for the Capture dialog: the most recently started first, at most a page. */
export async function capturableWorkshops(userId: string): Promise<CapturableWorkshop[]> {
  const rows = await db
    .select({
      id: workshopRuns.id,
      name: workshopRuns.name,
      clouds: workshopRuns.clouds,
      scheduledStart: workshopRuns.scheduledStart,
      captureId: contributionCaptures.id,
      captureStatus: contributionCaptures.status,
    })
    .from(workshopRuns)
    .leftJoin(contributionCaptures, eq(contributionCaptures.runId, workshopRuns.id))
    .where(capturableBy(userId))
    .orderBy(...orderFor(workshopRuns.scheduledStart, "desc", workshopRuns.id))
    .limit(PAGE_SIZE);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    clouds: r.clouds,
    scheduledStart: r.scheduledStart?.toISOString() ?? null,
    capture: r.captureId && r.captureStatus ? { id: r.captureId, status: r.captureStatus } : null,
  }));
}

export type CaptureProject = { identifier: string; name: string };

export type CaptureProjectsResult = { ok: true; projects: CaptureProject[] } | { ok: false; error: ContributeError; detail?: string };

/**
 * The projects in a capturable workshop's Harness org, read live from Harness
 * with the token the workshop was built with: the organizer's saved one, or
 * this deployment's own. At most a page, sorted by name.
 */
export async function captureProjects(userId: string, runId: string): Promise<CaptureProjectsResult> {
  if (!isUuid(runId)) return { ok: false, error: "not_found" };
  const [run] = await db
    .select({ outputs: workshopRuns.outputs, harnessTokenId: workshopRuns.harnessTokenId })
    .from(workshopRuns)
    .where(and(eq(workshopRuns.id, runId), capturableBy(userId)));
  if (!run) return { ok: false, error: "not_found" };

  const org = (run.outputs as { harness_org?: unknown } | null)?.harness_org;
  if (typeof org !== "string" || !org) return { ok: true, projects: [] };

  const token = run.harnessTokenId ? await harnessTokenSecret(userId, run.harnessTokenId) : (process.env.HARNESS_API_KEY ?? null);
  if (!token) return { ok: false, error: "harness_unreadable", detail: "The workshop's Harness token cannot be opened." };

  const listed = await listHarnessProjects(token, org);
  if (!listed.ok) return { ok: false, error: "harness_unreadable", detail: listed.detail ?? listed.error };
  return { ok: true, projects: listed.scopes.slice(0, PAGE_SIZE) };
}

export type AccountScopesResult =
  { ok: true; account: boolean; orgs: CaptureProject[] } | { ok: false; error: ContributeError; detail?: string };

/** One of the caller's saved tokens, opened: its account and what it can read, for Capture Content. */
async function ownToken(userId: string, tokenId: string) {
  if (!isUuid(tokenId)) return null;
  const [row] = await db
    .select({ id: harnessTokens.id, accountId: harnessTokens.accountId, accountName: harnessTokens.accountName })
    .from(harnessTokens)
    .where(and(eq(harnessTokens.id, tokenId), eq(harnessTokens.userId, userId)));
  if (!row) return null;
  const token = await harnessTokenSecret(userId, tokenId);
  return token ? { ...row, token } : ("unreadable" as const);
}

/**
 * What a saved token can capture: whether it reads the account's own level
 * (tried against Harness) and the orgs it can see, at most a page, by name.
 */
export async function accountScopes(userId: string, tokenId: string): Promise<AccountScopesResult> {
  const own = await ownToken(userId, tokenId);
  if (!own) return { ok: false, error: "not_found" };
  if (own === "unreadable") return { ok: false, error: "harness_unreadable", detail: "The saved token cannot be opened." };
  const [account, orgs] = await Promise.all([canReadAccountLevel(own.token), listHarnessOrgs(own.token)]);
  if (!orgs.ok) return { ok: false, error: "harness_unreadable", detail: orgs.detail ?? orgs.error };
  return { ok: true, account, orgs: orgs.scopes.slice(0, PAGE_SIZE) };
}

/**
 * Captures everything in the places ticked of a saved token's Harness account.
 * Each ask is a new capture: there is no workshop to be one capture of.
 */
export async function startAccountCapture(
  userId: string,
  tokenId: string,
  accountLevel: boolean,
  orgs: string[],
): Promise<StartCaptureResult> {
  if (!accountLevel && orgs.length === 0) return { ok: false, error: "nothing_chosen" };
  const own = await ownToken(userId, tokenId);
  if (!own) return { ok: false, error: "not_found" };
  if (own === "unreadable") return { ok: false, error: "harness_unreadable" };

  const [row] = await db
    .insert(contributionCaptures)
    .values({
      userId,
      kind: "account",
      harnessTokenId: own.id,
      accountLevel,
      orgs,
      workshopName: `${own.accountName ?? own.accountId} account`,
      status: "queued",
      requestedAt: new Date(),
    })
    .returning();
  if (!row) return { ok: false, error: "not_found" };
  const started = await triggerContribute("capture", row.id);
  return { ok: true, capture: summarize(row), created: true, already: false, started };
}

const CAPTURE_SORTS = {
  updatedAt: contributionCaptures.updatedAt,
  workshopName: sql`lower(${contributionCaptures.workshopName})`,
} as const;

/** One page of the caller's captures. The search matches the workshop's name or the My Content card's. */
export async function listCaptures(userId: string, query: ListQuery<CaptureSort>): Promise<Page<CaptureSummary>> {
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select()
    .from(contributionCaptures)
    .where(
      and(
        eq(contributionCaptures.userId, userId),
        searchAny(query.q, [contributionCaptures.workshopName, contributionCaptures.myContentName]),
      ),
    )
    .orderBy(...orderFor(CAPTURE_SORTS[query.sort], query.dir, contributionCaptures.id))
    .limit(limit)
    .offset(offset);
  return toPage(rows.map(summarize), query.page);
}

export type StartCaptureResult =
  | {
      ok: true;
      capture: CaptureSummary;
      /** A first capture of this workshop, rather than one asked for again. */
      created: boolean;
      /** Already queued or capturing: nothing was changed, and nothing started. */
      already: boolean;
      /** Whether the runner job was started now; when not, its scheduler picks the capture up. */
      started: boolean;
    }
  | { ok: false; error: ContributeError };

/**
 * Captures the caller's live workshop, or captures it again: one row per
 * workshop, so asking again re-queues the same capture and its changes keep
 * their choices. A capture already waiting or under way is left alone.
 */
export async function startCapture(userId: string, runId: string, projects: string[] | null = null): Promise<StartCaptureResult> {
  if (!isUuid(runId)) return { ok: false, error: "not_found" };
  const run = await db.query.workshopRuns.findFirst({
    where: and(eq(workshopRuns.id, runId), eq(workshopRuns.userId, userId), localRun()),
    columns: { id: true, name: true, mode: true, status: true },
  });
  if (!run) return { ok: false, error: "not_found" };
  if (run.mode !== "workshop" || run.status !== "ready") return { ok: false, error: "not_capturable" };

  const now = new Date();
  const [row] = await db
    .insert(contributionCaptures)
    .values({ runId, userId, workshopName: run.name, status: "queued", requestedAt: now, projects })
    .onConflictDoUpdate({
      target: contributionCaptures.runId,
      targetWhere: sql`${contributionCaptures.runId} is not null`,
      set: { status: "queued", error: null, requestedAt: now, workshopName: run.name, projects, updatedAt: now },
      setWhere: notInArray(contributionCaptures.status, ["queued", "capturing"]),
    })
    // xmax is 0 only on a row this statement inserted.
    .returning({ ...getTableColumns(contributionCaptures), inserted: sql<boolean>`(xmax = 0)` });

  if (!row) {
    const existing = await db.query.contributionCaptures.findFirst({ where: eq(contributionCaptures.runId, runId) });
    if (!existing) return { ok: false, error: "not_found" };
    return { ok: true, capture: summarize(existing), created: false, already: true, started: false };
  }

  const { inserted, ...capture } = row;
  const started = await triggerContribute("capture", capture.id);
  return { ok: true, capture: summarize(capture), created: inserted, already: false, started };
}

export type CaptureDetail = {
  capture: CaptureSummary;
  /** How many changes each source has, for its tab. */
  counts: Record<CaptureSource, number>;
};

/** One of the caller's captures, with how many changes each source holds; null when it is not theirs. */
export async function getCapture(userId: string, id: string): Promise<CaptureDetail | null> {
  if (!isUuid(id)) return null;
  const capture = await db.query.contributionCaptures.findFirst({
    where: and(eq(contributionCaptures.id, id), eq(contributionCaptures.userId, userId)),
  });
  if (!capture) return null;
  const rows = await db
    .select({ source: contributionChanges.source, n: count() })
    .from(contributionChanges)
    .where(eq(contributionChanges.captureId, id))
    .groupBy(contributionChanges.source);
  const counts = Object.fromEntries(CAPTURE_SOURCES.map((s) => [s, rows.find((r) => r.source === s)?.n ?? 0])) as Record<
    CaptureSource,
    number
  >;
  return { capture: summarize(capture), counts };
}

export type CaptureUpdate = { myContentName?: string | null; myContentEnabled?: boolean };

/**
 * A PATCH body for a capture's My Content card: its name (trimmed; blank or
 * null goes back to the workshop's) and whether new workshops may build it in.
 */
export function readCaptureUpdate(body: unknown): { ok: true; input: CaptureUpdate } | { ok: false; error: ContributeError } {
  if (!body || typeof body !== "object") return { ok: false, error: "invalid_body" };
  const { myContentName, myContentEnabled } = body as Record<string, unknown>;
  const input: CaptureUpdate = {};
  if (myContentName !== undefined) {
    if (myContentName !== null && typeof myContentName !== "string") return { ok: false, error: "invalid_body" };
    const name = (myContentName ?? "").trim();
    if (name.length > CONTRIBUTION_LIMITS.myContentName) return { ok: false, error: "invalid_name" };
    input.myContentName = name || null;
  }
  if (myContentEnabled !== undefined) {
    if (typeof myContentEnabled !== "boolean") return { ok: false, error: "invalid_body" };
    input.myContentEnabled = myContentEnabled;
  }
  if (Object.keys(input).length === 0) return { ok: false, error: "invalid_body" };
  return { ok: true, input };
}

/** Renames the caller's My Content card or turns it on or off for new workshops; null when it is not theirs. */
export async function updateCapture(userId: string, id: string, input: CaptureUpdate): Promise<CaptureSummary | null> {
  if (!isUuid(id)) return null;
  const [row] = await db
    .update(contributionCaptures)
    .set({ ...input, updatedAt: new Date() })
    .where(and(eq(contributionCaptures.id, id), eq(contributionCaptures.userId, userId)))
    .returning();
  return row ? summarize(row) : null;
}

/* ------------------------------------------------------------------ */
/* Changes                                                             */
/* ------------------------------------------------------------------ */

/** One captured piece of a change, as the runner stored it. `before` is there for a change. */
export type ChangeItem = {
  key: string;
  kind: string;
  name: string;
  group?: string;
  project?: string;
  org?: string;
  type: ChangeType;
  body: unknown;
  before?: unknown;
  hash?: string;
};

export type OfficialParent = { key: string; kind: string; name: string };

export type ChangeRow = {
  id: string;
  captureId: string;
  source: CaptureSource;
  changeType: ChangeType;
  title: string;
  summary: string;
  officialParent: OfficialParent | null;
  items: ChangeItem[];
  choice: ChangeChoice;
  present: boolean;
  position: number;
  recipeStatus: RecipeStatus | null;
  recipeError: string | null;
  choiceAt: string | null;
};

const changeRow = (c: ContributionChange): ChangeRow => ({
  id: c.id,
  captureId: c.captureId,
  source: c.source,
  changeType: c.changeType,
  title: c.title,
  summary: c.summary,
  officialParent: (c.officialParent as OfficialParent | null) ?? null,
  items: Array.isArray(c.items) ? (c.items as ChangeItem[]) : [],
  choice: c.choice,
  present: c.present,
  position: c.position,
  recipeStatus: c.recipeStatus,
  recipeError: c.recipeError,
  choiceAt: c.choiceAt?.toISOString() ?? null,
});

export const isCaptureSource = (value: unknown): value is CaptureSource => CAPTURE_SOURCES.includes(value as CaptureSource);

const CHANGE_SORTS = {
  position: contributionChanges.position,
  title: sql`lower(${contributionChanges.title})`,
  changeType: contributionChanges.changeType,
} as const;

/**
 * One page of one source's changes on the caller's capture (every source's,
 * when none is named), in the order the runner placed them. The search matches
 * a change's title or summary. Null when the capture is not theirs.
 */
export async function listChanges(
  userId: string,
  captureId: string,
  source: CaptureSource | null,
  query: ListQuery<CaptureChangeSort>,
): Promise<Page<ChangeRow> | null> {
  if (!isUuid(captureId)) return null;
  const owned = await db.query.contributionCaptures.findFirst({
    where: and(eq(contributionCaptures.id, captureId), eq(contributionCaptures.userId, userId)),
    columns: { id: true },
  });
  if (!owned) return null;

  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select()
    .from(contributionChanges)
    .where(
      and(
        eq(contributionChanges.captureId, captureId),
        source ? eq(contributionChanges.source, source) : undefined,
        searchAny(query.q, [contributionChanges.title, contributionChanges.summary]),
      ),
    )
    .orderBy(...orderFor(CHANGE_SORTS[query.sort], query.dir, contributionChanges.position, contributionChanges.id))
    .limit(limit)
    .offset(offset);
  return toPage(rows.map(changeRow), query.page);
}

export const isChangeChoice = (value: unknown): value is ChangeChoice => CHANGE_CHOICES.includes(value as ChangeChoice);

export type SetChoiceResult =
  | {
      ok: true;
      change: ChangeRow;
      workshopName: string;
      /** For Add to My Content: whether the runner was started on its recipe now; its scheduler does it otherwise. */
      started: boolean;
    }
  | { ok: false; error: ContributeError };

/**
 * Records what the caller chose for one change on their capture. Adding it to
 * My Content sets its recipe preparing and starts the runner on it; choosing
 * anything else drops a recipe it had. A removal can only be recommended:
 * there is nothing of it to build.
 */
export async function setChoice(userId: string, changeId: string, choice: ChangeChoice): Promise<SetChoiceResult> {
  if (!isUuid(changeId)) return { ok: false, error: "not_found" };
  const [found] = await db
    .select({ change: contributionChanges, workshopName: contributionCaptures.workshopName })
    .from(contributionChanges)
    .innerJoin(contributionCaptures, eq(contributionCaptures.id, contributionChanges.captureId))
    .where(and(eq(contributionChanges.id, changeId), eq(contributionCaptures.userId, userId)));
  if (!found) return { ok: false, error: "not_found" };
  if (choice === "my_content" && found.change.changeType === "removed") return { ok: false, error: "removal_only_recommend" };
  if (found.change.choice === choice)
    return { ok: true, change: changeRow(found.change), workshopName: found.workshopName, started: false };

  const now = new Date();
  const recipe =
    choice === "my_content"
      ? { recipe: null, recipeStatus: "preparing" as const, recipeError: null }
      : { recipe: null, recipeStatus: null, recipeError: null };
  const [row] = await db
    .update(contributionChanges)
    // updated_at is what the runner's scheduler times a preparing change from.
    .set({ choice, choiceBy: userId, choiceAt: now, updatedAt: now, ...recipe })
    .where(eq(contributionChanges.id, changeId))
    .returning();
  if (!row) return { ok: false, error: "not_found" };

  const started = choice === "my_content" ? await triggerContribute("prepare", row.captureId) : false;
  return { ok: true, change: changeRow(row), workshopName: found.workshopName, started };
}

/* ------------------------------------------------------------------ */
/* My Content                                                          */
/* ------------------------------------------------------------------ */

/** The most kept changes one My Content card lists. */
export const MAX_KEPT_SHOWN = PAGE_SIZE;

export type KeptChange = {
  id: string;
  title: string;
  source: CaptureSource;
  recipeStatus: RecipeStatus | null;
  recipeError: string | null;
};

export type MyContentCard = {
  id: string;
  /** The card's own name, else the workshop's. */
  name: string;
  myContentName: string | null;
  workshopName: string;
  enabled: boolean;
  /** Every kept change, though `changes` lists at most `MAX_KEPT_SHOWN`. */
  keptCount: number;
  changes: KeptChange[];
  createdAt: string;
};

/*
 * The subqueries below name the outer row as `${contributionCaptures}.id`
 * rather than by its column: Drizzle leaves the table off a column in a
 * one-table select list, and an unqualified "id" would be the change's own.
 */

/** A capture holding at least one change kept as My Content. */
const holdsKept: SQL = sql`exists (select 1 from ${contributionChanges} k where k.capture_id = ${contributionCaptures}.id and k.choice = 'my_content')`;

const cardName = sql`coalesce(nullif(${contributionCaptures.myContentName}, ''), ${contributionCaptures.workshopName})`;

const MY_CONTENT_SORTS = {
  createdAt: contributionCaptures.createdAt,
  name: sql`lower(${cardName})`,
} as const;

/**
 * One page of the caller's My Content: each capture holding a change they
 * kept, with those changes in order. `enabledOnly` narrows it to the cards
 * new workshops may build in, for the booking form.
 */
export async function listMyContent(
  userId: string,
  query: ListQuery<MyContentSort>,
  { enabledOnly = false }: { enabledOnly?: boolean } = {},
): Promise<Page<MyContentCard>> {
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select({
      capture: contributionCaptures,
      name: sql<string>`${cardName}`,
      keptCount: sql<number>`(select count(*)::int from ${contributionChanges} k where k.capture_id = ${contributionCaptures}.id and k.choice = 'my_content')`,
      changes: sql<KeptChange[]>`coalesce((
        select json_agg(json_build_object('id', k.id, 'title', k.title, 'source', k.source, 'recipeStatus', k.recipe_status, 'recipeError', k.recipe_error) order by k.position, k.id)
          from (select * from ${contributionChanges} k
                 where k.capture_id = ${contributionCaptures}.id and k.choice = 'my_content'
                 order by k.position, k.id limit ${MAX_KEPT_SHOWN}) k
      ), '[]'::json)`,
    })
    .from(contributionCaptures)
    .where(
      and(
        eq(contributionCaptures.userId, userId),
        holdsKept,
        enabledOnly ? eq(contributionCaptures.myContentEnabled, true) : undefined,
        searchAny(query.q, [contributionCaptures.myContentName, contributionCaptures.workshopName]),
      ),
    )
    .orderBy(...orderFor(MY_CONTENT_SORTS[query.sort], query.dir, contributionCaptures.id))
    .limit(limit)
    .offset(offset);

  return toPage(
    rows.map((r) => ({
      id: r.capture.id,
      name: r.name,
      myContentName: r.capture.myContentName,
      workshopName: r.capture.workshopName,
      enabled: r.capture.myContentEnabled,
      keptCount: r.keptCount,
      changes: r.changes,
      createdAt: r.capture.createdAt.toISOString(),
    })),
    query.page,
  );
}

/**
 * Of `ids`, the caller's My Content cards a new workshop may build in: their
 * own, enabled, and holding a kept change. Anything else is left out, so a
 * caller can tell by the count that an id was wrong.
 */
export async function usableMyContentIds(userId: string, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({ id: contributionCaptures.id })
    .from(contributionCaptures)
    .where(
      and(
        inArray(contributionCaptures.id, ids),
        eq(contributionCaptures.userId, userId),
        eq(contributionCaptures.myContentEnabled, true),
        holdsKept,
      ),
    );
  const usable = new Set(rows.map((r) => r.id));
  return ids.filter((id) => usable.has(id));
}

/* ------------------------------------------------------------------ */
/* Recommendations                                                     */
/* ------------------------------------------------------------------ */

export type RecommendationRow = {
  id: string;
  captureId: string;
  title: string;
  source: CaptureSource;
  changeType: ChangeType;
  workshopName: string;
  recommendedBy: string | null;
  recommendedByEmail: string | null;
  choiceAt: string | null;
};

const RECOMMENDATION_SORTS = {
  choiceAt: contributionChanges.choiceAt,
  title: sql`lower(${contributionChanges.title})`,
  source: contributionChanges.source,
  workshop: sql`lower(${contributionCaptures.workshopName})`,
  recommendedBy: sql`lower(coalesce(nullif(${users.name}, ''), ${users.email}))`,
} as const;

/** One page of every change anyone recommended for official content. The search matches its title. */
export async function listRecommendations(query: ListQuery<RecommendationSort>): Promise<Page<RecommendationRow>> {
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select({
      id: contributionChanges.id,
      captureId: contributionChanges.captureId,
      title: contributionChanges.title,
      source: contributionChanges.source,
      changeType: contributionChanges.changeType,
      workshopName: contributionCaptures.workshopName,
      byName: users.name,
      byEmail: users.email,
      choiceAt: contributionChanges.choiceAt,
    })
    .from(contributionChanges)
    .innerJoin(contributionCaptures, eq(contributionCaptures.id, contributionChanges.captureId))
    .leftJoin(users, eq(users.id, contributionChanges.choiceBy))
    .where(and(eq(contributionChanges.choice, "recommend"), searchAny(query.q, [contributionChanges.title])))
    .orderBy(...orderFor(RECOMMENDATION_SORTS[query.sort], query.dir, contributionChanges.id))
    .limit(limit)
    .offset(offset);
  return toPage(
    rows.map((r) => ({
      id: r.id,
      captureId: r.captureId,
      title: r.title,
      source: r.source,
      changeType: r.changeType,
      workshopName: r.workshopName,
      recommendedBy: r.byName || r.byEmail || null,
      recommendedByEmail: r.byEmail,
      choiceAt: r.choiceAt?.toISOString() ?? null,
    })),
    query.page,
  );
}
