/**
 * The words of Val's weekly "what I did last week" message, built from the
 * week's counts (`weekly-digest.ts`). One sentence for each area, in Slack's
 * mrkdwn; an area with nothing to say is left out, and so is Needs attention
 * when nothing went wrong. Pure, so the unit test shares it.
 */

export type DigestStats = {
  /** The week as day labels, such as "Dec 8" and "Dec 15". */
  from: string;
  to: string;
  hibob: { syncs: number; headcountBefore: number | null; headcountNow: number | null; starters: number; leavers: number };
  slack: { channelSyncs: number; invited: number; removed: number; messages: number };
  meetings: {
    cohortSyncs: number;
    cohortInvited: number;
    cohortRemoved: number;
    bootcampSyncs: number;
    bootcampCreated: number;
    bootcampInvited: number;
    bootcampRemoved: number;
    eventCreated: number;
    eventInvited: number;
    eventRemoved: number;
  };
  events: { rosterChanges: number; leaderChoiceSaves: number };
  /** Changes Google or Zoom refused, and the most common reason. */
  failures: { count: number; topReason: string | null };
};

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function headcount(h: DigestStats["hibob"]): string {
  if (h.headcountBefore === null || h.headcountNow === null) return "";
  if (h.headcountBefore === h.headcountNow) return `active headcount held at ${h.headcountNow.toLocaleString("en-US")}`;
  return `active headcount moved from ${h.headcountBefore.toLocaleString("en-US")} to ${h.headcountNow.toLocaleString("en-US")}`;
}

/** A failure reason on one line: without a meeting's id or a closing full stop, so it can end a sentence. */
const tidy = (reason: string): string =>
  reason
    .replace(/\s+/g, " ")
    .replace(/\b(GET|POST|PATCH|DELETE|PUT) \/meetings\/\d+ /, "")
    .replace(/[.\s]+$/, "");

/** The sentences, in order, each with its heading; empty ones are not there. */
export function digestSections(s: DigestStats): { heading: string; text: string }[] {
  const out: { heading: string; text: string }[] = [];

  const h = s.hibob;
  if (h.syncs > 0) {
    const moves = [
      h.starters > 0 ? `${plural(h.starters, "person", "people")} started` : "",
      h.leavers > 0 ? `${plural(h.leavers, "person", "people")} who left came off event rosters` : "",
    ].filter(Boolean);
    const count = headcount(h);
    const detail = [count, moves.length > 0 ? (count ? `(${moves.join(", ")})` : moves.join(", ")) : ""].filter(Boolean).join(" ");
    out.push({ heading: "People and HiBob", text: `I synced with HiBob ${plural(h.syncs, "time")}${detail ? `, and ${detail}` : ""}.` });
  }

  const sl = s.slack;
  const moved = sl.invited + sl.removed;
  if (sl.messages > 0 || moved > 0)
    out.push({
      heading: "Slack",
      text: `I sent ${plural(sl.messages, "message")} (direct messages, reminders, team posts and thread replies) and moved ${plural(moved, "person", "people")} in and out of cohort and event channels.`,
    });

  const m = s.meetings;
  const invites = m.cohortInvited + m.cohortRemoved + m.bootcampInvited + m.bootcampRemoved + m.eventInvited + m.eventRemoved;
  const created = m.bootcampCreated + m.eventCreated;
  if (m.cohortSyncs + m.bootcampSyncs > 0 || created > 0 || invites > 0) {
    const ran = [
      m.cohortSyncs > 0 ? `the Google Meetings sync ${plural(m.cohortSyncs, "time")}` : "",
      m.bootcampSyncs > 0 ? `the bootcamp meeting sync ${plural(m.bootcampSyncs, "time")}` : "",
    ].filter(Boolean);
    const did = [
      created > 0 ? `creating ${plural(created, "meeting")}` : "",
      invites > 0 ? `making ${plural(invites, "invite change")}` : "",
    ].filter(Boolean);
    out.push({
      heading: "Meetings",
      text: `I ran ${ran.length > 0 ? ran.join(" and ") : "the meeting syncs"}${did.length > 0 ? `, ${did.join(" and ")}` : ""}.`,
    });
  }

  const e = s.events;
  if (e.rosterChanges > 0 || e.leaderChoiceSaves > 0) {
    const parts = [
      e.rosterChanges > 0 ? `made ${plural(e.rosterChanges, "roster change")}` : "",
      e.leaderChoiceSaves > 0 ? `saved ${plural(e.leaderChoiceSaves, "Leader Choice update")}` : "",
    ].filter(Boolean);
    out.push({ heading: "Events", text: `I ${parts.join(" and ")}.` });
  }

  if (s.failures.count > 0) {
    const reason = s.failures.topReason ? tidy(s.failures.topReason) : "";
    out.push({
      heading: "Needs attention",
      text: `${plural(s.failures.count, "meeting change")} failed${reason ? `, most often with: ${reason}` : ""}.`,
    });
  }

  return out;
}

/** The direct message, in Slack's mrkdwn. */
export function digestText(s: DigestStats): string {
  const sections = digestSections(s);
  const body = sections.length > 0 ? sections.map((x) => `*${x.heading}:* ${x.text}`) : ["It was a quiet week: nothing to report."];
  return [`*Val's week in review* (${s.from} – ${s.to})`, "", "Hi, here's what I got up to last week.", "", ...body.flatMap((l) => [l, ""])]
    .join("\n")
    .trimEnd();
}
