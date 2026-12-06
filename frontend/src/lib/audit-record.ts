/**
 * Writing one row of the audit trail, apart from `audit.ts` so that code
 * outside a request (a timed job, say) can record what it did without
 * bringing in the sign-in code that reading the trail and `audited` need.
 * `audit.ts` re-exports both, so callers may import either.
 */

import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { auditEvents, type AuditOutcome, type AuditVia } from "@/db/schema";
import type { AuditActor } from "@/lib/audit-context";

export type AuditEntry = {
  /** The account that acted; null for the app itself or someone with no account. */
  actor: AuditActor | null;
  /** Shown in place of an account when `actor` is null: one of SYSTEM_ACTORS, say. */
  actorName?: string;
  via: AuditVia;
  action: string;
  summary: string;
  path?: string | null;
  target?: string | null;
  targetLabel?: string | null;
  status?: number | null;
  outcome: AuditOutcome;
  detail?: Record<string, unknown> | null;
  ip?: string | null;
};

/**
 * Writes one row. The actor's name and email are copied in (looked up in the
 * same statement when the caller did not have them) so the row still says
 * who it was after the account is deleted.
 */
export async function recordAudit(entry: AuditEntry): Promise<void> {
  const actorId = entry.actor?.id ?? null;
  try {
    await db.insert(auditEvents).values({
      actorId,
      actorName: entry.actor?.name ?? (actorId ? sql`(select name from users where id = ${actorId})` : (entry.actorName ?? null)),
      actorEmail: entry.actor?.email ?? (actorId ? sql`(select email from users where id = ${actorId})` : null),
      via: entry.via,
      action: entry.action,
      summary: entry.summary,
      path: entry.path ?? null,
      target: entry.target ?? null,
      targetLabel: entry.targetLabel ?? null,
      status: entry.status ?? null,
      outcome: entry.outcome,
      detail: entry.detail ?? null,
      ip: entry.ip ?? null,
    });
  } catch (err) {
    console.error(`audit: could not record ${entry.action}`, err);
  }
}
