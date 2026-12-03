/** The tabs across the top of an event. */

import { CalendarClock, ClipboardList, Hash, Inbox, MessageSquareText, Trophy, Users, type LucideIcon } from "lucide-react";

export type EventTab = { href: string; label: string; Icon: LucideIcon };

export function eventTabs(id: string): EventTab[] {
  return [
    { href: `/events/${id}/roster`, label: "Roster", Icon: Users },
    { href: `/events/${id}/schedule`, label: "Schedule", Icon: CalendarClock },
    { href: `/events/${id}/rsvp`, label: "RSVP", Icon: ClipboardList },
    { href: `/events/${id}/responses`, label: "RSVP responses", Icon: Inbox },
    { href: `/events/${id}/survey-results`, label: "Survey Results", Icon: MessageSquareText },
    { href: `/events/${id}/slack`, label: "Slack", Icon: Hash },
    { href: `/events/${id}/superlatives`, label: "Superlatives", Icon: Trophy },
  ];
}
