/** Who may open one of the active bootcamp's tabs: whoever sees it in the tab row. */

import "server-only";
import { notFound, redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { canSeeScheduler } from "@/lib/roles";
import { activeBootcampTab } from "./tabs";

export async function activeTabGate(href: string) {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  const tab = activeBootcampTab(href);
  if (!canSeeScheduler(session.user.access) || !(tab.visible?.(session.user.access) ?? true)) notFound();
  return session.user;
}
