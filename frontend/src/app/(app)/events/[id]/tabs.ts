/** The tabs across the top of an event, and the forms under its Forms tab. */

import { CalendarClock, ClipboardList, FileText, Hash, Inbox, MessageSquareText, Trophy, Users, type LucideIcon } from "lucide-react";

export type EventTab = { href: string; label: string; Icon: LucideIcon };

export function eventTabs(id: string): EventTab[] {
  return [
    { href: `/events/${id}/roster`, label: "Roster", Icon: Users },
    { href: `/events/${id}/schedule`, label: "Schedule", Icon: CalendarClock },
    { href: `/events/${id}/forms`, label: "Forms", Icon: FileText },
    { href: `/events/${id}/responses`, label: "RSVP responses", Icon: Inbox },
    { href: `/events/${id}/slack`, label: "Slack", Icon: Hash },
  ];
}

export function formTabs(id: string): EventTab[] {
  return [
    { href: `/events/${id}/forms/rsvp`, label: "RSVP", Icon: ClipboardList },
    { href: `/events/${id}/forms/survey`, label: "Survey", Icon: MessageSquareText },
    { href: `/events/${id}/forms/superlatives`, label: "Superlatives", Icon: Trophy },
  ];
}
