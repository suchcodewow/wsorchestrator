/**
 * Groups of Harness feature flags a workshop turns on in the account it deploys
 * into: the site's own, plus whatever the user who books it keeps of their own.
 * The runner applies them (`runner/src/feature-flags.ts`); this is where they
 * are kept.
 */

import "server-only";
import { and, asc, eq, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { FEATURE_FLAG_LIMITS, featureFlagGroups, users, type FeatureFlagGroup } from "@/db/schema";
import type { FlagGroupSort } from "@/lib/list-specs";
import { PAGE_SIZE, pageWindow, toPage, type ListQuery, type Page } from "@/lib/paging";
import { orderFor, searchAny } from "@/lib/paging-sql";
import { isUuid } from "@/lib/utils";

/** A user's id for their own groups, or null for the site's. */
export type FlagGroupOwner = string | null;

const ownedBy = (owner: FlagGroupOwner): SQL => (owner === null ? isNull(featureFlagGroups.userId) : eq(featureFlagGroups.userId, owner));

export type FlagGroupRow = {
  id: string;
  name: string;
  description: string;
  flags: string[];
  updatedAt: string;
  updatedBy: string | null;
};

export type FlagGroupError = "invalid_name" | "invalid_flag" | "too_many" | "duplicate" | "malformed" | "not_found";

export const FLAG_GROUP_STATUS: Record<FlagGroupError, number> = {
  invalid_name: 400,
  invalid_flag: 400,
  too_many: 400,
  malformed: 400,
  duplicate: 409,
  not_found: 404,
};

/** What Harness accepts as a feature flag identifier. */
const FLAG = /^[A-Za-z0-9_][A-Za-z0-9_.$-]*$/;

export const flagValid = (value: string) => value.length <= FEATURE_FLAG_LIMITS.flag && FLAG.test(value);

export type FlagGroupInput = { name: string; description: string; flags: string[] };

export type FlagGroupForm = { ok: true; input: FlagGroupInput } | { ok: false; error: FlagGroupError };

/**
 * A group's fields from a JSON body: a name, a description, and the flags, each
 * trimmed, blank ones dropped and repeats collapsed.
 */
export function readFlagGroupBody(body: unknown): FlagGroupForm {
  if (!body || typeof body !== "object") return { ok: false, error: "malformed" };
  const { name, description, flags } = body as Record<string, unknown>;
  if (typeof name !== "string" || (description !== undefined && typeof description !== "string") || !Array.isArray(flags)) {
    return { ok: false, error: "malformed" };
  }

  const trimmedName = name.trim();
  if (trimmedName.length === 0 || trimmedName.length > FEATURE_FLAG_LIMITS.name) return { ok: false, error: "invalid_name" };

  const seen = new Set<string>();
  for (const flag of flags) {
    if (typeof flag !== "string") return { ok: false, error: "malformed" };
    const id = flag.trim();
    if (id.length === 0) continue;
    if (!flagValid(id)) return { ok: false, error: "invalid_flag" };
    seen.add(id);
  }
  if (seen.size > FEATURE_FLAG_LIMITS.flags) return { ok: false, error: "too_many" };

  return {
    ok: true,
    input: {
      name: trimmedName,
      description: (description ?? "").trim().slice(0, FEATURE_FLAG_LIMITS.description),
      flags: [...seen],
    },
  };
}

const summarize = (row: FeatureFlagGroup, updatedBy: string | null): FlagGroupRow => ({
  id: row.id,
  name: row.name,
  description: row.description,
  flags: row.flags,
  updatedAt: row.updatedAt.toISOString(),
  updatedBy,
});

const SORT_COLUMNS = {
  name: sql`lower(${featureFlagGroups.name})`,
  flags: sql`cardinality(${featureFlagGroups.flags})`,
  updatedAt: featureFlagGroups.updatedAt,
  updatedBy: sql`lower(coalesce(nullif(${users.name}, ''), ${users.email}))`,
} as const;

/** One page of one owner's groups. The search matches the name, the description, a flag or who last saved it. */
export async function listFlagGroups(owner: FlagGroupOwner, query: ListQuery<FlagGroupSort>): Promise<Page<FlagGroupRow>> {
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select({ group: featureFlagGroups, byName: users.name, byEmail: users.email })
    .from(featureFlagGroups)
    .leftJoin(users, eq(users.id, featureFlagGroups.updatedBy))
    .where(
      and(
        ownedBy(owner),
        searchAny(query.q, [
          featureFlagGroups.name,
          featureFlagGroups.description,
          sql`array_to_string(${featureFlagGroups.flags}, ' ')`,
          users.name,
          users.email,
        ]),
      ),
    )
    .orderBy(...orderFor(SORT_COLUMNS[query.sort], query.dir, featureFlagGroups.name, featureFlagGroups.id))
    .limit(limit)
    .offset(offset);

  return toPage(
    rows.map((r) => summarize(r.group, r.byName ?? r.byEmail ?? null)),
    query.page,
  );
}

export type FlagGroupChoice = { id: string; name: string; description: string; flags: string[]; mine: boolean };

/**
 * The groups a user can tick when booking a workshop: the site's, then their
 * own, each A to Z and each capped at a page.
 */
export async function flagGroupChoices(userId: string): Promise<FlagGroupChoice[]> {
  const pick = (owner: FlagGroupOwner) =>
    db
      .select({
        id: featureFlagGroups.id,
        name: featureFlagGroups.name,
        description: featureFlagGroups.description,
        flags: featureFlagGroups.flags,
      })
      .from(featureFlagGroups)
      .where(ownedBy(owner))
      .orderBy(asc(sql`lower(${featureFlagGroups.name})`), asc(featureFlagGroups.id))
      .limit(PAGE_SIZE);

  const [site, mine] = await Promise.all([pick(null), pick(userId)]);
  return [...site.map((g) => ({ ...g, mine: false })), ...mine.map((g) => ({ ...g, mine: true }))];
}

/**
 * The ids, of those given, that `userId` may put on a workshop: the site's
 * groups and their own. Anything else, including someone else's group, is
 * dropped. Repeats collapse.
 */
export async function usableFlagGroupIds(userId: string, ids: string[]): Promise<string[]> {
  const unique = [...new Set(ids)].filter(isUuid).slice(0, PAGE_SIZE * 2);
  if (unique.length === 0) return [];
  const rows = await db
    .select({ id: featureFlagGroups.id })
    .from(featureFlagGroups)
    .where(and(inArray(featureFlagGroups.id, unique), or(isNull(featureFlagGroups.userId), eq(featureFlagGroups.userId, userId))));
  const usable = new Set(rows.map((r) => r.id));
  return unique.filter((id) => usable.has(id));
}

async function nameTaken(owner: FlagGroupOwner, name: string, except?: string): Promise<boolean> {
  const [clash] = await db
    .select({ id: featureFlagGroups.id })
    .from(featureFlagGroups)
    .where(
      and(ownedBy(owner), sql`lower(${featureFlagGroups.name}) = lower(${name})`, except ? ne(featureFlagGroups.id, except) : undefined),
    )
    .limit(1);
  return clash !== undefined;
}

export type FlagGroupResult = { ok: true; group: FlagGroupRow } | { ok: false; error: FlagGroupError };

export async function createFlagGroup(owner: FlagGroupOwner, input: FlagGroupInput, userId: string): Promise<FlagGroupResult> {
  if (await nameTaken(owner, input.name)) return { ok: false, error: "duplicate" };
  const [row] = await db
    .insert(featureFlagGroups)
    .values({ userId: owner, name: input.name, description: input.description, flags: input.flags, updatedBy: userId })
    .returning();
  return { ok: true, group: summarize(row!, null) };
}

export async function updateFlagGroup(owner: FlagGroupOwner, id: string, input: FlagGroupInput, userId: string): Promise<FlagGroupResult> {
  if (!isUuid(id)) return { ok: false, error: "not_found" };
  if (await nameTaken(owner, input.name, id)) return { ok: false, error: "duplicate" };
  const [row] = await db
    .update(featureFlagGroups)
    .set({ name: input.name, description: input.description, flags: input.flags, updatedBy: userId, updatedAt: new Date() })
    .where(and(ownedBy(owner), eq(featureFlagGroups.id, id)))
    .returning();
  if (!row) return { ok: false, error: "not_found" };
  return { ok: true, group: summarize(row, null) };
}

/** Removes one group, returning its name, or null when the owner has no such group. */
export async function deleteFlagGroup(owner: FlagGroupOwner, id: string): Promise<string | null> {
  if (!isUuid(id)) return null;
  const [deleted] = await db
    .delete(featureFlagGroups)
    .where(and(ownedBy(owner), eq(featureFlagGroups.id, id)))
    .returning({ name: featureFlagGroups.name });
  return deleted?.name ?? null;
}
