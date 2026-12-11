"use client";

/** The Meetings tab's sub-tabs, shown on its two pages and not on a run's own page. */

import { usePathname } from "next/navigation";
import { SubTabNav, type SubTabItem } from "@/components/sub-tab-nav";

const MEETINGS_SUB_TABS: SubTabItem[] = [
  { href: "/scheduler/active/meetings/configuration", label: "Configuration" },
  { href: "/scheduler/active/meetings/history", label: "History" },
];

export function MeetingsSubTabs() {
  const pathname = usePathname();
  if (!MEETINGS_SUB_TABS.some((t) => pathname === t.href)) return null;
  return <SubTabNav tabs={MEETINGS_SUB_TABS} label="Meetings" />;
}
