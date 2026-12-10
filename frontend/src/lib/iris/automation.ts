/**
 * Which Mindtickle modules a Diagnostic placement assigns, as set on
 * Diagnostic Settings → Automation: per subject, track and level. This is the
 * mapping only; nothing here assigns anyone.
 *
 * The picker's choices come from Mindtickle (`lib/canary-wire/mindtickle.ts`),
 * which takes a minute-budget of calls to list, so the answer is kept for a
 * few minutes. Modules at version 0 have never been published, so they are
 * left out; Mindtickle's list says nothing else about a module's state.
 */

import "server-only";

import { and, asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { irisAutomationModules, type IrisAutomationModule } from "@/db/schema";
import { Mindtickle, MindtickleError, mindtickleConfig } from "@/lib/canary-wire/mindtickle";
import { MAX_MODULES_PER_CELL, type MindtickleModuleOption } from "@/lib/iris/automation-values";
import type { SubjectKey, Track } from "@/lib/iris/subjects";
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
