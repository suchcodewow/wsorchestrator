/**
 * Signing in by emailed link, for people who have no Google account: someone
 * named on an event's Additional Staff or roster (`isEventGuest`) whose
 * address is not one the app lets in by domain. The link is Auth.js's own
 * single-use email token; this file decides who is sent one and sends it,
 * through Gmail, as the Google account connected under Admin Settings →
 * External Connectors.
 *
 * Whoever asks gets the same answer, so the form cannot be used to learn who is
 * a guest: an address that is not one is simply sent nothing. A link works only
 * while the address is still a guest (`signIn` in src/auth.ts checks it again),
 * so taking someone off an event cancels their open links.
 */

import "server-only";

import { and, eq, gt, sql } from "drizzle-orm";
import { db } from "@/db";
import { accounts, users, verificationTokens } from "@/db/schema";
import { isEmailAllowed } from "@/lib/allowed-domains";
import { googleConnection } from "@/lib/evals/google-meetings";
import { isEventGuest } from "@/lib/events/access";
import { guestLinkMessage } from "@/lib/guest-mail";
import { accessToken, calendarClient, GOOGLE_MAIL_SCOPE, oauthClient } from "@/lib/google-calendar";
import { openSecret } from "@/lib/secret-box";

/** How long a link lasts, and the one-per-window limit on sending them to the same address. */
export const GUEST_LINK_MAX_AGE_SECONDS = 60 * 60;
const RESEND_AFTER_SECONDS = 2 * 60;
const GMAIL_API = "https://gmail.googleapis.com/gmail/v1";

/** Whether the connected Google account may send mail, so the sign-in page offers the form only when it works. */
export async function guestMailReady(): Promise<boolean> {
  if (!oauthClient()) return false;
  const connection = await googleConnection();
  return Boolean(connection && connection.scope.split(" ").includes(GOOGLE_MAIL_SCOPE));
}

/** Whether `email` may be sent a sign-in link: a guest, and not someone who signs in with Google. */
export async function mayBeSentLink(email: string): Promise<boolean> {
  if (!(await isEventGuest(email))) return false;
  if (await isEmailAllowed(email)) return false;
  return !(await hasLinkedAccount(email));
}

/**
 * Whether the address already belongs to an account that signed in another
 * way. A link would hand that account to whoever holds the mailbox now, which
 * for a reissued address is someone new (see `account-linking.ts`).
 */
export async function hasLinkedAccount(email: string): Promise<boolean> {
  const rows = await db
    .select({ id: accounts.userId })
    .from(accounts)
    .innerJoin(users, eq(users.id, accounts.userId))
    .where(sql`lower(${users.email}) = ${email.trim().toLowerCase()}`)
    .limit(1);
  return rows.length > 0;
}

/** True when a link for `identifier` was made inside the resend window before the one just stored; Auth.js stores the new token before sending. */
export async function sentRecently(identifier: string): Promise<boolean> {
  const recent = await db
    .select({ token: verificationTokens.token })
    .from(verificationTokens)
    .where(
      and(
        eq(verificationTokens.identifier, identifier),
        gt(verificationTokens.expires, new Date(Date.now() + (GUEST_LINK_MAX_AGE_SECONDS - RESEND_AFTER_SECONDS) * 1000)),
      ),
    )
    .limit(3);
  return recent.length > 1;
}

export type SendResult = { ok: true; from: string } | { ok: false; error: string };

/** Sends the link through Gmail as the connected account. */
export async function sendGuestLink(to: string, url: string): Promise<SendResult> {
  const client = oauthClient();
  const connection = await googleConnection();
  if (!client || !connection || !connection.scope.split(" ").includes(GOOGLE_MAIL_SCOPE)) {
    return { ok: false, error: "no_mail_account" };
  }
  const refreshToken = openSecret(connection.refreshToken);
  if (!refreshToken) return { ok: false, error: "token_unreadable" };
  try {
    const token = await accessToken(client, refreshToken);
    const raw = guestLinkMessage({
      from: connection.email,
      to,
      url,
      host: new URL(url).host,
      minutes: GUEST_LINK_MAX_AGE_SECONDS / 60,
    });
    await calendarClient(token, GMAIL_API).call("POST", "/users/me/messages/send", { body: { raw } });
    return { ok: true, from: connection.email };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}
