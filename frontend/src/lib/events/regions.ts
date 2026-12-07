/**
 * Whether someone is "international" to an event: living outside the time zones of the region it is held in.
 * Such an attendee may arrive `INTERNATIONAL_EARLY_DAYS` before their first track, one day more than anyone else
 * (`hotelWindow`). Pure.
 *
 * An event's location is one of `EVENT_REGIONS`, and a person has the IANA zone Slack or they gave
 * (`employees.timezone`), so a region is the band of UTC offsets that count as local to it, read at the event's
 * start so daylight saving is as it will be. Someone with no zone, and any event with no region, are never
 * international. Bands overlap where regions meet (Mexico City is local to both US and LATAM events), which is the
 * point: the same offset is no jet lag.
 */

import type { EventRegion } from "@/db/schema";
import { isTimeZone, utcOffsetMinutes } from "@/lib/timezones";

/** How many days before their first track an international attendee may check in. */
export const INTERNATIONAL_EARLY_DAYS = 2;

/** The UTC offsets, in minutes and inclusive, that are local to each region. */
export const REGION_OFFSETS: Record<EventRegion, { from: number; to: number }> = {
  US: { from: -10 * 60, to: -3.5 * 60 },
  LATAM: { from: -6 * 60, to: -3 * 60 },
  EMEA: { from: 0, to: 4 * 60 },
  APAC: { from: 5 * 60, to: 13 * 60 },
};

const isRegion = (value: string): value is EventRegion => Object.hasOwn(REGION_OFFSETS, value);

/** Whether `zone` lies outside `region`'s time zones on `onDate` (`YYYY-MM-DD`). */
export function isInternational(zone: string | null, region: string, onDate: string): boolean {
  if (!zone || !isRegion(region) || !isTimeZone(zone)) return false;
  const minutes = utcOffsetMinutes(zone, new Date(`${onDate}T12:00:00Z`));
  const band = REGION_OFFSETS[region];
  return minutes < band.from || minutes > band.to;
}
