/**
 * Whether someone is "international" to an event: living more time zones from where it is held than the event
 * allows. When an event turns early arrival on, such an attendee may arrive `INTERNATIONAL_EARLY_DAYS` before
 * their first track, one day more than anyone else (`hotelWindow`). Pure.
 *
 * An event is held in an IANA zone (`events.location`) and a person has the one Slack or they gave
 * (`employees.timezone`). Their distance is the difference of the two zones' UTC offsets on the event's first
 * day, so daylight saving is as it will be, and is more than `zones` when it exceeds that many hours. Someone with
 * no zone, an event with no zone, and an event that has not turned early arrival on are never international.
 */

import { isTimeZone, utcOffsetMinutes } from "@/lib/timezones";

/** How many days before their first track an international attendee may check in. */
export const INTERNATIONAL_EARLY_DAYS = 2;

/** The most time zones apart two places on Earth can be. */
export const MAX_EARLY_ARRIVAL_ZONES = 14;

/** The event's early-arrival settings, as `events` holds them. */
export type EarlyArrival = { earlyArrival: boolean; earlyArrivalZones: number };

/** Whether `zone` is more than `rule.earlyArrivalZones` zones from `eventZone` on `onDate` (`YYYY-MM-DD`), with early arrival on. */
export function isInternational(zone: string | null, eventZone: string, rule: EarlyArrival, onDate: string): boolean {
  if (!rule.earlyArrival || !zone || !isTimeZone(zone) || !isTimeZone(eventZone)) return false;
  const at = new Date(`${onDate}T12:00:00Z`);
  return Math.abs(utcOffsetMinutes(zone, at) - utcOffsetMinutes(eventZone, at)) > rule.earlyArrivalZones * 60;
}
