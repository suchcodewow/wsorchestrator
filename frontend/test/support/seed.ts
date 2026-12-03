/**
 * Test users, sessions and events for one suite. Every id starts with
 * `TEST_PREFIX` plus the suite's scope, which is all cleanup ever deletes.
 */

import { randomBytes } from "node:crypto";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { db, pool } from "@/db";
import {
  additionalStaff,
  bootcamps,
  employees,
  events,
  irisParticipants,
  evalsAssessmentCriteria,
  evalsAssessments,
  evalsSubmissions,
  sessions,
  users,
  workshopRuns,
} from "@/db/schema";
import type { EventAccessLevel, StaffLevel } from "@/db/schema";
import type { Access } from "@/lib/roles";
import { TEST_EMAIL_DOMAIN, TEST_PREFIX, assertScratchDatabase, deleteTestRows } from "./db";

export type TestUser = { id: string; email: string; access: Access };

/**
 * The active bootcamp, made (and owned by `userId`, so cleanup finds it) if
 * there is none. One already there is someone else's, and is left alone.
 */
async function activeBootcampFor(userId: string): Promise<string> {
  const [active] = await db.select({ id: bootcamps.id }).from(bootcamps).where(eq(bootcamps.status, "active"));
  if (active) return active.id;
  const [made] = await db
    .insert(bootcamps)
    .values({ startDate: "2026-11-02", btcDays: 4, intDays: 3, status: "active", createdBy: userId })
    .returning({ id: bootcamps.id });
  return made!.id;
}

export function testScope(name: string) {
  const scope = `${name}_`;

  /**
   * A user holding `access`; calling it again with the same key resets them.
   * `judging` is not stored on the user, so a judge is made one on the active
   * bootcamp, which is made too if there is none.
   */
  async function createUser(key: string, access: Access, email?: string): Promise<TestUser> {
    const id = `${TEST_PREFIX}${scope}${key}`;
    const address = email ?? `${scope}${key}@${TEST_EMAIL_DOMAIN}`.toLowerCase();
    const roles = {
      workshopRole: access.workshop,
      trainingRole: access.training,
      assessmentsRole: access.assessments,
      eventsRole: access.events,
      isPlatformAdmin: access.platform,
    };
    await db
      .insert(users)
      .values({ id, email: address, name: key, ...roles })
      .onConflictDoUpdate({ target: users.id, set: { email: address, ...roles } });
    if (access.activeBootcampStaff) {
      const bootcampId = await activeBootcampFor(id);
      // A judge must be at Harness, so they are on the employee list too.
      await db
        .insert(employees)
        .values({ id: `${id}_judge`, email: address, fullName: key, raw: {} })
        .onConflictDoUpdate({ target: employees.id, set: { email: address, active: true } });
      await db.insert(additionalStaff).values({ bootcampId, email: address }).onConflictDoNothing();
    } else {
      await db.delete(additionalStaff).where(and(isNotNull(additionalStaff.bootcampId), eq(additionalStaff.email, address)));
      await db.delete(employees).where(eq(employees.id, `${id}_judge`));
    }
    // Nor is taking the Diagnostic: a Participant is added by hand, by address.
    if (access.participating) {
      await db.insert(irisParticipants).values({ email: address }).onConflictDoNothing();
    } else {
      await db.delete(irisParticipants).where(eq(irisParticipants.email, address));
    }
    // Nor is being named on an event: they are put on one of their own, at their level.
    await db.delete(additionalStaff).where(and(isNotNull(additionalStaff.eventId), eq(additionalStaff.email, address)));
    if (access.eventStaff) {
      const [event] = await db
        .insert(events)
        .values({ name: `${key}'s event`, startDate: "2026-12-01", createdBy: id })
        .returning({ id: events.id });
      await db.insert(additionalStaff).values({ eventId: event!.id, email: address, level: access.eventStaff });
    }
    // Managing people isn't stored on the user either: HiBob decides it, so a
    // manager is given one employee who reports to them.
    const reportId = `${id}_report`;
    if (access.manager) {
      await db
        .insert(employees)
        .values({ id: reportId, email: `${reportId}@${TEST_EMAIL_DOMAIN}`, fullName: `${key} report`, reportsToEmail: address, raw: {} })
        .onConflictDoUpdate({ target: employees.id, set: { reportsToEmail: address } });
    } else {
      await db.delete(employees).where(eq(employees.id, reportId));
    }
    return { id, email: address, access };
  }

  /** Someone on the employee list, with or without an account; the id carries the scope. */
  async function createEmployee(key: string, email?: string): Promise<string> {
    const id = `${TEST_PREFIX}${scope}${key}_employee`;
    const address = (email ?? `${id}@${TEST_EMAIL_DOMAIN}`).toLowerCase();
    await db
      .insert(employees)
      .values({ id, email: address, fullName: `${key} employee`, raw: {} })
      .onConflictDoUpdate({ target: employees.id, set: { email: address } });
    return address;
  }

  /**
   * `email` attended the `stage` class held on `day`, scoring `score`: a
   * submission at a complete bootcamp of that day whose class is released,
   * which is all attendance is. The bootcamp and assessment are made by
   * `userId`, so cleanup finds them; calling it again for the same class
   * sets the score. Returns the submission's id.
   */
  async function createAttendance(
    userId: string,
    email: string,
    stage: "bootcamp" | "intermediate",
    day: string,
    score = 3,
  ): Promise<string> {
    const released =
      stage === "bootcamp" ? { btcReleasedAt: new Date(), btcReleasedBy: userId } : { intReleasedAt: new Date(), intReleasedBy: userId };
    let [bootcamp] = await db
      .select({ id: bootcamps.id })
      .from(bootcamps)
      .where(and(eq(bootcamps.createdBy, userId), eq(bootcamps.startDate, day), eq(bootcamps.status, "complete")));
    if (bootcamp) await db.update(bootcamps).set(released).where(eq(bootcamps.id, bootcamp.id));
    else
      [bootcamp] = await db
        .insert(bootcamps)
        .values({ startDate: day, btcDays: 4, intDays: 3, status: "complete", createdBy: userId, ...released })
        .returning({ id: bootcamps.id });
    const name = `${stage} attendance`;
    let [assessment] = await db
      .select({ id: evalsAssessments.id })
      .from(evalsAssessments)
      .where(and(eq(evalsAssessments.createdBy, userId), eq(evalsAssessments.name, name)));
    if (!assessment)
      [assessment] = await db
        .insert(evalsAssessments)
        .values({ name, stage, audience: "both", active: false, createdBy: userId })
        .returning({ id: evalsAssessments.id });
    const [row] = await db
      .insert(evalsSubmissions)
      .values({
        bootcampId: bootcamp!.id,
        assessmentId: assessment!.id,
        attendeeEmail: email.toLowerCase(),
        assessmentName: name,
        averageScore: score,
        ownerId: userId,
      })
      .onConflictDoUpdate({
        target: [evalsSubmissions.bootcampId, evalsSubmissions.assessmentId, evalsSubmissions.attendeeEmail],
        set: { averageScore: score },
      })
      .returning({ id: evalsSubmissions.id });
    return row!.id;
  }

  /**
   * Someone who attended a past bootcamp but whom HiBob does not send: an
   * inactive employee row, as kept for someone who left, with a BTC class on
   * 2026-03-02 made by `userId`. The id and email carry the scope, so cleanup
   * finds it; returns the id.
   */
  async function createAlumnus(userId: string, key: string): Promise<string> {
    const id = `${TEST_PREFIX}${scope}${key}`;
    const email = `${id}@${TEST_EMAIL_DOMAIN}`.toLowerCase();
    await db.insert(employees).values({ id, email, fullName: "", raw: {}, active: false }).onConflictDoNothing();
    await createAttendance(userId, email, "bootcamp", "2026-03-02", 3.3);
    return id;
  }

  /** An active bootcamp assessment with one criterion, made by `userId` so cleanup finds it. */
  async function createAssessment(userId: string, name: string): Promise<string> {
    const [row] = await db
      .insert(evalsAssessments)
      .values({ name, stage: "bootcamp", audience: "both", active: true, createdBy: userId })
      .returning({ id: evalsAssessments.id });
    await db.insert(evalsAssessmentCriteria).values({ assessmentId: row!.id, position: 0, name: "Demo" });
    return row!.id;
  }

  /** The active bootcamp, made by `userId` if there is none. */
  const activeBootcamp = (userId: string) => activeBootcampFor(userId);

  const clear = () => deleteTestRows((sql, params) => pool.query(sql, params), scope);

  return {
    createUser,
    createEmployee,
    createAttendance,
    createAlumnus,
    createAssessment,
    activeBootcamp,
    /** Refuses anything but a scratch database, then clears what a previous run left. */
    async setUp() {
      await assertScratchDatabase(process.env.DATABASE_URL);
      await clear();
    },
    async tearDown() {
      await clear();
      await pool.end();
    },
  };
}

/** A signed-in browser session for `userId`; the value goes in the session cookie. */
export async function createSession(userId: string): Promise<string> {
  const sessionToken = `${TEST_PREFIX}${randomBytes(24).toString("hex")}`;
  await db.insert(sessions).values({
    sessionToken,
    userId,
    expires: new Date(Date.now() + 24 * 60 * 60 * 1000),
  });
  return sessionToken;
}

/** An event owned by `userId`, a month out and `scheduled`, so nothing builds it. */
export async function createRun(userId: string, name: string): Promise<string> {
  const slug = `${TEST_PREFIX}${randomBytes(4).toString("hex")}`;
  const [row] = await db
    .insert(workshopRuns)
    .values({
      userId,
      name,
      slug,
      userCount: 1,
      statePrefix: `test/${slug}`,
      scheduledStart: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    })
    .returning({ id: workshopRuns.id });
  return row!.id;
}

/** What `id` holds now: their stored roles, whether they judge the active bootcamp, whether anyone reports to them, and whether they were added as a Diagnostic Participant. */
export async function readRoles(id: string) {
  const [row] = await db
    .select({
      workshop: users.workshopRole,
      training: users.trainingRole,
      assessments: users.assessmentsRole,
      events: users.eventsRole,
      platform: users.isPlatformAdmin,
      // Spelled out: Drizzle leaves the table off a column in a one-table query.
      activeBootcampStaff: sql<boolean>`exists (
        select 1 from ${additionalStaff} j join ${bootcamps} b on b.id = j.bootcamp_id
        where j.email = ${users}.email and b.status = 'active'
      )`,
      bootcampStaff: sql<StaffLevel | null>`(select j.level from ${additionalStaff} j where j.bootcamp_id is not null and j.email = lower(${users}.email)
        order by j.level = 'edit' desc limit 1)`,
      manager: sql<boolean>`exists (select 1 from ${employees} e where e.reports_to_email = lower(${users}.email))`,
      participating: sql<boolean>`exists (select 1 from ${irisParticipants} p where p.email = lower(${users}.email))`,
      eventStaff: sql<EventAccessLevel | null>`(select a.level from ${additionalStaff} a where a.event_id is not null and a.email = lower(${users}.email)
        order by array_position(array['view', 'edit', 'admin'], a.level) desc limit 1)`,
    })
    .from(users)
    .where(eq(users.id, id));
  return row ?? null;
}
