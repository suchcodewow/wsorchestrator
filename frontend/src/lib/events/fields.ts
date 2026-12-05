/**
 * What an Events rule can ask about someone on the HiBob employee list, and
 * how. Pure, so the rule editor and the server share one list; the SQL each
 * field reads is in `rules.ts`.
 *
 * A rule is a field, an operator and one or more values. With several values
 * it matches any of them: "Work location is London, Boston" is anyone in
 * either. Text compares ignoring case, and `contains` finds the value anywhere
 * in the field, so "Title contains Solutions" is any title with Solutions in it.
 */

import { z } from "zod";
import { EVENT_LIMITS, RULE_MATCHES, type EventRule } from "@/db/schema";

export type FieldKind = "text" | "person" | "chain" | "yesno" | "date";

export const EVENT_FIELDS = {
  title: { label: "Title", kind: "text" },
  department: { label: "Department", kind: "text" },
  subDepartment: { label: "Sub-department", kind: "text" },
  division: { label: "Division", kind: "text" },
  costCenter: { label: "Cost center", kind: "text" },
  workLocation: { label: "Work location", kind: "text" },
  site: { label: "Site", kind: "text" },
  legalEntity: { label: "Legal entity", kind: "text" },
  executive: { label: "Executive", kind: "text" },
  orgLevel: { label: "Org level", kind: "text" },
  hrbp: { label: "HRBP", kind: "text" },
  isManager: { label: "Manages people", kind: "yesno" },
  reportsUpTo: { label: "Reports up to", kind: "chain" },
  manager: { label: "Direct manager", kind: "person" },
  email: { label: "Person", kind: "person" },
  startDate: { label: "Start date", kind: "date" },
} as const satisfies Record<string, { label: string; kind: FieldKind }>;

export type EventField = keyof typeof EVENT_FIELDS;

export const FIELD_IDS = Object.keys(EVENT_FIELDS) as EventField[];

export const OPERATORS: Record<FieldKind, readonly { id: string; label: string }[]> = {
  text: [
    { id: "is", label: "is" },
    { id: "is_not", label: "is not" },
    { id: "contains", label: "contains" },
    { id: "not_contains", label: "does not contain" },
  ],
  person: [
    { id: "is", label: "is" },
    { id: "is_not", label: "is not" },
  ],
  chain: [
    { id: "is_or_under", label: "is or reports up to" },
    { id: "under", label: "reports up to" },
    { id: "not_under", label: "does not report up to" },
  ],
  yesno: [{ id: "is", label: "is" }],
  date: [
    { id: "before", label: "is before" },
    { id: "on_or_after", label: "is on or after" },
  ],
};

export const YES_NO = ["Yes", "No"] as const;

export function fieldOf(id: string): { label: string; kind: FieldKind } | null {
  return Object.hasOwn(EVENT_FIELDS, id) ? EVENT_FIELDS[id as EventField] : null;
}

export function operatorsFor(field: string): readonly { id: string; label: string }[] {
  const f = fieldOf(field);
  return f ? OPERATORS[f.kind] : [];
}

/** Whether a rule's values are right for its field: a date for a date, Yes or No for yes/no, one of each at most. */
function valuesFit(kind: FieldKind, values: string[]): boolean {
  if (values.length === 0) return false;
  if (kind === "date") return values.length === 1 && /^\d{4}-\d{2}-\d{2}$/.test(values[0]!);
  if (kind === "yesno") return values.length === 1 && (YES_NO as readonly string[]).includes(values[0]!);
  return true;
}

export const ruleSchema = z
  .object({
    id: z.string().min(1).max(40),
    field: z.string(),
    operator: z.string(),
    values: z.array(z.string().trim().min(1).max(EVENT_LIMITS.value)).max(EVENT_LIMITS.values),
  })
  .strict()
  .transform((r) => {
    const f = fieldOf(r.field);
    // People are kept by email, which is lowercased everywhere else.
    return f && (f.kind === "person" || f.kind === "chain") ? { ...r, values: r.values.map((v) => v.toLowerCase()) } : r;
  })
  .refine((r) => {
    const f = fieldOf(r.field);
    return f !== null && OPERATORS[f.kind].some((o) => o.id === r.operator) && valuesFit(f.kind, r.values);
  }, "not a rule");

export const ruleGroupInputSchema = z
  .object({
    name: z.string().trim().min(1).max(EVENT_LIMITS.name),
    match: z.enum(RULE_MATCHES).default("all"),
    rules: z.array(ruleSchema).max(EVENT_LIMITS.rules),
  })
  .strict();

export type RuleGroupInput = z.infer<typeof ruleGroupInputSchema>;

/** A rule as a sentence: "Work location is London or Boston". */
export function describeRule(rule: EventRule, nameOf: (email: string) => string = (e) => e): string {
  const f = fieldOf(rule.field);
  if (!f) return "An unknown rule";
  const op = OPERATORS[f.kind].find((o) => o.id === rule.operator)?.label ?? rule.operator;
  const values = f.kind === "person" || f.kind === "chain" ? rule.values.map(nameOf) : rule.values;
  const joined = values.length <= 1 ? (values[0] ?? "") : `${values.slice(0, -1).join(", ")} or ${values.at(-1)}`;
  return `${f.label} ${op} ${joined}`;
}

/** A `contains` value as SQL `ILIKE`: anything before and after it, and `%`, `_` and `\` in it meaning themselves. */
export function containsLike(value: string): string {
  return `%${value.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
