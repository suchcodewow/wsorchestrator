/**
 * The sidebar pages an administrator has hidden for everyone, as the Enabled
 * Pages tab sets them. Hiding only takes a page out of the menus (`nav.ts`);
 * its address still opens.
 */

import "server-only";

import { eq } from "drizzle-orm";
import { cache } from "react";
import { db } from "@/db";
import { hiddenPages } from "@/db/schema";
import { hideableSections } from "@/lib/nav";

/** The hrefs hidden now, read once per request however many components ask. At most one per sidebar entry, so never more than 100. */
export const hiddenPageHrefs = cache(async (): Promise<Set<string>> => {
  const rows = await db.select({ href: hiddenPages.href }).from(hiddenPages).limit(100);
  return new Set(rows.map((row) => row.href));
});

export type PageToggleRow = { href: string; label: string; section: string; enabled: boolean };

/** Every page that can be hidden, in sidebar order, with whether it is shown. */
export async function listPageToggles(): Promise<PageToggleRow[]> {
  const hidden = await hiddenPageHrefs();
  return hideableSections().flatMap((section) =>
    section.items.map((item) => ({ href: item.href, label: item.label, section: section.heading, enabled: !hidden.has(item.href) })),
  );
}

/** The label of a page that can be hidden, or undefined for an address that is not one. */
export function hideablePageLabel(href: string): string | undefined {
  return hideableSections()
    .flatMap((section) => section.items)
    .find((item) => item.href === href)?.label;
}

/** Hides or shows a page for everyone. The caller has checked `href` with `hideablePageLabel`. */
export async function setPageEnabled(actorId: string, href: string, enabled: boolean): Promise<void> {
  if (enabled) await db.delete(hiddenPages).where(eq(hiddenPages.href, href));
  else await db.insert(hiddenPages).values({ href, hiddenBy: actorId }).onConflictDoNothing();
}
