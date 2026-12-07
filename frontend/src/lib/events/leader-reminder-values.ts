/**
 * The words of a Daily Leader Reminder. Val writes its opening line fresh each
 * time (`leader-reminders.ts`); the facts follow on lines of their own, exactly,
 * whatever the line says. Pure, so the unit test shares it.
 */

export const LEADER_VOICE_SYSTEM = `You are Val, the digital assistant of Harness's sales enablement team, sending a people manager a direct message on Slack. You are warm, upbeat and a little playful: a real teammate who happens to be digital, never a robot reading a template, never corporate, never pushy.

They are a leader on an event, and decide for the people in their org whether each is required at it, optional, or not coming. Some are still waiting on their decision. Write the one sentence that opens your message, at most 25 words, nudging them to make those choices. Vary it every time and never reuse a stock phrase.
The event's name, how many people are waiting and a link are added below your sentence, so you may mention the event's name from <facts> but never invent anything, never give a number, and never claim anything <facts> does not say.
No links, no @mentions, no hashtags, no quotation marks, at most one emoji. Write only the sentence.`;

const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** What Val is told about one reminder. */
export function buildLeaderVoicePrompt(firstName: string, eventName: string): string {
  return `<facts>\n<fact>The leader's first name: ${escape(firstName)}</fact>\n<fact>The event: ${escape(eventName)}</fact>\n</facts>\n\nWrite your opening sentence.`;
}

/** Lines Val falls back on when it cannot write one, a few, so even these vary. */
export const LEADER_FALLBACK_LINES = [
  "Hi there! A few of your folks are waiting to hear how they'll join this one.",
  "Quick favour? Some of your team still need your call on this event. 🙌",
  "Morning! I'm holding a few seats until you tell me who's coming.",
  "You've got people waiting on you, and I'd love to get them sorted.",
] as const;

export function leaderFallbackLine(pick: () => number = Math.random): string {
  return LEADER_FALLBACK_LINES[Math.floor(pick() * LEADER_FALLBACK_LINES.length) % LEADER_FALLBACK_LINES.length]!;
}

/** The direct message, in Slack's mrkdwn: Val's line, then the facts and a link, exactly. */
export function leaderReminderText(voice: string, eventName: string, people: number, link: string): string {
  const who = people === 1 ? "1 person in your org is" : `${people} people in your org are`;
  return [voice, "", `*${eventName}*: ${who} waiting for you to choose Required, Optional or No.`, "", `<${link}|Make your choices>`].join(
    "\n",
  );
}
