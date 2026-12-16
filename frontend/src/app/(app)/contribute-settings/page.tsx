/** Sends /contribute-settings to its first tab. */

import { notFound, redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { canManageWorkshopSettings } from "@/lib/roles";
import { CONTRIBUTE_SETTINGS_TABS } from "./tabs";

export default async function ContributeSettingsPage() {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  if (!canManageWorkshopSettings(session.user.access)) notFound();

  redirect(CONTRIBUTE_SETTINGS_TABS[0]!.href);
}
