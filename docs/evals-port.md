# Porting the eVals Google Sheet

Bootcamp and intermediate used to run from a Google Sheet with an Apps Script
project bound to it (clasp project `1zEaBVh9MmZqF6Wa6uw0W77ts700RVDZm-5h52c8sTDlr9f61vx_Mp6yH`;
the source is `Code.js`, `hibob.js`, `exercises.js`, `slack.js`,
`flightdeck.js`, `bq.js` and the HTML dialogs). This page lists every feature
that tool has and where each stands in harnessevents.

**Decision** is for the team to fill in as we go through the list:
*implement*, *drop* (not needed, so don't port it), or *done*. When a feature
is ported or dropped, update its row in the same PR.

Status means:

- **Ported**: harnessevents does the job, though perhaps differently. The
  difference is noted.
- **Partial**: some of it is there. What's missing is noted.
- **Not ported**: only the Sheet does it.

## Roster: who should attend

| Feature | What the Sheet does | Status in harnessevents | Decision |
| --- | --- | --- | --- |
| Daily HiBob sync | `getHiBobEmployees` runs at 8 AM and rebuilds the Employees and Candidates tabs | **Ported.** Cloud Scheduler runs it at 3 AM ET. Each run is logged, and Admin Settings → HiBob has a button to run it now | |
| Organization under a leader | Walks each person's `reportsTo` chain up to a hard-coded leader | **Ported.** The leader is a setting on Admin Settings → Automation. Only how far each person sits below the leader is stored, not the chain itself | |
| Start date and active effective date cutoffs | Candidates must be hired on or after 2025-04-01, and have an active effective date after 2026-01-01. Both dates are hard-coded | **Ported.** Two settings on Admin Settings → Automation, defaulting to the Sheet's dates; blank turns a cutoff off | |
| Bootcamp vs. intermediate | No BTC date means bootcamp; a BTC date and no INT date means intermediate | **Ported.** On the active bootcamp's Cohort tab, one table; a BTC date marks an intermediate candidate, and the Bootcamp and Intermediate counters filter by stage | |
| Sales or Engineer role from the title | Config tab's "Automatic Sales Titles" and "Automatic Engineer Titles" set the Role column | **Ported.** Title lists on Admin Settings → Automation. A title on no list shows as Undecided, where the Sheet left Role blank | |
| Ignored titles | "Ignore this Title" adds the selected row's title to the list and deletes everyone with that title from the attendee tabs | **Ported, differently.** Titles go on the Ignored list on Admin Settings → Automation, and anyone holding one is re-tracked at once. Picking Sales, Engineer or Ignored in the Cohort tab's Track column also puts that person's title on the list, moving it off another list if need be, and re-tracks everyone who holds it; anyone set by hand keeps their track | |
| Bootcamp history | An external Bootcamp_History sheet holds BTC/INT dates, scores and per-form scores. Its dates decide each person's stage | **Ported, differently.** There is no separate history: someone attended a class when they have an eVals submission for an assessment of that stage at a bootcamp whose class has been released. Reporting → Live Sessions lists everyone with a record by name, email, session date (the last session they attended) and the highest class attended (BTC or INT), and can narrow to the active (still in the employee list) or the inactive. Every signed-in user sees it, but only for the people below them in HiBob's reporting lines, at any depth and as of the latest sync; an Assessments Viewer or above sees everyone. The active bootcamp's cohort is listed above it, hidden from managers until an Assessments Administrator presses Release Bootcamp Scores or Release Intermediate Scores on Reporting Settings → Feedback Management, which cannot be undone and is what counts that class as attended. A release also sends a Slack message to everyone in the management chains of the people in the class and to the Additional Slack Contacts, logged recipient by recipient on that page, which also previews the message without releasing; while Slack is in dry run (Admin Settings → External Connectors) it is logged and not sent. A person's page shows INT (only if they attended it) above BTC, as a manager sees them; Assessments Viewers also see every assessment's scores and comments, and an Assessments Administrator can switch to Edit to change any of them, each change audited. GET /api/cohorts/previous lists past sessions with their head counts and who attended (its page was dropped, unused); a person's record is on Reporting → Live Sessions. Production loaded all 303 rows of `Bootcamp_History.xlsx` by script on 2026-10-03 onto employee rows; a migration on 2026-10-30 turned those rows into an assessment per class, with a submission per person, and the history columns are no longer used | done |
| Exempt (1/1/2000 dates) | A sentinel BTC or INT date of 2000-01-01 means "never needs this" | **Ported, differently.** Exempt is a track, pinned from the Track column on the active bootcamp's Cohort tab; it lasts through every sync until someone picks Automatic. The migration pinned it for everyone the sentinel marked, unless a track had already been set for them by hand | |
| Remove from INT tracking | Menu item that sets the selected person's INT date to the sentinel and removes their row | **Not ported** | |
| Deferred | Someone who started within 14 days of the event start is marked Deferred, sorted last and left out of the Slack messages | **Ported.** The window is a setting on Admin Settings → Automation, 14 days until changed, 0 for off. Anyone whose HiBob start date is fewer than that many days before the next bootcamp (the active one, else the soonest scheduled), or after it, is on the Deferred track; a blank start date never is. An ignored title, exempt history or a track an administrator set by hand comes first; the Sales and Engineer lists come after. The sync, a change to the window and any bootcamp change all re-track. They are listed on Show Deferred on the active bootcamp's Cohort tab, by stage, rather than on the Cohort tab, so they are never mixed in with those still to train. Leaving them out of the Slack messages waits for the Slack message builder | done |
| Roster frozen once the event starts | The daily sync skips itself from the Event Start Date onward, so the attendee list stops changing | **Not ported.** The Cohort tab is recomputed from every sync | |
| Roster kept per event | The attendee tabs only ever add people; nobody drops off mid-event | **Not ported.** There's no stored attendee list per bootcamp | |
| Management chain on each attendee | Every manager's email up to the leader, plus the Config tab's "Add these email to any slack" addresses | **Ported, stored apart.** Each sync stores `employees.management_chain`: every manager's email from the direct one up to the leader, joined with `;` as the Sheet did. `GET /api/evals/organization` returns it, but no page shows it yet. The extra addresses are eVals settings → Additional Slack Contacts, kept out of the chain; the Slack messages add them when they are sent | done |

## Running an event

| Feature | What the Sheet does | Status in harnessevents | Decision |
| --- | --- | --- | --- |
| New event setup | "New Event Setup" asks for the start date, rebuilds the attendee tabs, deletes old responses and installs the trigger | **Partial.** The Scheduler creates bootcamps with a start date, BTC days and INT days, and one is active. Nothing is reset or rebuilt when a new one starts | |
| Schedule tab formatting | Conditional formatting on the Schedule tab, color-coded for BTC, INT, SE and a fourth track | **Ported.** Opening a bootcamp in the Scheduler shows its schedule: Bootcamp, Intermediate, SE Bootcamp and SE Intermediate, each day from 7 AM in quarter hours. A session is dragged to any time of the day, to another track, or in the One Track view to another day; what it lands on is pushed later. It is dragged at the bottom edge to change length. Time with nothing in it shows as Unscheduled with how long it is, and can be clicked to add a session there; each column says how much of the day to 5 PM is unscheduled or over. A session is Main (one leader, other instructors, one room), Breakout (a room per instructor) or Unstructured (no one, no room), with its own name, description, icon, color and comments. Leaders and instructors are the training administrators and the bootcamp's Additional Staff (once its guest judges), each at View or Edit; rooms come from the facility picked for the bootcamp (Scheduler settings → Facilities). A person or room booked twice at once, across the four tracks or on any other bootcamp or event that day, is shown in red with the reason; neither is refused, so a day can be rearranged through a clash. Session types (Scheduler settings → Session types) are starting points only. A new bootcamp can copy an earlier one's schedule; importing the Sheet's Schedule tab was dropped, as the Sheet is being retired | done |
| Visual Schedule | Builds a card-style day-by-day view from the Schedule tab | **Ported.** The schedule page has a detailed view like the Sheet, a condensed view of names only, and a One Track view that lays one track's days side by side. The print button opens an ink-friendly page in a new tab: in All Tracks, the shown day with every track side by side; in One Track, every day of that track | done |
| Exercises deck and judge assignment | `buildExercises` makes a Slides deck (one slide per exercise) in the Enablement shared drive and spreads attendees evenly across judges. It writes back the deck link and the time each exercise needs | **Partial.** Training administrators pick a bootcamp's guest judges from the employee list in the Scheduler's bootcamp dialog. While that bootcamp is active a judge can score on the eVals page, whatever other access they have. There is no deck, and attendees are not spread across judges | |

## Judging and scores

| Feature | What the Sheet does | Status in harnessevents | Decision |
| --- | --- | --- | --- |
| Eval forms and criteria | The BTC-Evals and INT-Evals tabs define forms and their criteria, each for Sales, Engineer or All | **Ported** as assessments. eVals Settings → Assessments, for eVals administrators, defines each one's name, session (Bootcamp or Intermediate), group (sales, engineer or both), whether it is active, and any number of criteria with descriptions. Criteria are rows, so a new one adds no column. Once anyone is scored, the session and group are fixed, a removed criterion is retired rather than deleted, and the assessment cannot be removed, only made inactive | done |
| Scoring web app | A judge picks an attendee and a form, scores each criterion 1 (Poor) to 4 (GOAT) with feedback, and adds positive and constructive comments. Reopening an attendee loads the latest submission, from any judge, to revise | **Ported.** eVals has Bootcamp and Intermediate tabs listing their active assessments; each lists the current candidates on its tracks (never undecided or deferred), and each attendee opens a form scoring every criterion 1–4 with an optional comment. The average shows rounded to a whole number: 1–2 requires constructive feedback, 4 requires positive. It is stored to one decimal. There is one submission per attendee per assessment per bootcamp; anyone may revise it, the form says who wrote it if it was someone else, and whoever saves last owns it. Assessments Administrators and the active bootcamp's guest judges can score, and Assessments Viewers read the forms without changing them; nobody can score without an active bootcamp, and an intermediate assessment needs one with INT days | done |
| Responses and per-form scores | Each submission is saved to a "Responses - form" tab, and its scores and comments are copied onto the attendee's row | **Ported.** A submission and each criterion's score and comment are rows, keeping the names they were scored under; an attendee scored before a criterion was added shows as needing rescoring | done |
| Final scores | Averages every form's score, plus a 4-point score derived from the entrance and exit exam average (≥96% → 4, ≥88% → 3, ≥80% → 2, else 1) | **Not ported** | |
| Participation (new, not in the Sheet) | Comments written from memory at the end of the week | **Added.** Scorers mark attendees on descriptors, each a shared counter from 0 to 3, from the active bootcamp's Cohort tab, the scoring form (with the rest of the evaluation group) and Reporting → Live Sessions. Generate on Live Sessions, once per class, adds a built-in Participation assessment at a default score of 3, set by hand in the Administration View on four buttons and never moved by marks, with Claude writing the blank comments. Judges are never offered that assessment. Descriptors are on eVals Settings → Participation | done |
| AI comment summaries | Claude condenses each attendee's positive and constructive comments into 25 words or fewer, in batches, resuming where it left off if it runs out of time | **Not ported** | |
| Writing final scores to history | Writes BTC/INT score, date and per-form scores back to Bootcamp_History | **Ported.** Release Bootcamp Scores and Release Intermediate Scores on Reporting → Bootcamp write the active bootcamp's start date, the mean of each attendee's assessment averages and each assessment's average to their employee row's history, which moves them on a stage on the active bootcamp's Cohort tab. An administrator's later edit to a released assessment rewrites the row. the active bootcamp's Cohort tab no longer has the Load Final Scores buttons | done |
| Entrance and exit exams | Exam percentages are entered on the attendee tabs | **Not ported** | |

## Communication and integrations

| Feature | What the Sheet does | Status in harnessevents | Decision |
| --- | --- | --- | --- |
| Slack message builder | Fills the Feedback tab's template with each attendee's values and score lines; a 4 adds the positive comment, a 1–2 the constructive one. Copies the message and the management chain to paste into Slack | **Not ported.** When it is, each team's message goes to the management chain plus the Additional Slack Contacts | |
| Slack channel creation | Creates or finds a private channel, invites attendees by email and makes some of them channel managers | **Replaced.** harnessevents keeps public channels instead: `sales-bootcamp-{mon}-{yyyy}` and `se-bootcamp-{mon}-{yyyy}`, and the `-intermediate-` pair, named from the active bootcamp's start date. The sync runs after each scheduled HiBob sync, or from Scheduler → Active bootcamp → Slack. `sales-` channels take the Cohort tab's Sales and Engineers and the Bootcamp Contacts; `se-` channels take its Engineers and the Engineer Contacts (Scheduler → Active bootcamp → Additional Channel Contacts). Undecided people are left out. It removes only people it invited. It makes no one a channel manager | done |
| Mindtickle assessments | Signs in to Mindtickle, looks up users and lists the Config tab's assessment series | **Not ported.** It only logged results; it was never finished | |
| BigQuery | Upserts rows into `sales-209522.enablement.events` by email | **Not ported.** Only test functions called it | |
| HiBob code maps | Static department and title code maps (`hibob_mapping.js`) | **Not needed.** The sync asks HiBob for readable labels | |

## Only in harnessevents

These have no counterpart in the Sheet:

- A log of every HiBob sync, and a lock so only one runs at a time.
- HiBob's full record for each employee.
- The Organization Leader as a setting rather than code.
- Admin Settings' Employees and Organization tabs.
- Title lists with bulk paste, and a list of the org's titles on no list.
- Stage and track counters on the Cohort tab that filter its one table.
- A track set by hand: an administrator can put anyone on any track from the Cohort tab, and it holds through every sync until handed back to the rules.
- Bootcamp scheduling.
- A schedule builder that catches a person or room booked twice across the four tracks.
- Roles that decide who can see and change each page.
- An audit record of every change.
- Paging on every table, and an API with personal access tokens.

## Before retiring the Sheet

The Sheet's script has four credentials written into its source:

- an Anthropic API key
- the HiBob service-user token
- a Mindtickle API key and secret
- a Slack bot token

Anyone who can edit the Apps Script project can read them. Rotate them when the Sheet is retired, and sooner if the HiBob service user is the one harnessevents uses.
