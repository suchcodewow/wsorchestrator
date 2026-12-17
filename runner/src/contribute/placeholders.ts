/**
 * Filling a recipe's `{{name}}` placeholders with the names of the workshop it
 * is being built into.
 *
 * A recipe is written once, from the workshop it was captured in, and built
 * into any number of later ones, so it never carries a project id, account id
 * or resource group of its own. A name the workshop does not have is left as it
 * is, so a recipe that needs it fails visibly at the cloud rather than with an
 * empty string.
 */

import type { Placeholders } from "./types.js";

/**
 * Only the names a recipe is written against. A Helm chart or a Go template in
 * a config map has `{{ end }}` and `{{ .Values.x }}` of its own, which are the
 * content, not ours to fill or to report as missing.
 */
export const PLACEHOLDER_NAMES = [
  "org_id",
  "workshop_slug",
  "suffix",
  "project_id",
  "project_number",
  "gcp_region",
  "subscription_id",
  "resource_group",
  "azure_location",
  "aws_account_id",
  "aws_region",
  "cluster_name",
  "harness_project_id",
] as const;

const PLACEHOLDER = new RegExp(`\\{\\{\\s*(${PLACEHOLDER_NAMES.join("|")})\\s*\\}\\}`, "g");

export function fillString(text: string, placeholders: Placeholders): string {
  return text.replace(PLACEHOLDER, (whole, name: string) => {
    const value = (placeholders as Record<string, string | undefined>)[name];
    return value === undefined ? whole : value;
  });
}

/** A deep copy of `value` with every placeholder in every string filled. */
export function fillPlaceholders<T>(value: T, placeholders: Placeholders): T {
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return fillString(v, placeholders);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>).map(([k, inner]) => [fillString(k, placeholders), walk(inner)]),
      );
    }
    return v;
  };
  return walk(value) as T;
}

/** The placeholders a value still has after filling: names the workshop could not supply. */
export function unfilled(value: unknown): string[] {
  const found = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === "string") for (const m of v.matchAll(PLACEHOLDER)) found.add(m[1]);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.entries(v as Record<string, unknown>).forEach(([k, inner]) => (walk(k), walk(inner)));
  };
  walk(value);
  return [...found];
}
