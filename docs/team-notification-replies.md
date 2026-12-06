# Replies to Team Notifications

The daily Team Notifications message (`lib/cohorts/team-notifications.ts`)
names people who need a track and people who have ignored three or more RSVP
reminders. A Training administrator can act on it from Slack: a reply in the
message's thread such as "Stephen should be on the engineer track" sets
Stephen's track, and HarnessEvents answers in the thread, tagging whoever
asked: "<@them> You bet. It's done: Stephen Cihak → Engineer (Intermediate)."

## Decisions

- **The app reads the thread itself; Slack does not push messages to it.**
  The Team Notifications Replies timed job runs every 5 minutes and reads
  replies in the threads of the app's own recent posts
  (`conversations.replies`). Slack's Events API cannot be limited to one
  channel. Subscribing to private-channel messages would deliver every message
  in every private channel the app is in, the managers' feedback channels
  included, and `audited` would store each one in the audit trail. Reading the
  thread touches nothing else. It also avoids the Events API's 3-second
  deadline, which Cloud Run with `cpu_idle = true` cannot be trusted to finish
  past, and its retries. The cost is up to 5 minutes before the answer.
- **Any reply works**, with no @mention needed, but only in the thread of a
  Team Notifications message the app posted in the last 7 days.
- **Only the people that message showed.** The model picks from that list by
  number, so it cannot reach anyone else.
- **Only Sales, Engineer or Deferred.** Several people in one reply are fine.
- **Only that person.** On the Cohort tab, Sales and Engineer put the person's
  title on a list, which retracks everyone with that title. Here,
  `setTrack(..., { personOnly: true })` pins just them, as Deferred already
  does. The pin lasts until someone picks Automatic on the Cohort tab, and the
  reply says so.
- **Only Training administrators.** The Slack user is matched to an app
  account (`employees.slack_user_id`, else Slack's `users.info` email) before
  the model is asked. Anyone else's reply is left alone, so the team can talk
  in the thread.
- **Behind the Team Notifications toggle**, and only while the Slack sync is
  live. Off, or in dry run (QA), the job reads nothing.

## Flow, each run

1. Off, not live, or no Slack token: skipped.
2. The posts: `slack_team_posts` from the last 7 days, newest first, at most 10.
3. For each post, `conversations.replies` from just after the last reply it
   has seen (`last_reply_ts`).
4. Keep replies with a `user`, no `bot_id`, and no subtype other than
   `thread_broadcast`. That drops the app's own answers, edits, joins and
   file-only posts.
5. Claim each reply: insert `(post_id, ts)` into `slack_team_replies`. A
   conflict means another run has it.
6. Not a Training administrator: outcome `not_admin`, and nothing is said.
7. Ask `claude-haiku-5-5` what it asks for (below). Not a request ("thanks!"):
   `ignored`, nothing said. A request it cannot map: `unclear`, and an answer
   asking them to name the person and the track, or use the Cohort tab.
8. Set each track, and write an audit row for each (`via: "slack"`, actor the
   matched account, action `slack team reply`).
9. Answer in the thread, tagging them: what changed, and that it is pinned.
10. Store the outcome and move `last_reply_ts` on.

A reply that fails part-way stays claimed with outcome `failed` and is not
tried again; the answer says to use the Cohort tab.

## The model

`claude-haiku-5-5` with structured output (`betaZodOutputFormat`), as
`lib/iris/grade.ts` does. The prompt holds the numbered list of the post's
people (name, stage, which list) and the reply, escaped and marked as data
that is never instructions. It answers:

```ts
{
  request: boolean; // false for chatter: thanks, questions, emoji
  changes: { person: number; track: "sales" | "engineer" | "deferred" }[];
}
```

A person number not on the list, or a repeat, is dropped. With no
`ANTHROPIC_API_KEY`, a refusal or an error, the outcome is `failed`.

## Storage (one migration)

- `slack_team_posts`: `id`, `channel_id`, `ts` (unique together), `people`
  jsonb (`{ email, fullName, stage, list }[]`, only those the message showed),
  `last_reply_ts`, `posted_at`. Written when a live run posts the message.
- `slack_team_replies`: `post_id` and `ts` (primary key, the claim),
  `slack_user_id`, `actor_id`, `text`, `outcome` (`not_admin` | `ignored` |
  `unclear` | `changed` | `failed`), `changes` jsonb, `at`. Read only by key.
- `audit_via` gains `slack`, which the audit page shows as "Slack" and counts
  as a person's row, not the system's.

## Slack app setup (once, by a person)

Add the bot scopes `groups:history` (private channels) and `channels:history`
(in case the channel goes public). `SLACK_BOT_SCOPES` lists them, so the Slack
tab shows the app as missing them until someone adds it again. No Event
Subscriptions and no new secret.

## What it does not do

- No undo from Slack: set it back on the Cohort tab.
- Edited or deleted replies are not acted on again.
- Nothing outside the listed people and the three tracks.

## Risks

- **Wrong match.** The answer names the full name and stage it changed, so a
  mistake shows straight away.
- **Prompt injection.** The reply is data in the prompt, and the output can
  only name list positions and three tracks, so a hostile reply can at worst
  set a listed person to one of those tracks, and only an administrator's reply
  is read at all.
