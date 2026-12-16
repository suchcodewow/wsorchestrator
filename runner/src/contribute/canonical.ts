/**
 * Turning a resource's configuration into something two snapshots can compare.
 *
 * Every reader strips what changes by itself and hashes what is left. Keys are
 * sorted before hashing, so the same configuration read twice, in whatever
 * order the API returned its fields, hashes the same.
 */

import { createHash } from "node:crypto";

/** Fields that change on their own across every cloud and Harness, at any depth. */
const VOLATILE_KEYS = new Set([
  "etag",
  "eTag",
  "resourceVersion",
  "uid",
  "generation",
  "managedFields",
  "creationTimestamp",
  "lastModifiedAt",
  "lastModifiedBy",
  "lastModifiedByType",
  "lastUpdatedAt",
  "createdAt",
  "createdBy",
  "createdByType",
  "updateTime",
  "createTime",
  "updated",
  "timeCreated",
  "systemData",
  "status",
  "provisioningState",
  "observedGeneration",
  "selfLink",
]);

/**
 * A copy of `value` with volatile keys removed, at every depth, plus any
 * `extra` keys a reader knows about for its own source.
 */
export function stripVolatile(value: unknown, extra: Iterable<string> = []): unknown {
  const drop = new Set([...VOLATILE_KEYS, ...extra]);
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, inner] of Object.entries(v as Record<string, unknown>)) {
        if (drop.has(k)) continue;
        out[k] = walk(inner);
      }
      return out;
    }
    return v;
  };
  return walk(value);
}

/** JSON with every object's keys sorted, so equal content serializes equally. */
export function canonicalJson(value: unknown): string {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      return Object.fromEntries(
        Object.keys(v as Record<string, unknown>)
          .sort()
          .map((k) => [k, walk((v as Record<string, unknown>)[k])]),
      );
    }
    return v;
  };
  return JSON.stringify(walk(value));
}

export function hashBody(body: unknown): string {
  return createHash("sha256").update(canonicalJson(body)).digest("hex");
}

/**
 * The text that stands in for a secret value in a snapshot. A snapshot is
 * stored in the database and shown to people, so no reader ever keeps one.
 */
export const SECRET_REDACTED = "<redacted>";
