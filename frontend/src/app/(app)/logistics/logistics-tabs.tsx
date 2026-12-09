"use client";

/** The tab row for Logistics, with how many are exempt on its Exempt tab. */

import { TabNav } from "@/components/tab-nav";
import { LOGISTICS_TABS } from "./tabs";

export function LogisticsTabs({ exemptCount }: { exemptCount: number }) {
  const tabs = LOGISTICS_TABS.map((t) => (t.href === "/logistics/exempt" ? { ...t, count: exemptCount } : t));
  return <TabNav tabs={tabs} label="Logistics" />;
}
