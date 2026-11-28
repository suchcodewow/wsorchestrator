/** Sends /event-settings to its first tab. */

import { notFound, redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { canManageEventSettings } from "@/lib/roles";
import { EVENT_SETTINGS_TABS } from "./tabs";

export default async function EventSettingsPage() {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  if (!canManageEventSettings(session.user.access)) notFound();

  redirect(EVENT_SETTINGS_TABS[0]!.href);
}
