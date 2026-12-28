/**
 * Finding people by part of a name, for Val: in the asker's own org (everyone
 * below them in HiBob) for anyone, or the whole company, and any leader's org,
 * for someone who may search employees in the app.
 */

import "server-only";

import { and, eq, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { employees } from "@/db/schema";
import { officialNameSql } from "@/lib/evals/official-name-sql";
import { above, leaderOrg } from "@/lib/events/team-details";
import { searchAny } from "@/lib/paging-sql";
import { canSearchEmployees } from "@/lib/roles";
import type { ValActor } from "@/lib/val/actor";

const PEOPLE_SHOWN = 40;

const OWN_ORG_ONLY = "The person asking can only look up people in their own org.";

export type PeopleSearch = {
  name?: string;
  role?: string;
  within: "my_org" | "my_direct_reports" | "leaders_org" | "company";
  leader?: string;
};

/** Every word of `text` somewhere in `columns`, in any order. */
const everyWord = (text: string | undefined, columns: Parameters<typeof searchAny>[1]): (SQL | undefined)[] =>
  (text ?? "")
    .split(/[\s,]+/)
    .filter(Boolean)
    .slice(0, 6)
    .map((word) => searchAny(word, columns));

export async function findPeople(actor: Pick<ValActor, "email" | "access">, search: PeopleSearch) {
  if (search.within === "company" && !canSearchEmployees(actor.access)) {
    return { error: OWN_ORG_ONLY };
  }
  if (search.within === "leaders_org" && !search.leader) {
    return { error: "Give the leader's email as leader; find them by name first." };
  }
  const leader = search.within === "leaders_org" ? await leaderOrg(actor, search.leader!) : null;
  if (leader?.ok === false) {
    return { error: leader.error === "forbidden" ? OWN_ORG_ONLY : "No employee has that email. Find the leader by name first." };
  }
  const me = actor.email.trim().toLowerCase();
  const inMyOrg = sql<boolean>`${above(me)}`;
  const where = and(
    eq(employees.active, true),
    search.within === "my_org" ? inMyOrg : undefined,
    leader ? above(leader.email) : undefined,
    search.within === "my_direct_reports" ? sql`lower(${employees.reportsToEmail}) = ${me}` : undefined,
    ...everyWord(search.name, [employees.fullName, employees.chosenName, officialNameSql, employees.email]),
    ...everyWord(search.role, [employees.title, employees.department]),
  );
  const [total, people] = await Promise.all([
    db.$count(employees, where),
    db
      .select({
        name: employees.fullName,
        email: employees.email,
        title: employees.title,
        department: employees.department,
        location: employees.site,
        manager: employees.reportsToName,
        inAskersOrg: inMyOrg,
        reportsDirectlyToAsker: sql<boolean>`coalesce(lower(${employees.reportsToEmail}) = ${me}, false)`,
      })
      .from(employees)
      .where(where)
      .orderBy(sql`${inMyOrg} desc`, sql`lower(${employees.fullName})`, employees.id)
      .limit(PEOPLE_SHOWN),
  ]);
  return { searched: search.within, leader: leader?.name, total, shown: people.length, people };
}
