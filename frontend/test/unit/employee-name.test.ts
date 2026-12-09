import assert from "node:assert/strict";
import { test } from "node:test";
import { PgDialect } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { employeeName } from "@/lib/employee-name";

const render = (q: ReturnType<typeof sql>) => new PgDialect().sqlToQuery(q).sql;

test("the outer email is matched as written, never as a bare column the employee shadows", () => {
  const text = render(employeeName(sql`additional_staff.email`));
  assert.match(text, /e\.email = lower\(additional_staff\.email\)/);
  assert.doesNotMatch(text, /e\.email = lower\("?email"?\)/);
});

test("the active record wins and a blank name is null", () => {
  const text = render(employeeName(sql`p.email`));
  assert.match(text, /nullif\(e\.full_name, ''\)/);
  assert.match(text, /order by e\.active desc limit 1/);
});
