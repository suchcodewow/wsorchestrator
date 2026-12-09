"use client";

/** The tab row for Admin Settings, and under a tab that holds several pages, a row of them. */

import { usePathname } from "next/navigation";
import { SubTabNav } from "@/components/sub-tab-nav";
import { TabNav } from "@/components/tab-nav";
import { ADMIN_SETTINGS_TABS } from "./tabs";

export function AdminSettingsTabs() {
  const pathname = usePathname();
  const open = ADMIN_SETTINGS_TABS.find((t) => t.pages?.some((page) => pathname === page.href || pathname.startsWith(`${page.href}/`)));

  return (
    <div>
      <TabNav tabs={ADMIN_SETTINGS_TABS} label="Admin settings" />
      {open?.pages && <SubTabNav tabs={open.pages} label={open.label} />}
    </div>
  );
}
