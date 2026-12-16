"use client";

/** The tab row for Contribute. */

import { TabNav } from "@/components/tab-nav";
import { CONTRIBUTE_TABS } from "../tabs";

export function ContributeTabs() {
  return <TabNav tabs={CONTRIBUTE_TABS} label="Contribute" />;
}
