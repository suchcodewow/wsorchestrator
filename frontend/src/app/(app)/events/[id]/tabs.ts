/** The tabs across the top of an event. */

import { CalendarClock, ClipboardList, Inbox, Users, type LucideIcon } from "lucide-react";

export type EventTab = { href: string; label: string; Icon: LucideIcon };

export function eventTabs(id: string): EventTab[] {
  return [
    { href: `/events/${id}/schedule`, label: "Schedule", Icon: CalendarClock },
    { href: `/events/${id}/roster`, label: "Roster", Icon: Users },
    { href: `/events/${id}/rsvp`, label: "RSVP", Icon: ClipboardList },
    { href: `/events/${id}/responses`, label: "RSVP responses", Icon: Inbox },
  ];
}
