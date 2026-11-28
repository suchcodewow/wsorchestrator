/**
 * An Events rule group as SQL over the HiBob employee list, and the lists the
 * rule editor offers. Only active employees ever match: someone HiBob no
 * longer sends has left, whatever the rules say.
 */

import "server-only";

import { and, asc, eq, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { employees, type EventRule, type RuleMatch } from "@/db/schema";
import { fieldOf, wildcardToLike, type EventField } from "@/lib/events/fields";
import { PAGE_SIZE, pageWindow, toPage, type Page } from "@/lib/paging";
import { searchAny } from "@/lib/paging-sql";

const custom = (column: string) => sql`(${employees.raw}->'humanReadable'->'work'->'customColumns'->>${column})`;

/** What each field reads off an employee's row. */
const FIELD_SQL: Record<EventField, SQL> = {
  title: sql`${employees.title}`,
  department: sql`${employees.department}`,
  subDepartment: custom("column_1704738450595"),
  division: custom("column_1704738351313"),
  costCenter: custom("column_1704738433676"),
  workLocation: custom("column_1722017397644"),
  site: sql`${employees.site}`,
  legalEntity: custom("column_1704738334398"),
  executive: sql`(${employees.raw}->'humanReadable'->'work'->'custom'->>'field_1752877785250')`,
  orgLevel: sql`(${employees.raw}->'humanReadable'->'employee'->>'orgLevel')`,
  hrbp: sql`(${employees.raw}->'humanReadable'->'employee'->>'hrbp')`,
  isManager: sql`(${employees.raw}->'humanReadable'->'work'->>'isManager')`,
  reportsUpTo: sql`${employees.companyChain}`,
  manager: sql`${employees.reportsToEmail}`,
  email: sql`${employees.email}`,
  startDate: sql`${employees.startDate}`,
};

const list = (values: string[]) =>
  sql.join(
    values.map((v) => sql`${v.toLowerCase()}`),
    sql`, `,
  );

/** One rule as a condition on `employees`; a rule it does not know matches nobody. */
function ruleCondition(rule: EventRule): SQL {
  const field = fieldOf(rule.field);
  if (!field || rule.values.length === 0) return sql`false`;
  const expr = FIELD_SQL[rule.field as EventField];
  const text = sql`lower(coalesce(${expr}, ''))`;
  // `;a;b;` holds `;a;` for anyone whose chain names a.
  const under = (email: string) =>
    sql`position(${`;${email.toLowerCase()};`} in ';' || coalesce(${employees.companyChain}, '') || ';') > 0`;

  switch (`${field.kind}:${rule.operator}`) {
    case "text:is":
    case "person:is":
    case "yesno:is":
      return sql`${text} in (${list(rule.values)})`;
    case "text:is_not":
    case "person:is_not":
      return sql`${text} not in (${list(rule.values)})`;
    case "text:matches":
      return or(...rule.values.map((v) => sql`coalesce(${expr}, '') ilike ${wildcardToLike(v)}`))!;
    case "text:not_matches":
      return sql`not (${or(...rule.values.map((v) => sql`coalesce(${expr}, '') ilike ${wildcardToLike(v)}`))!})`;
    case "chain:under":
      return or(...rule.values.map(under))!;
    case "chain:not_under":
      return sql`not (${or(...rule.values.map(under))!})`;
    case "chain:is_or_under":
      return or(sql`${employees.email} in (${list(rule.values)})`, ...rule.values.map(under))!;
    case "date:before":
      return sql`${employees.startDate} < ${rule.values[0]}::date`;
    case "date:on_or_after":
      return sql`${employees.startDate} >= ${rule.values[0]}::date`;
    default:
      return sql`false`;
  }
}

/** Whoever a group matches, as a condition on `employees`. A group with no rules matches nobody, not everyone. */
export function ruleGroupCondition(group: { match: RuleMatch; rules: EventRule[] }): SQL {
  if (group.rules.length === 0) return sql`false`;
  const parts = group.rules.map(ruleCondition);
  const combined = group.match === "any" ? or(...parts)! : and(...parts)!;
  return and(eq(employees.active, true), combined)!;
}

export type MatchedEmployee = { email: string; fullName: string; title: string; department: string; site: string };

/** How many a group matches now, and a page of them by name, for the rule editor's preview. */
export async function previewRuleGroup(
  group: { match: RuleMatch; rules: EventRule[] },
  q: string,
  page: number,
): Promise<{ total: number; people: Page<MatchedEmployee> }> {
  const where = ruleGroupCondition(group);
  const { limit, offset } = pageWindow(page);
  const [[{ total }], rows] = await Promise.all([
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(employees)
      .where(where),
    db
      .select({
        email: employees.email,
        fullName: employees.fullName,
        title: employees.title,
        department: employees.department,
        site: employees.site,
      })
      .from(employees)
      .where(and(where, searchAny(q, [employees.fullName, employees.email, employees.title])))
      .orderBy(asc(sql`lower(${employees.fullName})`), employees.email)
      .limit(limit)
      .offset(offset),
  ]);
  return { total, people: toPage(rows, page) };
}

/** The values a text field holds among active employees, most common first, for the rule editor to suggest. */
export async function fieldValues(field: string, q: string): Promise<{ value: string; count: number }[]> {
  const f = fieldOf(field);
  if (!f || f.kind !== "text") return [];
  const expr = FIELD_SQL[field as EventField];
  return db
    .select({ value: sql<string>`${expr}`, count: sql<number>`count(*)::int` })
    .from(employees)
    .where(and(eq(employees.active, true), sql`coalesce(${expr}, '') <> ''`, searchAny(q, [expr])))
    .groupBy(expr)
    .orderBy(sql`count(*) desc`, expr)
    .limit(PAGE_SIZE);
}
