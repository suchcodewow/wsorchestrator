/**
 * The name HiBob gives an email address, as a SQL subquery for a select list or a `left join lateral`.
 *
 * `email` is the outer email, and it must be qualified: write it out as a string of SQL such as
 * `sql\`additional_staff.email\``, or pass a column of a joined query. A Drizzle column interpolated in a
 * single-table select prints bare, and inside this subquery a bare `email` is the employee's own, so the
 * lookup matched every row and returned the first employee's name for everyone. `test/unit/employee-name.test.ts`
 * pins the shape.
 *
 * Null when nobody has that address or their name is blank; the active record wins over a former one.
 */

import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { employees } from "@/db/schema";

export function employeeName(email: SQL): SQL<string | null> {
  return sql<
    string | null
  >`(select nullif(e.full_name, '') from ${employees} e where e.email = lower(${email}) order by e.active desc limit 1)`;
}
