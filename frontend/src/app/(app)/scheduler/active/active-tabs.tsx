"use client";

/** The tab row for the active bootcamp, with how many are in its cohort. */

import { TabNav } from "@/components/tab-nav";
import { ACTIVE_BOOTCAMP_TABS } from "./tabs";

export function ActiveBootcampTabs({ hrefs, cohortCount }: { hrefs: string[]; cohortCount: number }) {
  const tabs = ACTIVE_BOOTCAMP_TABS.filter((t) => hrefs.includes(t.href)).map((t) =>
    t.href === "/scheduler/active/cohort" ? { ...t, count: cohortCount } : t,
  );
  return <TabNav tabs={tabs} label="Active bootcamp" />;
}
