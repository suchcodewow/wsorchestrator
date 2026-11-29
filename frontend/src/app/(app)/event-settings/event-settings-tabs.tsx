"use client";

/** The tab row for Event Settings. */

import { TabNav } from "@/components/tab-nav";
import { EVENT_SETTINGS_TABS } from "./tabs";

export function EventSettingsTabs() {
  return <TabNav tabs={EVENT_SETTINGS_TABS} label="Event Settings" />;
}
