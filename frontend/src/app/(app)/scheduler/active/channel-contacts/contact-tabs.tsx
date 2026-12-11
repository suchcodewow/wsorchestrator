"use client";

/** The Additional Channel Contacts sub-tabs: one list of contacts each. */

import { SubTabNav, type SubTabItem } from "@/components/sub-tab-nav";

const CONTACT_SUB_TABS: SubTabItem[] = [
  { href: "/scheduler/active/channel-contacts/bootcamp", label: "Extra Bootcamp Contacts" },
  { href: "/scheduler/active/channel-contacts/engineer", label: "Extra Engineer Contacts" },
];

export function ContactSubTabs() {
  return <SubTabNav tabs={CONTACT_SUB_TABS} label="Additional Channel Contacts" />;
}
