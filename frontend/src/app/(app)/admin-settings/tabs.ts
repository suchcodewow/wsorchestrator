/** The tabs across the top of Admin Settings, some opening a row of pages under them. */

import {
  Building2,
  Clock,
  Database,
  Globe,
  KeyRound,
  MessageSquare,
  Network,
  PanelLeft,
  Plug,
  Settings2,
  Users,
  UsersRound,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import type { TabItem } from "@/components/tab-nav";

export type AdminSettingsPage = { href: string; label: string; Icon: LucideIcon };

/** A tab is one page, or opens the first of `pages` with the rest in a row under the tabs. */
export type AdminSettingsTab = TabItem & { pages?: readonly AdminSettingsPage[] };

const tab = (page: AdminSettingsPage): AdminSettingsTab => page;

function group(label: string, Icon: LucideIcon, pages: AdminSettingsPage[]): AdminSettingsTab {
  return { href: pages[0]!.href, label, Icon, pages, also: pages.slice(1).map((page) => page.href) };
}

export const ADMIN_SETTINGS_TABS: AdminSettingsTab[] = [
  group("Access", KeyRound, [
    { href: "/admin-settings/domains", label: "Allowed Domains", Icon: Globe },
    { href: "/admin-settings/val-channels", label: "Allow Channel Responses", Icon: MessageSquare },
    { href: "/admin-settings/connectors", label: "External Connectors", Icon: Plug },
  ]),
  tab({ href: "/admin-settings/timed-jobs", label: "Timed Jobs", Icon: Clock }),
  group("Data Imports", Database, [
    { href: "/admin-settings/hibob", label: "HiBob", Icon: Network },
    { href: "/admin-settings/employees", label: "Employees", Icon: Users },
    { href: "/admin-settings/workday", label: "Workday", Icon: Building2 },
    { href: "/admin-settings/workday-employees", label: "Workday Employees", Icon: UsersRound },
    { href: "/admin-settings/organization", label: "Organization", Icon: Workflow },
  ]),
  tab({ href: "/admin-settings/automation", label: "Automation", Icon: Settings2 }),
  tab({ href: "/admin-settings/enabled-pages", label: "Enabled Pages", Icon: PanelLeft }),
];

/** Every page under the tabs, for the icon of a favorite of one. */
export const ADMIN_SETTINGS_PAGES: readonly AdminSettingsPage[] = ADMIN_SETTINGS_TABS.flatMap((t) => t.pages ?? [t]);
