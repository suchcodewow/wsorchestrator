/**
 * Which Mindtickle modules a Diagnostic placement assigns, as set on
 * Diagnostic Settings → Automation: per subject, track and level.
 *
 * With a subject's switch on, finishing its test assigns that placement's modules
 * (`assignForPlacement`); the switch is off until an administrator turns it on.
 *
 * The picker's choices come from Mindtickle (`lib/canary-wire/mindtickle.ts`),
 * which takes a minute-budget of calls to list, so the answer is kept for a
 * few minutes. Modules at version 0 have never been published, so they are
 * left out; Mindtickle's list says nothing else about a module's state.
 */

import "server-only";

import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { IRIS_SETTINGS_KEYS, irisAutomationModules, irisSettings, users, type IrisAutomationModule } from "@/db/schema";
import { recordAudit } from "@/lib/audit-record";
import { trackOf } from "@/lib/iris/attempts";
import { Mindtickle, MindtickleError, mindtickleConfig } from "@/lib/canary-wire/mindtickle";
import { MAX_MODULES_PER_CELL, type MindtickleModuleOption } from "@/lib/iris/automation-values";
import { SUBJECTS, type SubjectKey, type Track } from "@/lib/iris/subjects";
import type { Level } from "@/lib/iris/engine";

const CACHE_MS = 5 * 60_000;
let cached: { at: number; modules: MindtickleModuleOption[] } | null = null;
let inFlight: Promise<MindtickleModuleOption[]> | null = null;

async function fetchModules(): Promise<MindtickleModuleOption[]> {
  const config = mindtickleConfig();
  if (!config) throw new MindtickleError("Mindtickle is not configured: MT_API_KEY or MT_SECRET_KEY is unset.");
  const mt = new Mindtickle(config);
  const seen = new Set<string>();
  const out: MindtickleModuleOption[] = [];
  for (const series of await mt.listSeries()) {
    const seriesId = String(series.id);
    for (const m of await mt.listSeriesModules(seriesId)) {
      const moduleId = String(m.id);
      // One module can sit in several series; the first is the one it is assigned through.
      if (Number(m.version) < 1 || seen.has(moduleId)) continue;
      seen.add(moduleId);
      out.push({
        seriesId,
        seriesName: String(series.name ?? ""),
        moduleId,
        moduleName: String(m.name ?? ""),
        moduleType: String(m.moduleType ?? ""),
      });
    }
  }
  return out.sort((a, b) => a.moduleName.localeCompare(b.moduleName));
}

/** Every published module on Mindtickle, by name, once per series it first appears in. */
export async function listMindtickleModules(): Promise<MindtickleModuleOption[]> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.modules;
  inFlight ??= fetchModules()
    .then((modules) => {
      cached = { at: Date.now(), modules };
      return modules;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** One subject's mapping. At most ten per cell across nine cells, so never more than 100 rows. */
export async function listAutomation(subject: SubjectKey): Promise<IrisAutomationModule[]> {
  return db
    .select()
    .from(irisAutomationModules)
    .where(eq(irisAutomationModules.subject, subject))
    .orderBy(asc(irisAutomationModules.addedAt), asc(irisAutomationModules.id))
    .limit(100);
}

export type AddResult =
  | { ok: true; row: IrisAutomationModule }
  | { ok: false; error: "not_configured" | "mindtickle_error" | "unknown_module" | "cell_full" | "already_added"; detail?: string };

/** Adds a module to a cell, checking it against Mindtickle's list and taking its names from there. */
export async function addAutomationModule(
  actorId: string,
  cell: { subject: SubjectKey; track: Track; level: Level },
  ids: { seriesId: string; moduleId: string },
): Promise<AddResult> {
  if (!mindtickleConfig()) return { ok: false, error: "not_configured" };
  let modules: MindtickleModuleOption[];
  try {
    modules = await listMindtickleModules();
  } catch (err) {
    return { ok: false, error: "mindtickle_error", detail: err instanceof MindtickleError ? err.message : undefined };
  }
  const found = modules.find((m) => m.moduleId === ids.moduleId && m.seriesId === ids.seriesId);
  if (!found) return { ok: false, error: "unknown_module" };

  const where = and(
    eq(irisAutomationModules.subject, cell.subject),
    eq(irisAutomationModules.track, cell.track),
    eq(irisAutomationModules.level, cell.level),
  );
  const [row] = await db.transaction(async (tx) => {
    const there = await tx.select({ id: irisAutomationModules.id }).from(irisAutomationModules).where(where).limit(MAX_MODULES_PER_CELL);
    if (there.length >= MAX_MODULES_PER_CELL) return [];
    return tx
      .insert(irisAutomationModules)
      .values({
        ...cell,
        seriesId: found.seriesId,
        moduleId: found.moduleId,
        seriesName: found.seriesName,
        moduleName: found.moduleName,
        addedBy: actorId,
      })
      .onConflictDoNothing()
      .returning();
  });
  if (row) return { ok: true, row };
  const [exists] = await db
    .select({ id: irisAutomationModules.id })
    .from(irisAutomationModules)
    .where(and(where, eq(irisAutomationModules.moduleId, found.moduleId), eq(irisAutomationModules.seriesId, found.seriesId)))
    .limit(1);
  return { ok: false, error: exists ? "already_added" : "cell_full" };
}

export async function getAutomationModule(id: string): Promise<IrisAutomationModule | null> {
  const [row] = await db.select().from(irisAutomationModules).where(eq(irisAutomationModules.id, id)).limit(1);
  return row ?? null;
}

export async function removeAutomationModule(id: string): Promise<void> {
  await db.delete(irisAutomationModules).where(eq(irisAutomationModules.id, id));
}

const enabledKey = (subject: SubjectKey) => `${IRIS_SETTINGS_KEYS.automationEnabledPrefix}${subject}`;

/** Whether a subject's switch is on; off until set. */
export async function automationEnabled(subject: SubjectKey): Promise<boolean> {
  const [row] = await db
    .select({ value: irisSettings.value })
    .from(irisSettings)
    .where(eq(irisSettings.key, enabledKey(subject)));
  return row?.value === "true";
}

export async function setAutomationEnabled(actorId: string, subject: SubjectKey, enabled: boolean): Promise<void> {
  const value = enabled ? "true" : "false";
  await db
    .insert(irisSettings)
    .values({ key: enabledKey(subject), value, updatedBy: actorId })
    .onConflictDoUpdate({ target: irisSettings.key, set: { value, updatedBy: actorId, updatedAt: new Date() } });
}

/**
 * Assigns someone the modules for the level a test just placed them at, if
 * the test's subject has its switch on. It never throws: finishing a test must not fail
 * because Mindtickle did, so every outcome is written to the audit trail
 * instead, one entry per test. Test accounts and previews are never assigned.
 * Assigning only adds; nothing is taken away, and a retake adds what its own
 * level lists. Mindtickle matches the person by work email.
 */
export async function assignForPlacement(userId: string, subject: SubjectKey, level: Level): Promise<void> {
  try {
    const [person] = await db
      .select({ email: users.email, name: users.name, test: users.isTestAccount })
      .from(users)
      .where(eq(users.id, userId));
    if (!person?.email || person.test) return;
    if (!(await automationEnabled(subject))) return;
    const track = await trackOf(userId);
    if (!track) return;
    const rows = await db
      .select()
      .from(irisAutomationModules)
      .where(
        and(eq(irisAutomationModules.subject, subject), eq(irisAutomationModules.track, track), eq(irisAutomationModules.level, level)),
      )
      .orderBy(asc(irisAutomationModules.addedAt))
      .limit(MAX_MODULES_PER_CELL);
    if (!rows.length) return;

    const outcomes: { module: string; ok: boolean; error?: string }[] = [];
    const config = mindtickleConfig();
    const mt = config ? new Mindtickle(config) : null;
    for (const row of rows) {
      try {
        if (!mt) throw new MindtickleError("Mindtickle is not configured.");
        await mt.assignModule(row.seriesId, row.moduleId, [person.email]);
        outcomes.push({ module: row.moduleName, ok: true });
      } catch (err) {
        outcomes.push({ module: row.moduleName, ok: false, error: err instanceof Error ? err.message.slice(0, 300) : "failed" });
      }
    }
    const failed = outcomes.filter((o) => !o.ok).length;
    await recordAudit({
      actor: null,
      // SYSTEM_ACTORS.system, which lives beside the sign-in code this file stays clear of.
      actorName: "System",
      via: "system",
      action: "diagnostic.automation.assign",
      summary: `Assigned ${outcomes.length - failed} of ${outcomes.length} Mindtickle modules for ${SUBJECTS[subject].short} ${track} ${level}01.`,
      target: userId,
      targetLabel: person.name ? `${person.name} (${person.email})` : person.email,
      outcome: failed ? "failed" : "succeeded",
      detail: { subject, track, level, outcomes },
    });
  } catch (err) {
    console.error("diagnostic automation: could not assign modules", err);
  }
}
