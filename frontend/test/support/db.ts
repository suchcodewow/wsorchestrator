/**
 * The database the `test:db` and `test:e2e` suites write to, and the guard that
 * keeps them off anything that matters.
 *
 * The local `workshops` database holds real authored work and production is one
 * port-forward away, so the suites do not trust `DATABASE_URL` to be right:
 * they ask the server which database it is and refuse to go on unless the name
 * is one of the scratch databases. Every row they create carries `TEST_PREFIX`
 * in its id or email, and cleanup deletes by that and nothing else.
 */

import pg from "pg";

export const SCRATCH_DATABASES = ["workshops_agent", "workshops_test"];

export const DEFAULT_TEST_DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/workshops_agent";

/** Prefix on the id of every user a suite creates; cleanup is scoped to it. */
export const TEST_PREFIX = "wo_test_";

/** Domain of every email a suite creates. `.test` is reserved; it cannot be real. */
export const TEST_EMAIL_DOMAIN = "roles.test";

export function testDatabaseUrl(): string {
  return process.env.DATABASE_URL || DEFAULT_TEST_DATABASE_URL;
}

export async function assertScratchDatabase(url = testDatabaseUrl()): Promise<void> {
  const client = new pg.Client({ connectionString: url });
  try {
    await client.connect();
  } catch (err) {
    throw new Error(
      `cannot reach the test database (${redact(url)}): ${(err as Error).message}. ` +
        "Create it with `npm run dev:setup`, or start the container with `npm run db:up`.",
    );
  }
  try {
    const { rows } = await client.query<{ db: string }>("select current_database() as db");
    const name = rows[0]!.db;
    if (!SCRATCH_DATABASES.includes(name)) {
      throw new Error(`refusing to run against database "${name}": tests only write to ${SCRATCH_DATABASES.join(" or ")}`);
    }
  } finally {
    await client.end();
  }
}

/**
 * Removes everything one suite created — the users whose id starts with
 * `TEST_PREFIX` + `scope` — children first: `workshop_runs.user_id` does not
 * cascade, and a run left behind would keep its owner alive. Sessions, tokens
 * and the rest cascade from the user. Audit rows outlive a deleted user by
 * design, so the suite's own are deleted by actor first. Judges are found by
 * email; a bootcamp or assessment the suite made, by its creator, along with
 * any scores given or transcripts filed at it or on it. Diagnostic sittings cascade
 * from the user; question reviews they made are deleted by reviewer. Mimir
 * items are found by id, which carries the same prefix.
 */
export async function deleteTestRows(query: (sql: string, params: unknown[]) => Promise<unknown>, scope: string) {
  if (!/^[a-z0-9]+_$/.test(scope)) throw new Error(`bad test scope "${scope}"`);
  const like = `${TEST_PREFIX}${scope}%`;
  await query("delete from audit_events where actor_id like $1", [like]);
  await query("delete from workshop_runs where user_id in (select id from users where id like $1)", [like]);
  await query("delete from evals_transcripts where recorded_by_id like $1", [like]);
  const made = "select id from bootcamps where created_by like $1";
  await query(`delete from evals_submissions where bootcamp_id in (${made})`, [like]);
  await query(`delete from evals_transcripts where bootcamp_id in (${made})`, [like]);
  const assessed = "select id from evals_assessments where created_by like $1";
  await query(`delete from evals_submissions where assessment_id in (${assessed})`, [like]);
  await query(`delete from evals_transcripts where assessment_id in (${assessed})`, [like]);
  await query(`delete from evals_assessments where id in (${assessed})`, [like]);
  await query(`delete from bootcamps where id in (${made})`, [like]);
  await query("delete from bootcamp_judges where email like $1", [`${scope}%@${TEST_EMAIL_DOMAIN}`]);
  // An event outlives its creator, so it goes while they are still there to name it; its tracks,
  // roster, sessions and RSVPs go with it. Rule groups and templates are named by their creator too.
  await query("delete from events where created_by like $1", [like]);
  // After the bootcamps and events that hold sessions in their rooms; the rooms go with them.
  await query("delete from facilities where created_by like $1", [like]);
  await query("delete from event_access where email like $1", [`${scope}%@${TEST_EMAIL_DOMAIN}`]);
  await query("delete from event_rule_groups where created_by like $1", [like]);
  await query("delete from event_rsvp_templates where created_by like $1", [like]);
  await query("delete from iris_participants where email like $1 or email like $2", [
    `${scope}%@${TEST_EMAIL_DOMAIN}`,
    `${like}@${TEST_EMAIL_DOMAIN}`,
  ]);
  await query("delete from iris_item_reviews where reviewer_id like $1", [like]);
  await query("delete from google_meetings where created_by like $1", [like]);
  await query("delete from meeting_selections where created_by like $1", [like]);
  // A run outlives its user, so it goes while the user is still there to name it.
  await query("delete from meeting_sync_runs where triggered_by like $1", [like]);
  // A history written for someone HiBob never sent has an id of its own, but the scoped email.
  await query("delete from employees where id like $1 or email like $2", [like, `${like}@${TEST_EMAIL_DOMAIN}`]);
  await query("delete from users where id like $1", [like]);
}

function redact(url: string): string {
  return url.replace(/\/\/([^:/@]+):[^@]*@/, "//$1:***@");
}
