/**
 * Taking access from people who have left the company.
 *
 * The HiBob sync marks anyone it stops receiving `employees.active = false`
 * and keeps their row, so bootcamp and intermediate scores, assessments,
 * history and reporting stay as they were. Nothing else changed for them, so
 * they kept their roles, sessions and tokens, and stayed on lists such as
 * Meeting Facilitators, where Zoom then refused to make a meeting with them as
 * a host. This takes that access away, and only that.
 *
 * Someone is a leaver once HiBob has not sent them for `LEAVER_GRACE_DAYS`: a
 * HiBob run that drops people by mistake brings them back on the next good
 * run, which renews `imported_at`, long before anyone is cut off. A row the
 * old bootcamp history added (HiBob never sent it, so `raw` is empty) is not
 * a leaver. Running it again finds nothing more to do.
 */

import "server-only";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { additionalStaff, apiTokens, employees, EVALS_SETTINGS_KEYS, evalsSettings, eventTrackLeaders, sessions, users } from "@/db/schema";
import { recordAudit } from "@/lib/audit-record";

export const LEAVER_GRACE_DAYS = 2;

export type LeaverCleanup = {
  /** Leavers who lost a role or the platform administrator flag. */
  rolesRemoved: string[];
  sessionsEnded: number;
  tokensRevoked: number;
  /** Removed from Meeting Facilitators. */
  facilitatorsRemoved: string[];
  staffRemoved: number;
  trackLeadersRemoved: number;
};

/** Lowercased emails of people HiBob sent once and has not sent since the grace period began. */
export async function leaverEmails(now: Date = new Date()): Promise<string[]> {
  const before = new Date(now.getTime() - LEAVER_GRACE_DAYS * 24 * 60 * 60 * 1000);
  const rows = await db
    .select({ email: employees.email })
    .from(employees)
    .where(
      and(
        eq(employees.active, false),
        sql`${employees.raw} <> '{}'::jsonb`,
        sql`${employees.importedAt} < ${before}`,
        // Where one email has two rows, the active one decides.
        sql`not exists (select 1 from ${employees} a where a.email = ${employees.email} and a.active)`,
      ),
    )
    .limit(10_000);
  return [...new Set(rows.map((r) => r.email.trim().toLowerCase()))];
}

export async function removeLeaverAccess(now: Date = new Date()): Promise<LeaverCleanup> {
  const done: LeaverCleanup = {
    rolesRemoved: [],
    sessionsEnded: 0,
    tokensRevoked: 0,
    facilitatorsRemoved: [],
    staffRemoved: 0,
    trackLeadersRemoved: 0,
  };
  const gone = await leaverEmails(now);
  if (gone.length === 0) return done;

  const held = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(inArray(sql`lower(${users.email})`, gone))
    .limit(10_000);
  const userIds = held.map((u) => u.id);

  await db.transaction(async (tx) => {
    if (userIds.length > 0) {
      const stripped = await tx
        .update(users)
        .set({ workshopRole: "none", trainingRole: null, assessmentsRole: null, eventsRole: null, irisRole: null, isPlatformAdmin: false })
        .where(
          and(
            inArray(users.id, userIds),
            sql`(${users.workshopRole} <> 'none' or ${users.trainingRole} is not null or ${users.assessmentsRole} is not null
              or ${users.eventsRole} is not null or ${users.irisRole} is not null or ${users.isPlatformAdmin})`,
          ),
        )
        .returning({ email: users.email });
      done.rolesRemoved = stripped.map((u) => u.email ?? "").filter(Boolean);
      done.sessionsEnded = (
        await tx.delete(sessions).where(inArray(sessions.userId, userIds)).returning({ t: sessions.sessionToken })
      ).length;
      done.tokensRevoked = (
        await tx
          .update(apiTokens)
          .set({ revokedAt: now })
          .where(and(inArray(apiTokens.userId, userIds), isNull(apiTokens.revokedAt)))
          .returning({ id: apiTokens.id })
      ).length;
    }

    // Lists keyed by email: Additional Staff and an event track's leaders.
    done.staffRemoved = (
      await tx.delete(additionalStaff).where(inArray(additionalStaff.email, gone)).returning({ id: additionalStaff.id })
    ).length;
    done.trackLeadersRemoved = (
      await tx.delete(eventTrackLeaders).where(inArray(eventTrackLeaders.email, gone)).returning({ email: eventTrackLeaders.email })
    ).length;

    // Meeting Facilitators is a JSON list in a setting, so it is rewritten whole.
    const [row] = await tx
      .select({ value: evalsSettings.value })
      .from(evalsSettings)
      .where(eq(evalsSettings.key, EVALS_SETTINGS_KEYS.meetingFacilitators));
    if (row) {
      let list: unknown;
      try {
        list = JSON.parse(row.value);
      } catch {
        list = null;
      }
      if (Array.isArray(list)) {
        const leaving = new Set(gone);
        const kept = list.filter((a) => !(a && typeof a.email === "string" && leaving.has(a.email.trim().toLowerCase())));
        if (kept.length !== list.length) {
          done.facilitatorsRemoved = list.filter((a) => !kept.includes(a)).map((a) => String(a.email).trim().toLowerCase());
          await tx
            .update(evalsSettings)
            .set({ value: JSON.stringify(kept), updatedBy: null, updatedAt: now })
            .where(eq(evalsSettings.key, EVALS_SETTINGS_KEYS.meetingFacilitators));
        }
      }
    }
  });

  const changed =
    done.rolesRemoved.length +
    done.sessionsEnded +
    done.tokensRevoked +
    done.facilitatorsRemoved.length +
    done.staffRemoved +
    done.trackLeadersRemoved;
  if (changed > 0) {
    await recordAudit({
      actor: null,
      // SYSTEM_ACTORS.system, which lives beside the sign-in code this file stays clear of.
      actorName: "System",
      via: "system",
      action: "hibob.leavers.remove-access",
      summary: `Took access from people HiBob no longer sends: ${done.rolesRemoved.length} lost roles, ${done.sessionsEnded} sessions ended, ${done.tokensRevoked} tokens revoked, ${done.facilitatorsRemoved.length} removed as facilitators, ${done.staffRemoved + done.trackLeadersRemoved} removed from staff and leader lists.`,
      outcome: "succeeded",
      detail: { ...done },
    });
  }
  return done;
}
