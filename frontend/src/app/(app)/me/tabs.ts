/** The tabs across the top of My settings. */

import { FileCode2, Flag, KeyRound, KeySquare, MonitorCheck, SlidersHorizontal, Terminal, type LucideIcon } from "lucide-react";
import { canUseWorkshops, type Access } from "@/lib/roles";

export type SettingsTab = {
  href: string;
  label: string;
  Icon: LucideIcon;
  /** Left out, every signed-in account sees it. */
  visible?: (access: Access) => boolean;
};

/**
 * Preferences is first, for everyone. The Harness tokens, org secrets, templates and flags are what this account's workshops
 * deploy with, so only someone in the workshop area sees them.
 */
export const MY_SETTINGS_TABS: SettingsTab[] = [
  { href: "/me/preferences", label: "Preferences", Icon: SlidersHorizontal },
  { href: "/me/tokens", label: "My Harness tokens", Icon: KeyRound, visible: canUseWorkshops },
  { href: "/me/org-secrets", label: "My org secrets", Icon: KeySquare, visible: canUseWorkshops },
  { href: "/me/templates", label: "My templates", Icon: FileCode2, visible: canUseWorkshops },
  { href: "/me/flags", label: "Flags", Icon: Flag, visible: canUseWorkshops },
  { href: "/me/check-pc", label: "Check PC", Icon: MonitorCheck },
  { href: "/me/api-tokens", label: "My API tokens", Icon: Terminal },
];

export function visibleMySettingsTabs(access: Access): SettingsTab[] {
  return MY_SETTINGS_TABS.filter((tab) => tab.visible?.(access) ?? true);
}

/** The tab at `href`, gated the same way its link is. */
export function canSeeMySettingsTab(access: Access, href: string): boolean {
  return visibleMySettingsTabs(access).some((tab) => tab.href === href);
}
