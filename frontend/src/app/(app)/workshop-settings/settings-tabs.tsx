"use client";

/** The tab row for Orchestrator Settings. */

import { TabNav } from "@/components/tab-nav";
import type { Access } from "@/lib/roles";
import { visibleWorkshopSettingsTabs } from "./tabs";

export function WorkshopSettingsTabs({ access }: { access: Access }) {
  return <TabNav tabs={visibleWorkshopSettingsTabs(access)} label="Orchestrator settings" />;
}
