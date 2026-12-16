/** The layout for Contribute Settings, where Workshop Administrators read what was recommended for official content. */

import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { canManageWorkshopSettings } from "@/lib/roles";
import { ContributeSettingsTabs } from "./settings-tabs";

export const metadata: Metadata = { title: "Contribute Settings" };

export default async function ContributeSettingsLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  if (!canManageWorkshopSettings(session.user.access)) notFound();

  return (
    <div className="space-y-8">
      <h1 className="text-3xl font-medium tracking-tight">Contribute Settings</h1>

      <ContributeSettingsTabs />

      {children}
    </div>
  );
}
