/**
 * The daily Team Notifications message: its channel, when someone counts as
 * stalled, and its text. Pure, so the sync and the unit suite share them.
 */

import type { CandidateStage } from "@/lib/evals/current-cohort";

/** The channel the message is posted to, public or private, as long as the Slack app is in it. */
export const TEAM_CHANNEL = "enablement-team";

/** The team hears of someone each time they have been sent this many more RSVP reminders without answering: the 5th, the 10th, and so on. */
export const STALLED_EVERY_REMINDERS = 5;

/** Whether `reminders` is one of those milestones, which is what puts someone on the message. */
export const isStalledMilestone = (reminders: number) => reminders >= STALLED_EVERY_REMINDERS && reminders % STALLED_EVERY_REMINDERS === 0;

/** The most names a list shows; the rest are counted. */
export const MAX_NAMES = 40;

export type UntrackedPerson = { fullName: string; stage: CandidateStage };
export type StalledPerson = { fullName: string; stage: CandidateStage; reminders: number };

/** The first line of the message, ahead of those it is about. */
const STALLED_INTRO =
  "I've reminded the people below to RSVP to bootcamp several times without luck.  Could a non-digital team member reach out?";

const STAGE_LABELS: Record<CandidateStage, string> = { bootcamp: "Bootcamp", intermediate: "Intermediate" };

const slackEscape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function list<T extends { fullName: string; stage: CandidateStage }>(people: T[], detail: (p: T) => string): string {
  const lines = people.slice(0, MAX_NAMES).map((p) => `• ${slackEscape(p.fullName)} (${STAGE_LABELS[p.stage]}${detail(p)})`);
  if (people.length > MAX_NAMES) lines.push(`…and ${(people.length - MAX_NAMES).toLocaleString()} more`);
  return lines.join("\n");
}

/** The line every message Val posts in the team's channel ends with, in Val's own voice: only a reply that tags Val is read. */
export const TAG_HINT = "_If I can make a change, tag me in a reply on this thread!_";

/** The message, or null when neither list has anyone: nothing is posted for an empty day. */
export function teamNotificationText(untracked: UntrackedPerson[], stalled: StalledPerson[], link: string): string | null {
  if (untracked.length === 0 && stalled.length === 0) return null;
  const parts: string[] = [];
  if (stalled.length > 0) {
    parts.push(`${STALLED_INTRO}\n${list(stalled, (p) => `, ${p.reminders} reminders`)}`);
  }
  if (untracked.length > 0) {
    parts.push(`*Need a track, and have none (${untracked.length.toLocaleString()})*\n${list(untracked, () => "")}`);
  }
  return `${parts.join("\n\n")}\n\n${TAG_HINT}\n<${link}|Open the Cohort tab>`;
}
