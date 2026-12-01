/**
 * The Workday sync: the Sales Bootcamp report into `workday_employees`, and a
 * log of each run. It runs beside the HiBob sync (`lib/evals/hibob.ts`), on the
 * same schedule and whenever an eVals administrator asks, and for now nothing
 * reads what it stores but the Workday Employees tab: HiBob is still the
 * source of truth.
 *
 * The deployment supplies the report's address and an API client — the token
 * URL, the report URL, a client id and secret, and a refresh token — as
 * `WORKDAY_TOKEN_URL`, `WORKDAY_REPORT_URL`, `WORKDAY_CLIENT_ID`,
 * `WORKDAY_CLIENT_SECRET` and `WORKDAY_REFRESH_TOKEN`. Production and QA each
 * have their own tenant, so none is written in code. A sync exchanges the
 * refresh token for a short-lived access token, reads the report, and updates
 * the table in one transaction, so a failed sync leaves the previous one in
 * place. Someone the report no longer lists stays, marked inactive.
 */

import "server-only";

import { and, desc, eq, lt, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { users, workdayEmployees, workdaySyncRuns, type HibobSyncStatus, type HibobSyncTrigger } from "@/db/schema";
import { toWorkdayRow, workdayBasicAuthorization } from "@/lib/evals/workday-record";
import type { WorkdayEmployeeSort, WorkdaySyncSort } from "@/lib/list-specs";
import { pageWindow, toPage, type ListQuery, type Page } from "@/lib/paging";
import { blankAsNull, orderFor, searchAny } from "@/lib/paging-sql";

/** How long a run may say `running` before it is taken to have been cut off. */
const STALE_MS = 10 * 60_000;

export type WorkdayError = "not_configured" | "already_running" | "rejected" | "unreachable" | "bad_response";

export const WORKDAY_STATUS_FOR: Record<WorkdayError, number> = {
  not_configured: 409,
  already_running: 409,
  rejected: 422,
  unreachable: 502,
  bad_response: 502,
};

/** What a failed run records, before any detail Workday gave. */
const LOGGED: Record<WorkdayError, string> = {
  not_configured:
    "Workday is not configured — set WORKDAY_TOKEN_URL, WORKDAY_REPORT_URL, WORKDAY_CLIENT_ID, WORKDAY_CLIENT_SECRET and WORKDAY_REFRESH_TOKEN.",
  already_running: "Another sync was already running.",
  rejected: "Workday turned the API client's credentials down.",
  unreachable: "Could not reach Workday.",
  bad_response: "Workday answered with something unexpected.",
};

type Config = { tokenUrl: string; reportUrl: string; clientId: string; clientSecret: string; refreshToken: string };

function config(): Config | null {
  const tokenUrl = process.env.WORKDAY_TOKEN_URL?.trim();
  const reportUrl = process.env.WORKDAY_REPORT_URL?.trim();
  const clientId = process.env.WORKDAY_CLIENT_ID?.trim();
  const clientSecret = process.env.WORKDAY_CLIENT_SECRET?.trim();
  const refreshToken = process.env.WORKDAY_REFRESH_TOKEN?.trim();
  return tokenUrl && reportUrl && clientId && clientSecret && refreshToken
    ? { tokenUrl, reportUrl, clientId, clientSecret, refreshToken }
    : null;
}

/** The API client the deployment syncs with; its secret and token are never shown. */
export function workdayClientId(): string | null {
  return config()?.clientId ?? null;
}

type Fetched = { ok: true; entries: unknown[] } | { ok: false; error: WorkdayError; detail?: string };

/** Fetches `url`, mapping a network failure or refusal onto what the log says. */
async function call(url: string, init: RequestInit): Promise<{ res: Response } | { fail: Extract<Fetched, { ok: false }> }> {
  try {
    return { res: await fetch(url, { ...init, signal: AbortSignal.timeout(120_000), cache: "no-store" }) };
  } catch (err) {
    // undici's own message is just "fetch failed"; the reason is its cause.
    const cause = err instanceof Error && err.cause instanceof Error ? err.cause.message : null;
    return { fail: { ok: false, error: "unreachable", detail: cause ?? (err instanceof Error ? err.message : undefined) } };
  }
}

/** The report's entries, or why there are none. */
async function readReport(cfg: Config): Promise<Fetched> {
  const token = await call(cfg.tokenUrl, {
    method: "POST",
    headers: {
      Authorization: workdayBasicAuthorization(cfg.clientId, cfg.clientSecret),
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: cfg.refreshToken }),
  });
  if ("fail" in token) return token.fail;
  if (token.res.status === 400 || token.res.status === 401 || token.res.status === 403) {
    return { ok: false, error: "rejected", detail: `Workday answered ${token.res.status}` };
  }
  if (!token.res.ok) return { ok: false, error: "bad_response", detail: `Workday's token endpoint answered ${token.res.status}` };
  const granted = (await token.res.json().catch(() => null)) as { access_token?: unknown } | null;
  if (!granted || typeof granted.access_token !== "string" || !granted.access_token) {
    return { ok: false, error: "bad_response", detail: "Workday's token answer had no access token" };
  }

  const report = await call(cfg.reportUrl, {
    headers: { Authorization: `Bearer ${granted.access_token}`, Accept: "application/json" },
  });
  if ("fail" in report) return report.fail;
  if (report.res.status === 401 || report.res.status === 403) {
    return { ok: false, error: "rejected", detail: `Workday answered ${report.res.status}` };
  }
  if (!report.res.ok) {
    const text = await report.res.text().catch(() => "");
    return { ok: false, error: "bad_response", detail: `Workday answered ${report.res.status} ${text.slice(0, 200)}` };
  }
  const json = (await report.res.json().catch(() => null)) as { Report_Entry?: unknown } | null;
  if (!json || !Array.isArray(json.Report_Entry)) {
    return { ok: false, error: "bad_response", detail: "Workday's answer had no Report_Entry list" };
  }
  return { ok: true, entries: json.Report_Entry };
}

/** Marks runs that have said `running` for too long as cut off. */
async function closeStaleRuns(): Promise<void> {
  await db
    .update(workdaySyncRuns)
    .set({ status: "failed", error: "Did not finish — the server stopped mid-sync." })
    .where(and(eq(workdaySyncRuns.status, "running"), lt(workdaySyncRuns.startedAt, new Date(Date.now() - STALE_MS))));
}

/** Opens a run, or null if one is already running — the partial unique index allows one. */
async function startRun(trigger: HibobSyncTrigger, actorId: string | null): Promise<string | null> {
  await closeStaleRuns();
  const [run] = await db
    .insert(workdaySyncRuns)
    .values({ trigger, triggeredBy: actorId })
    .onConflictDoNothing()
    .returning({ id: workdaySyncRuns.id });
  return run?.id ?? null;
}

async function failRun(runId: string, error: WorkdayError, detail?: string): Promise<void> {
  await db
    .update(workdaySyncRuns)
    .set({
      status: "failed",
      finishedAt: new Date(),
      error: detail && error !== "not_configured" ? `${LOGGED[error]} ${detail}` : LOGGED[error],
    })
    .where(eq(workdaySyncRuns.id, runId));
}

const BATCH = 500;

export type WorkdaySyncResult =
  { ok: true; runId: string; count: number; skipped: number } | { ok: false; runId: string | null; error: WorkdayError; detail?: string };

/**
 * Brings every stored worker up to date with the report, in place, logging the
 * run. Someone it no longer lists is marked inactive rather than removed.
 * `actorId` is whoever pressed the button, or null for the schedule.
 */
export async function syncWorkdayEmployees(trigger: HibobSyncTrigger, actorId: string | null): Promise<WorkdaySyncResult> {
  const runId = await startRun(trigger, actorId);
  if (!runId) return { ok: false, runId: null, error: "already_running" };

  try {
    const cfg = config();
    if (!cfg) {
      await failRun(runId, "not_configured");
      return { ok: false, runId, error: "not_configured" };
    }

    const result = await readReport(cfg);
    if (!result.ok) {
      await failRun(runId, result.error, result.detail);
      return { ...result, runId };
    }

    const rows = result.entries.map(toWorkdayRow).filter((r) => r !== null);
    // An email is the key; a repeat would abort the whole insert.
    const unique = [...new Map(rows.map((r) => [r.email, r])).values()];
    const skipped = result.entries.length - unique.length;
    const importedAt = new Date();

    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('workday_employees'))`);
      for (let i = 0; i < unique.length; i += BATCH) {
        await tx
          .insert(workdayEmployees)
          .values(unique.slice(i, i + BATCH).map((r) => ({ ...r, importedAt, active: true })))
          .onConflictDoUpdate({
            target: workdayEmployees.email,
            set: {
              fullName: sql`excluded.full_name`,
              title: sql`excluded.title`,
              department: sql`excluded.department`,
              location: sql`excluded.location`,
              managerEmail: sql`excluded.manager_email`,
              startDate: sql`excluded.start_date`,
              activeEffectiveDate: sql`excluded.active_effective_date`,
              workerType: sql`excluded.worker_type`,
              employeeType: sql`excluded.employee_type`,
              managementChain: sql`excluded.management_chain`,
              raw: sql`excluded.raw`,
              importedAt: sql`excluded.imported_at`,
              active: sql`true`,
            },
          });
      }
      // Every row this sync wrote carries `importedAt` exactly; anyone else has left the report.
      await tx
        .update(workdayEmployees)
        .set({ active: false })
        .where(and(eq(workdayEmployees.active, true), ne(workdayEmployees.importedAt, importedAt)));
      await tx
        .update(workdaySyncRuns)
        .set({ status: "succeeded", finishedAt: new Date(), employeeCount: unique.length, skipped })
        .where(eq(workdaySyncRuns.id, runId));
    });

    return { ok: true, runId, count: unique.length, skipped };
  } catch (err) {
    // Anything else — the database, most likely — still ends the run, so the
    // log never shows a sync as running that is not.
    await db
      .update(workdaySyncRuns)
      .set({
        status: "failed",
        finishedAt: new Date(),
        error: err instanceof Error ? err.message.slice(0, 500) : "The sync failed.",
      })
      .where(eq(workdaySyncRuns.id, runId))
      .catch(() => {});
    throw err;
  }
}

export type WorkdaySyncRunSummary = {
  id: string;
  trigger: HibobSyncTrigger;
  triggeredBy: string | null;
  status: HibobSyncStatus;
  startedAt: Date;
  finishedAt: Date | null;
  employeeCount: number | null;
  skipped: number | null;
  error: string | null;
};

const SYNC_SORT_COLUMNS = {
  startedAt: workdaySyncRuns.startedAt,
  // The schedule sorts as "Schedule", among the people.
  triggeredBy: sql`lower(case when ${workdaySyncRuns.trigger} = 'schedule' then 'Schedule' else coalesce(nullif(${users.name}, ''), ${users.email}) end)`,
  status: workdaySyncRuns.status,
} as const;

/** One page of the sync log, newest first unless asked otherwise. */
export async function listWorkdaySyncRuns(query: ListQuery<WorkdaySyncSort>): Promise<Page<WorkdaySyncRunSummary>> {
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select({
      id: workdaySyncRuns.id,
      trigger: workdaySyncRuns.trigger,
      triggeredByName: users.name,
      triggeredByEmail: users.email,
      status: workdaySyncRuns.status,
      startedAt: workdaySyncRuns.startedAt,
      finishedAt: workdaySyncRuns.finishedAt,
      employeeCount: workdaySyncRuns.employeeCount,
      skipped: workdaySyncRuns.skipped,
      error: workdaySyncRuns.error,
    })
    .from(workdaySyncRuns)
    .leftJoin(users, eq(users.id, workdaySyncRuns.triggeredBy))
    .where(
      searchAny(query.q, [
        users.name,
        users.email,
        sql`${workdaySyncRuns.trigger}::text`,
        sql`${workdaySyncRuns.status}::text`,
        workdaySyncRuns.error,
      ]),
    )
    .orderBy(...orderFor(SYNC_SORT_COLUMNS[query.sort], query.dir, desc(workdaySyncRuns.startedAt), workdaySyncRuns.id))
    .limit(limit)
    .offset(offset);
  const staleBefore = Date.now() - STALE_MS;
  return toPage(
    rows.map(({ triggeredByName, triggeredByEmail, ...rest }) => ({
      ...rest,
      triggeredBy: triggeredByName ?? triggeredByEmail,
      ...(rest.status === "running" && rest.startedAt.getTime() < staleBefore
        ? { status: "failed" as const, error: "Did not finish — the server stopped mid-sync." }
        : {}),
    })),
    query.page,
  );
}

/** Whether a sync is running now: one marked running that has not gone stale. */
export async function workdaySyncInProgress(): Promise<boolean> {
  const [row] = await db
    .select({ id: workdaySyncRuns.id })
    .from(workdaySyncRuns)
    .where(and(eq(workdaySyncRuns.status, "running"), sql`${workdaySyncRuns.startedAt} >= ${new Date(Date.now() - STALE_MS)}`))
    .limit(1);
  return Boolean(row);
}

export type WorkdayEmployeeListing = Pick<
  typeof workdayEmployees.$inferSelect,
  | "email"
  | "fullName"
  | "title"
  | "department"
  | "location"
  | "managerEmail"
  | "startDate"
  | "activeEffectiveDate"
  | "workerType"
  | "employeeType"
>;

const EMPLOYEE_SORT_COLUMNS = {
  fullName: sql`lower(${workdayEmployees.fullName})`,
  email: workdayEmployees.email,
  title: sql`lower(${blankAsNull(workdayEmployees.title)})`,
  department: sql`lower(${blankAsNull(workdayEmployees.department)})`,
  location: sql`lower(${blankAsNull(workdayEmployees.location)})`,
  managerEmail: sql`lower(${blankAsNull(workdayEmployees.managerEmail)})`,
  workerType: sql`lower(${blankAsNull(workdayEmployees.workerType)})`,
  startDate: workdayEmployees.startDate,
  activeEffectiveDate: workdayEmployees.activeEffectiveDate,
} as const;

/** One page of the stored workers who are still in the report. */
export async function listWorkdayEmployees(query: ListQuery<WorkdayEmployeeSort>): Promise<Page<WorkdayEmployeeListing>> {
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select({
      email: workdayEmployees.email,
      fullName: workdayEmployees.fullName,
      title: workdayEmployees.title,
      department: workdayEmployees.department,
      location: workdayEmployees.location,
      managerEmail: workdayEmployees.managerEmail,
      startDate: workdayEmployees.startDate,
      activeEffectiveDate: workdayEmployees.activeEffectiveDate,
      workerType: workdayEmployees.workerType,
      employeeType: workdayEmployees.employeeType,
    })
    .from(workdayEmployees)
    .where(
      and(
        eq(workdayEmployees.active, true),
        searchAny(query.q, [
          workdayEmployees.fullName,
          workdayEmployees.email,
          workdayEmployees.title,
          workdayEmployees.department,
          workdayEmployees.location,
          workdayEmployees.managerEmail,
          workdayEmployees.workerType,
          workdayEmployees.employeeType,
        ]),
      ),
    )
    .orderBy(...orderFor(EMPLOYEE_SORT_COLUMNS[query.sort], query.dir, workdayEmployees.fullName, workdayEmployees.email))
    .limit(limit)
    .offset(offset);
  return toPage(rows, query.page);
}

/** How many workers are stored and still in the report, and when the sync that stored them ran. */
export async function workdayEmployeeSummary(): Promise<{ count: number; syncedAt: Date | null }> {
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      // A sync stamps every row with the same time.
      syncedAt: sql<string | null>`max(${workdayEmployees.importedAt})`,
    })
    .from(workdayEmployees)
    .where(eq(workdayEmployees.active, true));
  return { count: row?.count ?? 0, syncedAt: row?.syncedAt ? new Date(row.syncedAt) : null };
}
