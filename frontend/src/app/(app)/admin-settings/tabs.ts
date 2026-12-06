/** The tabs across the top of Admin Settings. */

import {
  Building2,
  Clock,
  Globe,
  MessageSquare,
  Network,
  Plug,
  Settings2,
  Users,
  UsersRound,
  Workflow,
  type LucideIcon,
} from "lucide-react";

export type AdminSettingsTab = { href: string; label: string; Icon: LucideIcon };

export const ADMIN_SETTINGS_TABS: AdminSettingsTab[] = [
  { href: "/admin-settings/domains", label: "Allowed Domains", Icon: Globe },
  { href: "/admin-settings/val-channels", label: "Allow Channel Responses", Icon: MessageSquare },
  { href: "/admin-settings/connectors", label: "External Connectors", Icon: Plug },
  { href: "/admin-settings/timed-jobs", label: "Timed Jobs", Icon: Clock },
  { href: "/admin-settings/hibob", label: "HiBob", Icon: Network },
  { href: "/admin-settings/employees", label: "Employees", Icon: Users },
  { href: "/admin-settings/workday", label: "Workday", Icon: Building2 },
  { href: "/admin-settings/workday-employees", label: "Workday Employees", Icon: UsersRound },
  { href: "/admin-settings/automation", label: "Automation", Icon: Settings2 },
  { href: "/admin-settings/organization", label: "Organization", Icon: Workflow },
];
