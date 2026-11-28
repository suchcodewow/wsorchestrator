/**
 * The layout for Event Settings.
 *
 * A sibling of /events rather than beneath it, so the sidebar does not light
 * up both entries at once.
 */

import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { canManageEventSettings } from "@/lib/roles";
import { EventSettingsTabs } from "./event-settings-tabs";

export const metadata: Metadata = {
  title: "Event Settings",
  robots: { index: false, follow: false },
};

export default async function EventSettingsLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  if (!canManageEventSettings(session.user.access)) notFound();

  return (
    <div className="space-y-8">
      <h1 className="text-3xl font-medium tracking-tight">Event Settings</h1>

      <EventSettingsTabs />

      {children}
    </div>
  );
}
