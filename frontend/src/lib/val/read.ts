/**
 * Val reading one page of the app's own API as the person asking, over
 * loopback with a ticket (`lib/val/ticket.ts`), so the route's own checks and
 * scoping decide what comes back.
 */

import "server-only";

import type { ValActor } from "@/lib/val/actor";
import { fitToRead, hideCredentials, readablePath } from "@/lib/val/pages";
import { issueTicket } from "@/lib/val/ticket";

const MAX_WAIT_MS = 15_000;

const REFUSED: Record<number, string> = {
  401: "The person asking cannot see this.",
  403: "The person asking cannot see this.",
  404: "Not found, or the person asking cannot see it.",
};

/** What `path` answers `actor`, credentials hidden and cut to size; an `error` when nothing can be read. */
export async function readApp(
  actor: ValActor,
  input: { path: string; query?: Record<string, string> },
  deadline: number,
  fetcher: typeof fetch = fetch,
): Promise<unknown> {
  const found = readablePath(input.path, input.query);
  if (!found) return { error: "There is no such page to read. Use a path from the list, with its {braces} filled in." };
  const wait = Math.min(MAX_WAIT_MS, deadline - Date.now());
  if (wait <= 0) return { error: "Out of time." };

  const { pathname, search } = found.url;
  const canonical = process.env.CANONICAL_HOST;
  try {
    const res = await fetcher(`http://127.0.0.1:${process.env.PORT || 3000}${pathname}${search}`, {
      headers: {
        authorization: `Bearer ${issueTicket({ id: actor.id, access: actor.access, email: actor.email }, pathname)}`,
        accept: "application/json",
        // Or the proxy sends it to the public address, where the ticket means nothing.
        ...(canonical ? { "x-forwarded-host": canonical } : {}),
      },
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(wait),
    });
    const json = res.headers.get("content-type")?.includes("application/json") ? ((await res.json()) as unknown) : null;
    if (!res.ok) return { error: REFUSED[res.status] ?? `The page answered ${res.status}.`, detail: hideCredentials(json) };
    if (json === null) return { error: "This page has nothing to read as data." };
    const { data, cut } = fitToRead(hideCredentials(json));
    return cut ? { note: "Too long to show whole: some lists are cut. Narrow the query or read another page.", data } : { data };
  } catch (err) {
    console.warn(`val: could not read ${found.endpoint.path}`, err);
    return { error: "The page could not be read just now." };
  }
}
