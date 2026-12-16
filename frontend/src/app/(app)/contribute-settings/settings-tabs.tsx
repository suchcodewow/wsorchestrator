"use client";

/** The tab row for Contribute Settings. */

import { TabNav } from "@/components/tab-nav";
import { CONTRIBUTE_SETTINGS_TABS } from "./tabs";

export function ContributeSettingsTabs() {
  return <TabNav tabs={CONTRIBUTE_SETTINGS_TABS} label="Contribute settings" />;
}
