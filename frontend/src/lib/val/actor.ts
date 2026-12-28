/**
 * Who wrote to Val: the app account a Slack user is, matched by the email
 * HiBob or Slack has for them, with the access a sign-in would give it
 * (`lib/access.ts`), so Val answers only what they could see in the app. An
 * employee who has never signed in is taken as their first visit would be.
 */

import "server-only";

import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { employees, users } from "@/db/schema";
import { accessOf } from "@/lib/access";
import { isEmailAllowed } from "@/lib/allowed-domains";
import { NO_ACCOUNT_PREFIX } from "@/lib/impersonation";
import { canManageTrainingSettings, type Access } from "@/lib/roles";
import { SlackError, type SlackClient } from "@/lib/slack";

export type ValActor = {
  /** Their account's id, or a stand-in no row has when `hasAccount` is false: never store that one. */
  id: string;
  hasAccount: boolean;
  email: string;
  name: string | null;
  access: Access;
  canSetTracks: boolean;
};

/** The app account a Slack user is, or the employee with none yet; null for anyone else. */
export async function actorOf(slack: SlackClient, slackUserId: string): Promise<ValActor | null> {
  const [known] = await db.select({ email: employees.email }).from(employees).where(eq(employees.slackUserId, slackUserId)).limit(1);
  let email: string | null = known?.email ?? null;
  if (!email) {
    try {
      const { user } = await slack.call<{ user: { profile?: { email?: string } } }>("users.info", { user: slackUserId });
      email = user.profile?.email ?? null;
    } catch (err) {
      if (!(err instanceof SlackError)) throw err;
    }
  }
  if (!email) return null;
  const [account] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      workshopRole: users.workshopRole,
      trainingRole: users.trainingRole,
      assessmentsRole: users.assessmentsRole,
      eventsRole: users.eventsRole,
      isPlatformAdmin: users.isPlatformAdmin,
    })
    .from(users)
    .where(sql`lower(${users.email}) = ${email.trim().toLowerCase()}`)
    .limit(1);
  if (!account) return employeeActor(email);
  const address = account.email ?? email;
  const access = await accessOf(account, address);
  return { id: account.id, hasAccount: true, email: address, name: account.name, access, canSetTracks: canManageTrainingSettings(access) };
}

/** An active employee who has never signed in, with the access a new account has; null if they could not sign in. */
async function employeeActor(email: string): Promise<ValActor | null> {
  const [employee] = await db
    .select({ id: employees.id, email: employees.email, name: employees.fullName })
    .from(employees)
    .where(and(eq(employees.email, email.trim().toLowerCase()), eq(employees.active, true)))
    .limit(1);
  if (!employee || !(await isEmailAllowed(employee.email))) return null;
  return {
    id: `${NO_ACCOUNT_PREFIX}${employee.id}`,
    hasAccount: false,
    email: employee.email,
    name: employee.name,
    access: await accessOf({}, employee.email),
    canSetTracks: false,
  };
}
