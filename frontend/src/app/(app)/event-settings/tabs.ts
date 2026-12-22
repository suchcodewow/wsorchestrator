/** The tabs across the top of Event Settings. */

import { ClipboardList, ListFilter, Shapes, type LucideIcon } from "lucide-react";

export type EventSettingsTab = { href: string; label: string; Icon: LucideIcon };

export const EVENT_SETTINGS_TABS: EventSettingsTab[] = [
  { href: "/event-settings/rsvp-templates", label: "RSVP Templates", Icon: ClipboardList },
  { href: "/event-settings/rules", label: "Rules", Icon: ListFilter },
  { href: "/event-settings/session-types", label: "Session types", Icon: Shapes },
];
