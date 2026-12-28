/**
 * How Val reads the app as the person asking: a ticket that stands for them on
 * one GET of one path, made just before Val calls the app's own API over
 * loopback and taken by `sessionOrToken` (`lib/api-auth.ts`). Every route then
 * applies its own checks to the asker, as it would to their session. A ticket
 * works once, for seconds, in this process alone, and never on a route that is
 * session-only.
 */

import "server-only";

import { randomBytes } from "node:crypto";
import type { TokenBearer } from "@/lib/api-tokens";

const PREFIX = "valticket_";
const LIFETIME_MS = 20_000;

type Ticket = { bearer: TokenBearer; path: string; expires: number };

// On globalThis, since each route's bundle has its own copy of this module.
const store = globalThis as typeof globalThis & { valTickets?: Map<string, Ticket> };
const tickets = (store.valTickets ??= new Map());

/** A ticket for one GET of `path` as `bearer`. */
export function issueTicket(bearer: TokenBearer, path: string, now = Date.now()): string {
  for (const [key, ticket] of tickets) if (ticket.expires <= now) tickets.delete(key);
  const key = PREFIX + randomBytes(32).toString("base64url");
  tickets.set(key, { bearer, path, expires: now + LIFETIME_MS });
  return key;
}

export const isTicket = (value: string) => value.startsWith(PREFIX);

/** Who a ticket stands for, using it up; null when it is unknown, used, late, or for another request. */
export function redeemTicket(value: string, req: { method: string; url: string }, now = Date.now()): TokenBearer | null {
  const ticket = tickets.get(value);
  if (!ticket) return null;
  tickets.delete(value);
  if (ticket.expires <= now || req.method !== "GET" || new URL(req.url).pathname !== ticket.path) return null;
  return ticket.bearer;
}
