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

/** A track's meeting title: the one set, or the track's own name. */
export function meetingTitleOf(track: { name: string; meetingTitle: string }): string {
  return track.meetingTitle.trim() || track.name;
}

/** The day after `iso`: an all-day event ends on the date after its last. */
export const nextDay = (iso: string): string => shift(iso, 1);
