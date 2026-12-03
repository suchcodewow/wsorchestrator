/** Auth.js configuration: Google sign-in, the session, and who is let in. */

import NextAuth, { type Session } from "next-auth";
import Google from "next-auth/providers/google";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { headers } from "next/headers";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  accounts,
  sessions,
  users,
  verificationTokens,
  type AssessmentsRole,
  type EventsRole,
  type WorkshopRole,
  type TrainingRole,
} from "@/db/schema";
import { effectiveAllowedDomains, isEmailAllowed } from "@/lib/allowed-domains";
import { isAddressReused } from "@/lib/account-linking";
import { recordAudit, requestIp } from "@/lib/audit";
import { googlePhotoChosen, syncGoogleProfile } from "@/lib/google-profile";
import { impersonationRefusal, impersonationTarget } from "@/lib/impersonation";
import { REQUEST_PATH_HEADER, returnPath } from "@/lib/request-path";
import { canImpersonate, type Access } from "@/lib/roles";
import { bootcampStaffNow, onActiveBootcampStaff } from "@/lib/scheduler/staff-access";
import { isManagerNow } from "@/lib/evals/managers";
import { isParticipantNow } from "@/lib/iris/participants";
import { eventStaffNow, isEventGuest } from "@/lib/events/access";
import { bootstrapAdminEmails, isBootstrapAdmin } from "@/lib/site-admins";

/** The bootstrap administrators in SITE_ADMIN_EMAILS are platform administrators. */
async function applyBootstrapAdmin(email: string | null | undefined) {
  if (!email || !isBootstrapAdmin(email)) return;

  await db
    .update(users)
    .set({ isPlatformAdmin: true })
    .where(and(eq(users.email, email), eq(users.isPlatformAdmin, false)));
}

type UserRow = {
  workshopRole?: WorkshopRole;
  trainingRole?: TrainingRole | null;
  assessmentsRole?: AssessmentsRole | null;
  eventsRole?: EventsRole | null;
  isPlatformAdmin?: boolean;
};

/** What a stored user may do; an empty row is an account that has none. */
async function accessOf(row: UserRow, email: string | null | undefined): Promise<Access> {
  return {
    workshop: row.workshopRole ?? "none",
    training: row.trainingRole ?? null,
    assessments: row.assessmentsRole ?? null,
    events: row.eventsRole ?? null,
    platform: row.isPlatformAdmin ?? false,
    activeBootcampStaff: await onActiveBootcampStaff(email),
    bootcampStaff: await bootcampStaffNow(email),
    manager: await isManagerNow(email),
    participating: await isParticipantNow(email),
    eventStaff: await eventStaffNow(email),
  };
}

export const { handlers, signIn, signOut, auth } = NextAuth({
  adapter: DrizzleAdapter(db, {
    usersTable: users,
    accountsTable: accounts,
    sessionsTable: sessions,
    verificationTokensTable: verificationTokens,
  }),
  session: { strategy: "database" },
  providers: [
    Google({
      clientId: process.env.AUTH_GOOGLE_ID,
      clientSecret: process.env.AUTH_GOOGLE_SECRET,
      // A platform administrator can add an employee before they first sign
      // in (`addUser` in src/lib/site-users.ts), so their account exists with
      // no Google account linked; this links it by address. Google verifies
      // the address, the signIn callback refuses an unverified one, and it is
      // the only provider, so an address can't be claimed any other way. The
      // callback also refuses linking to an account already linked to another
      // Google account (src/lib/account-linking.ts).
      allowDangerousEmailAccountLinking: true,
    }),
  ],
  pages: {
    signIn: "/signin",
    error: "/signin",
  },
  events: {
    async signIn({ user, account, profile, isNewUser }) {
      const photoChosen = await googlePhotoChosen(account?.access_token);
      await syncGoogleProfile(user.id, profile, photoChosen);
      await applyBootstrapAdmin(user.email);
      if (user.id) {
        await recordAudit({
          actor: { id: user.id, email: user.email ?? null, name: user.name ?? null },
          via: "session",
          action: "auth.sign-in",
          summary: isNewUser ? "Signed in for the first time, creating the account." : "Signed in with Google.",
          outcome: "succeeded",
          ip: await requestIp(),
        });
      }
    },
    async signOut(message) {
      const userId = "session" in message ? message.session?.userId : undefined;
      if (!userId) return;
      await recordAudit({
        actor: { id: userId, email: null },
        via: "session",
        action: "auth.sign-out",
        summary: "Signed out.",
        outcome: "succeeded",
        ip: await requestIp(),
      });
    },
  },
  callbacks: {
    async signIn({ user, account, profile }) {
      const email = user.email ?? profile?.email ?? null;
      const why =
        profile && profile.email_verified === false
          ? "unverified_email"
          : !(await isEmailAllowed(email)) && !(await isEventGuest(email))
            ? "domain_not_allowed"
            : account?.provider === "google" && (await isAddressReused(email, account.providerAccountId))
              ? "address_reused"
              : null;
      if (!why) return true;

      await recordAudit({
        actor: null,
        actorName: user.name ?? email ?? undefined,
        via: "anonymous",
        action: "auth.sign-in",
        summary: "Tried to sign in and was refused.",
        target: email,
        status: 403,
        outcome: "denied",
        detail: { error: why },
        ip: await requestIp(),
      });
      return false;
    },

    // What this returns is also what GET /api/auth/session hands to any script
    // on the page, so it is built from scratch: Auth.js passes in the whole
    // `sessions` row, session token included, and the whole `users` row.
    async session({ session, user }) {
      const access = await accessOf(user as UserRow, user.email);

      if (!access.platform && isBootstrapAdmin(user.email)) {
        await db.update(users).set({ isPlatformAdmin: true }).where(eq(users.id, user.id));
        access.platform = true;
      }

      const shown: Session = {
        expires: session.expires,
        user: { id: user.id, name: user.name ?? null, email: user.email, image: user.image ?? null, access },
      };

      // A platform administrator viewing the app as someone else: from here on
      // the session is theirs. Re-checked on every request, so it lapses the
      // moment the administrator loses the flag, the employee leaves, or the
      // test account is deleted.
      const asked = (session as { impersonatingEmail?: string | null }).impersonatingEmail;
      if (asked && canImpersonate(access)) {
        const target = await impersonationTarget(asked);
        if (target && !impersonationRefusal(user, target)) {
          shown.impersonator = {
            id: user.id,
            name: user.name ?? null,
            email: user.email ?? null,
            ...(target.testAccount && { testAccount: true as const }),
          };
          shown.user = {
            id: target.id,
            name: target.name,
            email: target.email,
            image: target.image,
            access: await accessOf((target.user ?? {}) as UserRow, target.email),
          };
        }
      }
      return shown;
    },
  },
});

/**
 * Where to send a visitor who isn't signed in: the sign-in page, carrying the
 * page they asked for so they land there afterwards.
 */
export async function signInPath(): Promise<string> {
  const asked = returnPath((await headers()).get(REQUEST_PATH_HEADER));
  if (!asked) return "/signin";

  return `/signin?callbackUrl=${encodeURIComponent(asked)}`;
}

export async function pendingBootstrapAdmins(): Promise<string[]> {
  const listed = bootstrapAdminEmails();
  if (listed.length === 0) return [];

  const present = await db.select({ email: users.email }).from(users).where(inArray(users.email, listed));

  const known = new Set(present.map((r) => r.email?.toLowerCase()));
  return listed.filter((e) => !known.has(e));
}

export async function googleHostedDomain(): Promise<string | null> {
  const domains = await effectiveAllowedDomains();
  return domains.length === 1 ? domains[0] : null;
}
