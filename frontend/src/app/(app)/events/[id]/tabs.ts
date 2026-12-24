/** The tabs across the top of an event, and the sub-tabs under its Forms and Responses tabs. */

import { CalendarClock, CalendarDays, ClipboardList, FileText, Hash, Inbox, Sparkles, Users, type LucideIcon } from "lucide-react";

export type EventTab = { href: string; label: string; Icon: LucideIcon };

export function eventTabs(id: string): EventTab[] {
  return [
    { href: `/events/${id}/summary`, label: "Summary", Icon: ClipboardList },
    { href: `/events/${id}/roster`, label: "Roster", Icon: Users },
    { href: `/events/${id}/schedule`, label: "Schedule", Icon: CalendarClock },
    { href: `/events/${id}/forms`, label: "Forms", Icon: FileText },
    { href: `/events/${id}/responses`, label: "Responses", Icon: Inbox },
    { href: `/events/${id}/slack`, label: "Slack", Icon: Hash },
    { href: `/events/${id}/meetings`, label: "Meetings", Icon: CalendarDays },
    { href: `/events/${id}/custom`, label: "Custom", Icon: Sparkles },
  ];
}

export function formTabs(id: string): { href: string; label: string }[] {
  return [
    { href: `/events/${id}/forms/rsvp`, label: "RSVP" },
    { href: `/events/${id}/forms/superlatives`, label: "Superlatives" },
  ];
}

export function responseTabs(id: string): { href: string; label: string }[] {
  return [
    { href: `/events/${id}/responses/rsvp`, label: "RSVP" },
    { href: `/events/${id}/responses/survey`, label: "Survey" },
  ];
}
