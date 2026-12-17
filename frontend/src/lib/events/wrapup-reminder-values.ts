/** The words of an event's wrap-up reminder. Pure, so the unit test shares it. */

/** Slack mrkdwn treats these three as markup, so a title carrying them is escaped. */
const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function wrapupReminderText(eventName: string, link: string): string {
  return `It looks like all tracks in <${link}|${escape(eventName)}> have wrapped up, but the event is still active. If I should stop managing this event, please edit your event and mark it 'inactive'.`;
}
