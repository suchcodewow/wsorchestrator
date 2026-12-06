# Val: direct messages and questions

Status: design, reviewed, not built. It builds on
[team-notification-replies.md](team-notification-replies.md), and everything
Val says follows that document's "Val's voice" rule: Val is a real, if
digital, spirited assistant, speaks in the first person, and writes each
answer fresh.

## What it does

People talk to Val in two places:

- **A direct message to Val.** "how many managers are in the current cohort?"
- **A message that tags Val** in a channel Val is in. "hey @Val, who got an
  overall score of 2 in the last 3 bootcamps?"

Val answers simple questions about the app's data in Val's voice: "Ooh, good
one! Seven people in the current cohort manage people." The one thing Val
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
3. **Decide once what it is.**
   - **A track change:** a reply in a Team Notifications thread that the
     reply reader maps to listed people. It runs as it does today.
   - **A question:** everything else, and a Team Notifications reply the
     reader marks as not a track request. A question in a Team Notifications
     thread is answered, not told "I couldn't tell who".
   - **Neither:** "thanks @Val" gets a short reply in Val's voice, or nothing.

### 2. Lookups are a fixed set of tools, never model-written SQL

Claude (`claude-sonnet-5-5`, which is more reliable than Haiku at picking and
chaining tools) gets a few read-only tools. Each is app code that returns
capped rows; Claude writes the answer from what they return. The first set:

| Tool | Answers | Built on | Who may use it |
| --- | --- | --- | --- |
| `cohort_counts` | How many in the current cohort, by stage, track, RSVP, deferred, manages people | `currentCohortSummary`, plus a manager count | `canSeeCurrentCohort` |
| `cohort_people` | Who in the cohort, by stage, track, RSVP'd or not, manages people or not (at most 50 names) | `listCurrentCohort` | `canSeeCurrentCohort` |
| `upcoming_bootcamps` | When the next bootcamps are | `upcomingBootcamps`, as `/val` | everyone |
| `bootcamp_scores` | Who scored what in the last _n_ released bootcamps (at most 6), by stage, with a score or range (at most 50 rows) | a new list function beside `listBootcampRecords` | anyone, scoped by `BootcampReader` |

Filtering happens in SQL, never on rows already fetched:

- **`CurrentCohortFilter`** gains `manages` and `rsvped`, written into
  `currentCohortWhere`. Manages uses an `exists` on `reports_to_email` with
  `active`, as `isManagerNow` does.
- **`bootcamp_scores`** is a new function in `lib/reporting/bootcamp.ts`:
  one row per class score, not per person. It keeps `pastRecords` and
  `inReach`, so it shows only released classes and only people the asker may
  see. `inReach` leaves the asker out of their own results, as the page does.
  It filters by the last _n_ bootcamps' ids, the stage, and a score range.

"Manages people" means what it means everywhere else in the app: the last
HiBob sync has someone active reporting to them.

A question no tool covers gets an honest "I can't look that up yet!". Val
never guesses. New tools are reviewed changes, each with its own check.

### 3. Val answers only what the asker could see in the app

- **Matching the asker:** the Slack user is matched to an app account as
  replies are now (`employees.slack_user_id`, else Slack's email).
- **Their access:** `Access` is built by the same function a sign-in uses.
  `accessOf` moves out of `src/auth.ts` into `lib/access.ts`, the bootstrap
  administrator rule with it, so the two can't drift. It runs once per
  question, not once per tool.
- **Scores:** go through the asker's `BootcampReader`, so a manager sees only
  their own org, as on Reporting.
- **No app account:** they can ask about upcoming bootcamps and nothing else.

### 4. Names and scores never reach a channel

`cohort_people` and `bootcamp_scores` are marked personal. In a DM, Val
answers in full. Tagged in a channel, Val answers counts and dates there. If a
personal tool runs, the channel gets only a fixed line Val doesn't write, with
no facts in it: "I've sent you the details in a DM! 📬". The full answer goes
by DM. The model's channel answer is written before it sees anything personal,
so nothing it wrote after can leak. Track changes in a Team Notifications
thread are unchanged, since that list is already the channel's.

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

`val_messages`:

- `channel_id` and `ts`: the primary key, and the claim.
- `slack_user_id` and `actor_id`.
- `kind`: `dm`, `mention` or `team_reply`.
- `intent`: `track_change`, `question` or `chatter`.
- `status`: `claimed`, `answered` or `failed`.
- `tools` jsonb: the names and arguments of the tools that ran, not their
  results.
- `at`.

It holds no question or answer text, since those may hold names and scores and
Slack keeps them already. It is read by key only. Asking reads data and changes
nothing, so it writes no audit row; track changes keep their `via: "slack"`
rows. The events route stays wrapped in `audited`.

## Settings and API

- **Toggle:** a **Val assistant** switch beside Team Notifications on
  Scheduler → Active bootcamp → Slack, starting off, set through the existing
  `PUT /api/cohorts/slack/settings` (`valAssistant: boolean`), audited. While
  it's off, Val stays quiet: DMs and mentions outside Team Notifications
  threads are left alone. Nothing is sent in dry run.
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

One question is a Sonnet conversation of 2–4 turns with small tool results:
about one or two US cents. A hundred a week is a few dollars a month.

## Cut from the first version

- An admin page listing what Val was asked.
- `person_status`, a single person's details.
- A "not taking questions yet" reply while the toggle is off.
- Questions about workshops, labs, events or Mimir.
- Group DMs, and memory across threads.

## Open questions for the user

1. **"Overall score of 2":** class scores are averages on the 1–4 scale (for
   example 2.4). Does "2" mean rounded to 2 (1.5 up to 2.5), or 2.0 up to
   2.9?
2. **Who may ask:** anyone with an app account, scoped as above, or only
   Training viewers and up?
3. **Names in channels:** is a DM with the details right, or should Val
   decline personal questions outside DMs?
