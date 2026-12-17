/** An event's Slack channel name, made and checked. Pure, so its Slack tab and the server agree. */

/** The longest name Slack takes. */
export const CHANNEL_NAME_MAX = 80;

/** A name Slack takes: lowercase letters, digits, hyphens and underscores, starting with a letter or digit. */
export const CHANNEL_NAME = /^[a-z0-9][a-z0-9_-]{0,79}$/;

/** The channel an event's name makes: "Kickoff 2027: Partners!" → "kickoff-2027-partners". */
export function eventChannelName(name: string): string {
  const made = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, CHANNEL_NAME_MAX)
    .replace(/-+$/, "");
  return made || "event";
}

/** What a channel is made as: `public`, `private`, or `off` for none. */
export const SLACK_CHANNEL_MODES = ["public", "private", "off"] as const;
export type SlackChannelMode = (typeof SLACK_CHANNEL_MODES)[number];
