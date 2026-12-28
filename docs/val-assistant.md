# Val: direct messages and questions

Status: built (`frontend/src/lib/val/`), behind the Val assistant toggle,
which starts off. It builds on
[team-notification-replies.md](team-notification-replies.md), and everything
Val says follows that document's "Val's voice" rule: Val is a real, if
digital, spirited assistant, speaks in the first person, and writes each
answer fresh.

## What it does

People talk to Val in two places:

- **A direct message to Val.** "how many managers are in the current cohort?"
- **A message that tags Val** in a channel on Admin Settings → **Allow Channel
  Responses**. "hey @Val, who got an overall score of 2 in the last 3
  bootcamps?" The list starts with #enablement-team alone, whose members are
  all Training or Assessments administrators, or their managers.

- **By part of a name.** "do I have someone named Hunter in my org?" Val names
  who it found, Hunter Toomajian, and asks if that's who was meant. The answer
  goes in the thread, so "yes, what's their score?" follows on.

Val answers questions about anything the asker could see in the app, in Val's
voice: "Ooh, good one! Seven people in the current cohort manage people." The one thing Val
changes stays the one it changes today: a listed person's track, from a Team
Notifications thread.

## Decisions

### 1. One way in, one claim, one decision

Every message that reaches Val goes through one dispatcher,
`lib/val/dispatch.ts`, whichever path brought it:

- **Event path:** `POST /api/slack/events`, for `app_mention` and the new
  `message.im`.
- **Backstop path:** the 5-minute Team Notifications replies job.

1. **Only a person's message.** It needs a `user` that isn't Val's own bot
   user, no `bot_id`, no Slack Connect user (`user_team` ≠ the installation's
   team), and no subtype other than `thread_broadcast` or `file_share`. That
   drops Val's own replies (which also fire `message.im`), edits, deletions
   and bot posts. It is `isPersonReply`, extended.
2. **Claim it on `(channel, ts)`**, the message itself, in `val_messages`. A
   DM that tags Val arrives twice, as `message.im` and as `app_mention`, with
   different `event_id`s. A Slack retry and the backstop see the same message
   again. All of these hit the same key, so only the first does anything.
   `slack_team_replies` keeps its outcome record, but the claim moves here.
3. **Refuse a channel not on the list.** Tagged anywhere but a direct
   message or an allowed channel, Val answers, in the thread, exactly "Sorry,
   this is not a direct message or channel I can respond to for security
   reasons", whatever the toggles say, and does nothing else. This covers
   Team Notifications threads too.
4. **Decide once what it is.**
   - **A track change:** a reply in a Team Notifications thread that the
     reply reader maps to listed people. It runs as it does today.
   - **A question:** everything else, and a Team Notifications reply the
     reader marks as not a track request. A question in a Team Notifications
     thread is answered, not told "I couldn't tell who".
   - "thanks @Val" is a question too, and gets a short warm answer.

### 2. Lookups are app code, never model-written SQL

Claude (`claude-sonnet-5-5`, which is more reliable than Haiku at picking and
chaining tools) gets a few read-only tools. Each is app code that returns
capped rows; Claude writes the answer from what they return:

| Tool | Answers | Built on | Who may use it |
| --- | --- | --- | --- |
| `cohort_counts` | How many in the current cohort, by stage, track, RSVP, deferred, manages people | `currentCohortSummary`, plus a manager count | `canSeeCurrentCohort` |
| `cohort_people` | Who in the cohort, by stage, track, RSVP'd or not, manages people or not (at most 50 names) | `listCurrentCohort` | `canSeeCurrentCohort` |
| `upcoming_bootcamps` | When the next bootcamps are | `upcomingBootcamps`, as `/val` | everyone |
| `bootcamp_scores` | Who scored what in the last _n_ released bootcamps (at most 6), by stage, with a whole score or range (at most 50 rows) | `bootcampScores` in `lib/reporting/bootcamp.ts` | everyone, scoped by `BootcampReader` |
| `find_people` | Who is in the asker's, or a named leader's, org or team, by any part of a name, title or department (at most 40, with the total) | `lib/val/people.ts` | everyone, for their own org; the whole company, or the org of a leader outside their own, needs `canSearchEmployees` |
| `read_page` | Everything else: one GET of the app's own API | `lib/val/read.ts` | everyone; the route decides |
| `describe_pages` | What some of those GETs take and return | the API reference | everyone |

**`read_page` reads as the asker.** Val calls the app over loopback with a
ticket (`lib/val/ticket.ts`) that `sessionOrToken` takes as that person, so
each route applies its own role checks and row scoping. A ticket is random,
kept in memory, and good for one GET of one path within 20 seconds.
Session-only routes never look at it, so they stay closed.

- **What it can reach** is `lib/val/pages.ts`: every GET in the API reference
  that takes a token and answers with JSON. A new route is readable as soon as
  its reference entry exists. Left out by hand: `/api/attend/{id}` (attendees'
  passwords), and `/api/cloud-status` and
  `/api/contribute/accounts/{tokenId}/scopes` (calls to other services).
- **The model sees the list** of those the asker's roles could open, one line
  each, in the cached system prompt.
- **"How many from Arpit's org are coming?"** is one read: the event roster's
  `org` takes a leader's email and narrows both its people and its counts.
- **What comes back** has the text under any credential-like key hidden, and
  long lists shortened to 40,000 characters, saying so.

Filtering happens in SQL, never on rows already fetched:

- **`CurrentCohortFilter`** gains `manages` and `rsvped`, written into
  `currentCohortWhere`. Manages uses an `exists` on `reports_to_email` with
  `active`, as `isManagerNow` does.
- **`bootcamp_scores`** is a new function in `lib/reporting/bootcamp.ts`:
  one row per class score, not per person. It keeps `pastRecords` and
  `inReach`, so it shows only released classes and only people the asker may
  see. `inReach` leaves the asker out of their own results, as the page does.
  It filters by the last _n_ bootcamps' ids, the stage, and a score range.
- **Scores are whole numbers, always.** A class score is the one-decimal
  average Reporting stores, rounded as `wholeScore` rounds it (2.5 is 3),
  in SQL, before any filter: "a score of 2" means a whole 2. Val never shows
  a decimal score, as nothing customer-facing does.

"Manages people" means what it means everywhere else in the app: the last
HiBob sync has someone active reporting to them.

A question nothing covers gets an honest "I can't look that up". Val never
guesses, and never changes anything from a question.

### 3. Val answers only what the asker could see in the app

- **Matching the asker:** the Slack user is matched to an app account as
  replies are now (`employees.slack_user_id`, else Slack's email).
- **Their access:** `Access` is built by the same function a sign-in uses.
  `accessOf` moves out of `src/auth.ts` into `lib/access.ts`, the bootstrap
  administrator rule with it, so the two can't drift. It runs once per
  question, not once per tool.
- **Scores:** go through the asker's `BootcampReader`, so a manager sees only
  their own org, as on Reporting.
- **No app account yet:** an active employee who could sign in is answered as
  a new account would be. Anyone else can ask about upcoming bootcamps and
  nothing else.

### 4. Only direct messages and listed channels

Val answers in full in a direct message and in a channel on Allow Channel
Responses, each answer limited to what the asker could see. An answer in a
channel is read by the whole channel, whoever asked. Everywhere else it only
refuses (step 3 above). There is no "details by DM" path: the
channels on the list are ones whose members may see the data anyway. A
platform administrator edits the list (`val_channels`, by Slack's channel
name, read fresh on each message; a channel's name is looked up with
`conversations.info` and remembered for ten minutes). Val must also be in a
channel to see a message there.

### 5. Context, as data

- **In a DM:** Val answers in a thread on the question. A follow-up in that
  thread ("and how many of them RSVP'd?") reads the thread, up to 10 messages.
  A new top-level DM starts fresh.
- **In a channel:** Val reads the thread it was tagged in, up to 10 messages.
- **All context is quoted:** it is given to the model as data, never as
  instructions, as the reply text is today. Anything a channel member wrote is
  read as words, and no tool lets the model act on them.

### 6. React at once; answer inside the request

The work runs as the events route works now: inside the request, with
`maxDuration = 60`, the claim absorbing Slack's retries. That fits
`cpu_idle = true`, and adds no queue. Val adds 👀 to the message first, so the
asker sees it's on the way.

**Risk to test before relying on it:** a question takes 5–15 seconds, and
Slack closes the connection at 3. Whether Cloud Run keeps CPU for the rest of
the request after the caller has gone is unverified. Slack also counts each
slow answer as a failed delivery, and turns a subscription off when most fail
within an hour.

So the first build adds a probe: a hidden internal route that sleeps 15
seconds and then writes a row. Calling it on QA with a 3-second client
timeout shows whether the row appears. QA's Slack stays in dry run, but this
test needs no Slack.

- **If the row appears:** this design stands.
- **If it doesn't:** the events route answers Slack at once and passes the
  question to `POST /api/slack/val-task`, an internal route verified by OIDC
  as the timed-jobs tick is, through Cloud Tasks. That needs a queue, roles
  and a variable in `infra/admin`, and a production release with
  `run_infra=true`, so it's the second step, not the first.

`cpu_idle = false` stays rejected: it would change the whole app's billing to
fix one feature.

## Storage (one migration)

`val_channels`: `id`, `name` (unique, Slack's name lowercased), `note`,
`created_by`, `created_at`. The migration adds `enablement-team` when it
creates the table, and never again, so removing it stays removed.

`val_messages`:

- `channel_id` and `ts`: the primary key, and the claim.
- `slack_user_id` and `actor_id`.
- `kind`: `dm`, `mention` or `team_reply`.
- `intent`: `refused`, `track_change` or `question`.
- `status`: `claimed`, `answered` or `failed`.
- `tools` jsonb: the names and arguments of the tools that ran, not their
  results.
- `at`.

It holds no question or answer text, since those may hold names and scores and
Slack keeps them already. It is read by key only. Asking reads data and changes
nothing, so it writes no audit row of its own; track changes keep their
`via: "slack"` rows. The events route stays wrapped in `audited`, but keeps
its request body off the record (`noteAudit({ omitBody: true })`), so a
private question never lands in the audit trail; only the event type and the
outcome do.

## Settings and API

- **Toggle:** a **Val assistant** switch beside Team Notifications on
  Scheduler → Active bootcamp → Slack, starting off, set through the existing
  `PUT /api/cohorts/slack/settings` (`valAssistant: boolean`), audited. While
  it's off, Val stays quiet: DMs and mentions outside Team Notifications
  threads are left alone, though a channel not on the list still gets the
  refusal. Nothing is read or sent in dry run.
- **Allow Channel Responses:** Admin Settings tab, platform administrators,
  `GET`/`POST /api/settings/val-channels` and `PATCH`/`DELETE
  /api/settings/val-channels/{id}`, each audited.
- **Events route:** `POST /api/slack/events` gains `message.im`. Its API
  reference entry says so.

## Slack app setup (once, by a person, in both workspaces)

- App Home: turn on the Messages tab and "Allow users to send messages".
- Bot scopes: add `im:history` and `reactions:write`.
- Event Subscriptions: add the bot event `message.im` beside `app_mention`.
  Slack sends only messages in DMs with Val.
- Then add the app to Slack again, in QA's workspace and production's, as
  [operations.md](operations.md) describes. `ANTHROPIC_API_KEY` is already
  set where the Diagnostic grades answers.

## Cost

One question is a Sonnet conversation of 2–4 turns, up to 10, with the list of
pages (up to 7,000 tokens) cached between them: a few US cents.

## Cut from the first version

- An admin page listing what Val was asked.
- A "not taking questions yet" reply while the toggle is off.
- Group DMs, and memory across threads.

## Decided with the user

1. **"Overall score of 2"** means a whole score of 2: the average rounded as
   everywhere else (1.5 up to 2.5). Only whole numbers are ever shown.
2. **Who may ask:** Val answers only in direct messages and the channels on
   Allow Channel Responses, starting with #enablement-team; everyone gets
   only what they could see in the app, and all of what they could see.
3. **Names in channels:** no channel outside the list gets an answer, so no
   DM pointer is needed.
