/** An event's Google meetings: the days its tracks run and the title and description each is given. Pure, so the Meetings tab and the server agree. */

export const MEETING_TITLE_MAX = 200;
export const MEETING_DESCRIPTION_MAX = 8_000;

/** The GTM calendar the meetings are made on. */
export const GTM_CALENDAR_ID = "c_tqjnqa793qdejqb78vsif88t3k@group.calendar.google.com";

const DAY_MS = 86_400_000;

/** The date `n` days after `iso`, both `YYYY-MM-DD`. */
function shift(iso: string, n: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Each full day a track runs, as dates: from its `startDay` of an event that begins on `eventStart`, for `days` days. */
export function trackMeetingDays(eventStart: string, track: { startDay: number; days: number }): string[] {
  return Array.from({ length: track.days }, (_, i) => shift(eventStart, track.startDay - 1 + i));
}

/** A time of day as `HH:MM`, 24-hour. */
export const MEETING_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** When a meeting starts on every day but a track's first, and when it ends on every day but its last. */
export const DEFAULT_DAY_START = "07:00";
export const DEFAULT_DAY_END = "17:00";

/** The time zone an event with none given is held in. */
export const DEFAULT_MEETING_ZONE = "America/New_York";

/** What a track's first day starts and last day ends at, until someone changes them. */
export const DEFAULT_FIRST_DAY_START = DEFAULT_DAY_START;
export const DEFAULT_LAST_DAY_END = DEFAULT_DAY_END;

/** `07:00` as `7:00 AM`. */
export function timeLabel(time: string): string {
  const [h, m] = time.split(":").map(Number) as [number, number];
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** Every half hour of the day, for the pickers. */
export const MEETING_TIME_CHOICES: { value: string; label: string }[] = Array.from({ length: 48 }, (_, i) => {
  const value = `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 === 0 ? "00" : "30"}`;
  return { value, label: timeLabel(value) };
});

/**
 * Each full day a track runs with the hours its meeting has: the first day starts at `firstDayStart`, the last
 * ends at `lastDayEnd`, and every other start and end is the day's 7:00 AM and 5:00 PM. A one-day track both
 * starts at `firstDayStart` and ends at `lastDayEnd`.
 */
export function trackMeetingSlots(
  eventStart: string,
  track: { startDay: number; days: number; firstDayStart: string; lastDayEnd: string },
): { day: string; start: string; end: string }[] {
  return trackMeetingDays(eventStart, track).map((day, i, all) => ({
    day,
    start: i === 0 ? track.firstDayStart : DEFAULT_DAY_START,
    end: i === all.length - 1 ? track.lastDayEnd : DEFAULT_DAY_END,
  }));
}

/** Whether every day of a track starts before it ends, so Google will take them. */
export function meetingTimesValid(track: { days: number; firstDayStart: string; lastDayEnd: string }): boolean {
  if (track.days === 1) return track.firstDayStart < track.lastDayEnd;
  return track.firstDayStart < DEFAULT_DAY_END && DEFAULT_DAY_START < track.lastDayEnd;
}

/** The hours a calendar event is given, written the way the sync stores them to tell a changed one. */
export const meetingTiming = (start: string, end: string, zone: string): string => `${start}-${end} ${zone}`;

/** A track's meeting title: the one set, or the track's own name. */
export function meetingTitleOf(track: { name: string; meetingTitle: string }): string {
  return track.meetingTitle.trim() || track.name;
}

/** The day after `iso`: an all-day event ends on the date after its last. */
export const nextDay = (iso: string): string => shift(iso, 1);
