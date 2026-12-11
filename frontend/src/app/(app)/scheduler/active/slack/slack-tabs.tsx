"use client";

/** The Slack tab's sub-tabs, shown on its pages and not on a run's own page. */

import { usePathname } from "next/navigation";
import { SubTabNav, type SubTabItem } from "@/components/sub-tab-nav";

const SLACK_SUB_TABS: SubTabItem[] = [
  { href: "/scheduler/active/slack/configuration", label: "Configuration" },
  { href: "/scheduler/active/slack/history", label: "History" },
  { href: "/scheduler/active/slack/bootcamp-contacts", label: "Extra Bootcamp Contacts" },
  { href: "/scheduler/active/slack/engineer-contacts", label: "Extra Engineer Contacts" },
];

export function SlackSubTabs() {
  const pathname = usePathname();
  if (!SLACK_SUB_TABS.some((t) => pathname === t.href)) return null;
  return <SubTabNav tabs={SLACK_SUB_TABS} label="Slack" />;
}
