"use client";

/** The tab row for workshop settings. */

import { TabNav } from "@/components/tab-nav";
import type { Access } from "@/lib/roles";
import { visibleWorkshopSettingsTabs } from "./tabs";

export function WorkshopSettingsTabs({ access }: { access: Access }) {
  return <TabNav tabs={visibleWorkshopSettingsTabs(access)} label="Workshop settings" />;
}
