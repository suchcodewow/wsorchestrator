/** The tabs across the top of Orchestrator Settings. */

import { FileCode2, Flag, Github, KeySquare, type LucideIcon } from "lucide-react";
import type { Access } from "@/lib/roles";

export type WorkshopSettingsTab = {
  href: string;
  label: string;
  Icon: LucideIcon;
  /** Beyond the workshop administrator the whole section already requires. */
  visible?: (access: Access) => boolean;
};

export const WORKSHOP_SETTINGS_TABS: WorkshopSettingsTab[] = [
  { href: "/workshop-settings/org-secrets", label: "Org Secrets", Icon: KeySquare },
  { href: "/workshop-settings/templates", label: "Templates", Icon: FileCode2 },
  { href: "/workshop-settings/repos", label: "GitHub Repos", Icon: Github },
  { href: "/workshop-settings/flags", label: "Flags", Icon: Flag },
];

export function visibleWorkshopSettingsTabs(access: Access): WorkshopSettingsTab[] {
  return WORKSHOP_SETTINGS_TABS.filter((tab) => tab.visible?.(access) ?? true);
}
