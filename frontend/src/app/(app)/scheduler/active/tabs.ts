/** The tabs across the top of the active bootcamp, as an event has its own. */

import { CalendarClock, Contact, Hash, MessageSquareText, Trophy, Users, type LucideIcon } from "lucide-react";
import { canManageTrainingSettings, canSeeCurrentCohort, canUseTraining, type Access } from "@/lib/roles";

export type ActiveBootcampTab = {
  href: string;
  label: string;
  Icon: LucideIcon;
  /** Beyond `canSeeScheduler`, which the whole section requires. */
  visible?: (access: Access) => boolean;
};

export const ACTIVE_BOOTCAMP_TABS: ActiveBootcampTab[] = [
  { href: "/scheduler/active/cohort", label: "Cohort", Icon: Users, visible: canSeeCurrentCohort },
  { href: "/scheduler/active/schedule", label: "Schedule", Icon: CalendarClock },
  { href: "/scheduler/active/channel-contacts", label: "Additional Channel Contacts", Icon: Contact, visible: canManageTrainingSettings },
  { href: "/scheduler/active/slack", label: "Slack", Icon: Hash, visible: canManageTrainingSettings },
  { href: "/scheduler/active/superlatives", label: "Superlatives", Icon: Trophy },
  { href: "/scheduler/active/survey-results", label: "Survey Results", Icon: MessageSquareText, visible: canUseTraining },
];

export function visibleActiveBootcampTabs(access: Access): ActiveBootcampTab[] {
  return ACTIVE_BOOTCAMP_TABS.filter((tab) => tab.visible?.(access) ?? true);
}

/** The tab a href opens, so each tab's page can refuse whoever its tab is hidden from. */
export function activeBootcampTab(href: string): ActiveBootcampTab {
  return ACTIVE_BOOTCAMP_TABS.find((t) => t.href === href)!;
}
