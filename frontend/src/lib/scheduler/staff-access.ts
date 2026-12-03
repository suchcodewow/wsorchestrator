/**
 * What a bootcamp's Additional Staff may do.
 *
 * Someone on a bootcamp's Additional Staff (`additional_staff`) reads that
 * bootcamp's schedule whatever its status, and can lead or instruct its
 * sessions; at Edit they change everything of it but who is on its staff,
 * which stays a Training administrator's. While the bootcamp is active they
 * score its attendees on the eVals page. Every one of these
 * is read on every request, so taking someone off a bootcamp's staff, or the
 * bootcamp ending, takes effect on their next click.
 */

import "server-only";

import { and, eq, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { additionalStaff, bootcamps, type StaffLevel } from "@/db/schema";
import { canManageTrainingSettings, canUseTraining, type Access } from "@/lib/roles";

/** Whether `email` is on the active bootcamp's Additional Staff, at either level: what lets them score. */
export async function onActiveBootcampStaff(email: string | null | undefined): Promise<boolean> {
  if (!email) return false;
  const [row] = await db
    .select({ id: additionalStaff.id })
    .from(additionalStaff)
    .innerJoin(bootcamps, eq(bootcamps.id, additionalStaff.bootcampId))
    .where(and(eq(bootcamps.status, "active"), eq(additionalStaff.email, sql`lower(${email})`)))
    .limit(1);
  return Boolean(row);
}

/** The most `email` may do on any bootcamp's Additional Staff, whatever its status; null when on none. */
export async function bootcampStaffNow(email: string | null | undefined): Promise<StaffLevel | null> {
  if (!email) return null;
  const [row] = await db
    .select({ level: sql<StaffLevel>`${additionalStaff.level}` })
    .from(additionalStaff)
    .where(and(isNotNull(additionalStaff.bootcampId), eq(additionalStaff.email, sql`lower(${email})`)))
    .orderBy(sql`${additionalStaff.level} = 'edit' desc`)
    .limit(1);
  return row?.level ?? null;
}

type Viewer = { access: Access; email: string | null };

/** The caller's level on bootcamp `id`'s Additional Staff, or null; null too for an id that is not one. */
export async function staffLevelOn(viewer: Viewer, id: string): Promise<StaffLevel | null> {
  if (!viewer.email || viewer.access.bootcampStaff === null) return null;
  const uuid = z.string().uuid().safeParse(id);
  if (!uuid.success) return null;
  const [row] = await db
    .select({ level: sql<StaffLevel>`${additionalStaff.level}` })
    .from(additionalStaff)
    .where(and(eq(additionalStaff.bootcampId, uuid.data), eq(additionalStaff.email, viewer.email.toLowerCase())))
    .limit(1);
  return row?.level ?? null;
}

/**
 * Whether the caller may read bootcamp `id` in the Scheduler: anyone with a
 * Training role any of them, and someone on a bootcamp's Additional Staff only
 * that one. False for anyone else, and for an id that names no bootcamp of
 * theirs, so a route can ask before it has parsed the id.
 */
export async function mayReadBootcamp(viewer: Viewer, id: string): Promise<boolean> {
  if (canUseTraining(viewer.access)) return true;
  return (await staffLevelOn(viewer, id)) !== null;
}

/**
 * Whether the caller may change bootcamp `id`'s schedule, checklist, surveys,
 * superlatives and details: a Training administrator, or someone at Edit on
 * its Additional Staff. Its staff, and deleting it, stay the administrator's.
 */
export async function mayEditBootcamp(viewer: Viewer, id: string): Promise<boolean> {
  if (canManageTrainingSettings(viewer.access)) return true;
  return (await staffLevelOn(viewer, id)) === "edit";
}
