/** Sends /contribute to its first tab. */

import { notFound, redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { canUseWorkshops } from "@/lib/roles";
import { CONTRIBUTE_TABS } from "./tabs";

export default async function ContributePage() {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  if (!canUseWorkshops(session.user.access)) notFound();

  redirect(CONTRIBUTE_TABS[0]!.href);
}
