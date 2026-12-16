/** The tabs across the top of Contribute Settings. */

import { ThumbsUp, type LucideIcon } from "lucide-react";

export type ContributeSettingsTab = { href: string; label: string; Icon: LucideIcon };

export const CONTRIBUTE_SETTINGS_TABS: ContributeSettingsTab[] = [
  { href: "/contribute-settings/recommendations", label: "Recommendations", Icon: ThumbsUp },
];
