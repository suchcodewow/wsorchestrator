/**
 * Authenticates an API request from either a session or a personal access
 * token. Every route goes through `requireCaller` (or one of the shorthands
 * below) unless it is deliberately session-only; those call `auth()` directly
 * and are listed in docs/api.md. Val's reads for someone asking it in Slack
 * come with a ticket instead (`lib/val/ticket.ts`), for a GET alone.
 */

import "server-only";
import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { resolveToken, type TokenBearer } from "@/lib/api-tokens";
import { noteAudit, noteCaller } from "@/lib/audit-context";
import {
  canManageEvalsSettings,
  canManagePeopleSources,
  canManageMimir,
  canManageWorkshopSettings,
  canRefreshCanaryWire,
  canRunMimirStudio,
  canSeeCanaryWire,
  canUseEvals,
  type Access,
} from "@/lib/roles";
import { isTicket, redeemTicket } from "@/lib/val/ticket";

export type Caller = TokenBearer;

export type CallerGate = { error: NextResponse; user: null } | { error: null; user: Caller };

export async function sessionOrToken(req: Request): Promise<Caller | null> {
  const session = await auth();
  if (session?.user) {
    const caller = {
      id: session.user.id,
      access: session.user.access,
      email: session.user.email ?? null,
    };
    // The trail names whoever is at the keyboard, and whom they were viewing as.
    if (session.impersonator) {
      noteCaller(session.impersonator, "session");
      noteAudit({ detail: { impersonating: caller.email } });
    } else {
      noteCaller({ ...caller, name: session.user.name ?? null }, "session");
    }
    return caller;
  }

  const header = req.headers.get("authorization");
  if (!header) return null;

  const match = /^bearer\s+(\S+)$/i.exec(header.trim());
  if (!match) return null;

  // Val, reading one page as the person asking it (`lib/val/read.ts`).
  if (isTicket(match[1]!)) return redeemTicket(match[1]!, req);

  const bearer = await resolveToken(match[1]!);
  if (bearer) noteCaller(bearer, "token");
  return bearer;
}

/**
 * The caller, from a session or a token: 401 if neither, 403 if `allowed`
 * says no. Without `allowed`, any signed-in account passes.
 */
export async function requireCaller(req: Request, allowed?: (access: Access) => boolean): Promise<CallerGate> {
  const caller = await sessionOrToken(req);
  if (!caller) {
    return {
      error: NextResponse.json({ error: "unauthorized" }, { status: 401 }),
      user: null,
    };
  }
  if (allowed && !allowed(caller.access)) {
    return {
      error: NextResponse.json({ error: "forbidden" }, { status: 403 }),
      user: null,
    };
  }
  return { error: null, user: caller };
}

/** Any signed-in account, for the things that are only ever their own. */
export function requireUser(req: Request) {
  return requireCaller(req);
}

export function requireAdministrator(req: Request) {
  return requireCaller(req, canManageWorkshopSettings);
}

/** An Assessments Viewer or above, for what eVals shows. */
export function requireEvalsViewer(req: Request) {
  return requireCaller(req, canUseEvals);
}

/** An Assessments Administrator, for eVals settings. */
export function requireEvalsAdministrator(req: Request) {
  return requireCaller(req, canManageEvalsSettings);
}

/** A platform administrator, for the people sources in Admin Settings: HiBob, Workday, the org and the title lists. */
export function requirePeopleSourcesAdministrator(req: Request) {
  return requireCaller(req, canManagePeopleSources);
}

/** An Assessments Administrator, for Coach Canary Settings. */
export function requireMimirAdministrator(req: Request) {
  return requireCaller(req, canManageMimir);
}

/** An Assessments Administrator, for Mimir Studio. */
export function requireMimirStudio(req: Request) {
  return requireCaller(req, canRunMimirStudio);
}

/** A people manager or platform administrator, for Reporting → Canary Wire. */
export function requireCanaryWire(req: Request) {
  return requireCaller(req, canSeeCanaryWire);
}

/** A platform administrator, to start or step a Canary Wire pull by hand. */
export function requireCanaryWireRefresh(req: Request) {
  return requireCaller(req, canRefreshCanaryWire);
}
