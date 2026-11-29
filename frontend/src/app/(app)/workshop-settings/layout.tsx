/** The layout for Orchestrator Settings, the configuration workshops run with. */

import { notFound, redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { canManageWorkshopSettings } from "@/lib/roles";
import { WorkshopSettingsTabs } from "./settings-tabs";

export default async function WorkshopSettingsLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  if (!canManageWorkshopSettings(session.user.access)) notFound();

  return (
    <div className="space-y-8">
      <h1 className="text-3xl font-medium tracking-tight">Orchestrator Settings</h1>

      <WorkshopSettingsTabs access={session.user.access} />

      {children}
    </div>
  );
}
