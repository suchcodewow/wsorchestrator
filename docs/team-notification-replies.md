# Replies to Team Notifications

The daily Team Notifications message (`lib/cohorts/team-notifications.ts`)
names people who need a track and people who have just been sent their 5th,
10th, ... RSVP reminder without answering, and goes out at most once a day
(20 hours between scheduled posts; Sync Now sends another). A Training administrator can act on it from Slack: a reply in the
message's thread that tags the app, such as "@Val Stephen should be on the
engineer track", sets Stephen's track, and the app answers in the thread at
once, tagging whoever asked: "<@them> You bet. It's done: Stephen Cihak →
Engineer (Intermediate)."

## Decisions

- **A reply must tag the app** ("@Val Stephen should be on Engineer"). Slack's
  Events API sends the app only messages that mention it (`app_mention`), at
  once, so the answer comes in a second or two and no other conversation ever
  reaches the app. Listening to every message instead (`message.groups`) would
  deliver every private channel the app is in, the managers' feedback channels
  included, and `audited` would store each one. Every message the app posts in
  the channel, and each answer, ends by asking to be tagged.
- **A timed job is the backstop.** The Team Notifications replies job reads
  the threads of the last week's posts every five minutes
  (`conversations.replies`) and acts on any reply that tags the app and was not
  handled yet, such as one Slack failed to deliver. Each reply is claimed
  before anything is done, so the two paths never act on it twice.
- **Done inside the request.** Cloud Run here runs with `cpu_idle = true`, so
  nothing finishes after a response (`infra/admin/app.tf`). Reading the reply
  usually takes a second or two; past Slack's 3 seconds Slack retries, and the
  retry finds the reply claimed.
- **Only the people that message showed.** The model picks from that list by
  number, so it cannot reach anyone else.
- **Any track the Cohort tab offers:** Sales, Engineer, Undecided, Deferred,
  Ignored, Exempt or Automatic. Several people in one reply are fine.
- **Only that person, except Ignored.** On the Cohort tab, Sales and Engineer put
  the person's title on a list, which retracks everyone with that title. Here,
  `setTrack(..., { personOnly: true })` pins just them, as Deferred already
  does. The pin lasts until someone picks Automatic on the Cohort tab, and the
  answer says so. Ignored is the exception: it is the Ignored titles list, so
  a reply puts the person's title on it exactly as the Cohort tab does, and the
  answer names the title. Val never pins someone to Ignored by hand.
- **Only Training administrators.** The Slack user is matched to an app
  account (`employees.slack_user_id`, else Slack's `users.info` email) before
  the model is asked. Anyone else who tags the app is told only administrators
  can change tracks.
- **Behind the Team Notifications toggle**, and only while the Slack sync is
  live. Off, or in dry run (QA), nothing is read.

## Flow

Every reply goes through Val's dispatcher (`lib/val/dispatch.ts`,
[val-assistant.md](val-assistant.md)), from `POST /api/slack/events` or the
job (`runTeamReplies`), which claims it in `val_messages` and refuses a
channel not on Allow Channel Responses. Then, for each reply that tags the
app in a recent post's thread:

1. Signed by Slack (the route), and a person's reply: a `user`, no `bot_id`,
   no subtype but `thread_broadcast`.
2. Claim it: insert `(post_id, ts)` into `slack_team_replies`; a conflict
   means the other path has it.
3. Ask `claude-haiku-5-5`, with the app's mention taken out, what it asks
   for. Not a request ("thanks @Val", or a question): `ignored`, and handed
   back to the dispatcher, which answers it as a question while the Val
   assistant is on.
4. A request from someone who is not a Training administrator: answer why
   not, outcome `not_admin`. A request it cannot map: `unclear`, and an
   answer asking them to name the person and the track, or use the Cohort tab.
5. Set each track, and write an audit row for each (`via: "slack"`, actor the
   matched account, action `slack.team_reply`).
6. Answer in the thread, tagging them: Val's line, what changed, and that it
   is pinned.

A reply that fails part-way stays claimed with outcome `failed` and is not
tried again; the answer says to use the Cohort tab.

## Val's voice

Val is a real, if digital, spirited assistant, and every message from Val is
written in the first person: "Please tag me!", never "Tag @Val". Each answer
opens with a line Val writes fresh for that answer (`VAL_VOICE_SYSTEM`,
`claude-haiku-5-5`, plain text), so no two read the same. The facts come
after it on lines of their own, built by the app: who changed, to what, at
which stage, and that only administrators may. The line may only mention
names and tracks from those facts, and is cleaned of Slack markup, so it
cannot tag anyone or link anywhere. With no model to hand, Val picks one of
a few varied fallback lines (`FALLBACK_LINES`).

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

- Bot scopes: add `app_mentions:read`, `groups:history` (private channels) and
  `channels:history` (in case the channel goes public). `SLACK_BOT_SCOPES`
  lists them, so the Slack tab shows the app as missing them until someone adds
  it again.
- Event Subscriptions: on, Request URL `https://<app>/api/slack/events`, bot
  event `app_mention` and nothing else. `SLACK_SIGNING_SECRET` is already set
  for `/val`.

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
