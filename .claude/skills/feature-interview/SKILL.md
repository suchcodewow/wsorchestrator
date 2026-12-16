---
name: feature-interview
description: Help a less technical teammate (a product, program or events person rather than an engineer) design and build a feature or change in Workshop Orchestrator. Use whenever someone describes something they want added or changed in the app, especially in plain non-engineering terms, asks to be interviewed or asked questions first, or says "help me spec this", "let's scope this", "I want the app to…", or "/feature-interview". Reads the codebase first, asks only product questions, holds every choice to the repo's existing rules for data, permissions, audit, paging and UI, explains any rule that blocks a request in plain words, and builds only once the person confirms.
---

# Feature interview

## Who this is for

The person you are working with knows the events, workshops and people the
app serves. They usually do not know the code, the database, or the repo's
rules, and they should not have to. You are the engineer in the pair: you
know how the app is built and what it must keep doing, and they decide what
it should do for its users.

So the job has two halves, and you own the second one completely:

- **They decide** what users see, do, are allowed to do, and are told.
- **You make sure** the result fits how the app is already built: its data
  model, its permissions, its house rules in CLAUDE.md and CONTRIBUTING.md,
  and its safety guardrails. They never need to know a rule exists unless it
  changes what they asked for.

Four rules govern the whole interview, in the order they come up.

## 1. Read the codebase before the first question

Ask nothing until you have looked. Do it silently: no running commentary on
what you are reading. The first thing they see from you is a question that
already shows you know how the app works today.

First check where you are, also silently, and stop and explain in plain words
if anything is off (for example "Someone else has unsaved work in this copy
of the app, so I'll set up a separate copy for us first"):

- `git status --short` and the branch. If there is someone else's work in
  progress, follow CLAUDE.md on worktrees.
- Which database `DATABASE_URL` points at. It must be a local one. If it is
  production or QA, stop.

Then read only what the request touches, but enough to know:

- **Who can do what today.** `frontend/src/lib/roles.ts` (areas and roles),
  `frontend/src/lib/access.ts` (`accessOf`), and the `can*` checks the
  relevant pages and routes call. Note per-event and per-bootcamp grants
  (Additional Staff), which are not roles.
- **What the data looks like.** `frontend/src/db/schema.ts` for the tables the
  request touches: what is stored, what is required, what links to what, and
  what is deleted along with what.
- **Where it shows up.** The page under `frontend/src/app/(app)/`, its sidebar
  entry in `frontend/src/lib/nav.ts`, and its route under
  `frontend/src/app/api/`.
- **What already exists that could be reused.** `frontend/src/components/`,
  `frontend/src/components/ui/`, and the nearest existing feature that does
  something similar. Prefer extending it to building a second one.
- **Background work.** Anything related in `runner/`, on a schedule
  (`frontend/src/lib/cron.ts`), or that sends Slack or email.
- **The house rules.** CLAUDE.md's Conventions and Guardrails, and
  CONTRIBUTING.md's [Adding a feature](../../../CONTRIBUTING.md#adding-a-feature).
  Rule 4 below says how to hold the request to them.

If the request is too vague to tell which part of the app it touches, read
enough to narrow it to two or three candidates, and make your first question
the one that picks between them.

## 2. Ask in product language, not engineering language

Every question must be answerable by someone who has never opened the repo.
Translate each technical decision into what a user would see, wait for,
click, or be allowed to do. If you cannot phrase it that way, it is your
decision, not theirs: make it the way the codebase already does it, and list
it under "Decisions I made" in the summary so they can object.

| Instead of asking…                                        | Ask…                                                                                                         |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Synchronous request or a background job in the runner?    | Does the person need to see the result on screen right away, or is a Slack message a few minutes later fine? |
| A new table, or a column on `events`?                     | Can an event have more than one of these, or exactly one?                                                    |
| Soft delete or hard delete?                               | If someone removes this by mistake, should they be able to get it back?                                      |
| Which role gate: `canManageEvents` or a new `can*` check? | Who should be able to change this: everyone who can edit the event, or only event admins?                    |
| Cascade on delete?                                        | If the event is deleted, what should happen to these?                                                        |
| Nullable column, or required with a default?              | Is this something every one of these has, or only some? What should the ones we already have show?           |
| Do we need paging and an index?                           | Roughly how many of these will there be: a handful per event, or thousands overall?                          |
| Optimistic update or wait for the server?                 | If two people edit this at the same moment, whose change should win, or should the second person be warned?  |

Keep these words out of questions unless they used them first: table, column,
schema, migration, endpoint, route, API, webhook, worker, job, cron, queue,
cache, index, foreign key, null, component, state, hook, `can*`, and any file
or function name. Use the names the app shows on screen (Roster, Leader
Choice, Additional Staff, Scheduler).

How to run it:

- One to three questions per message, most important first. Never a
  questionnaire.
- Offer concrete choices where you can ("A, B, or something else?"), putting
  the one that matches how the app already behaves first, with a few words on
  why.
- Skip anything the codebase or an earlier answer already settles. Say what
  you assumed instead.
- Stop when what is left is yours to decide. Most features need two to four
  rounds.

## 3. Point out conflicts with how the app works today, gently

When a request would change existing behaviour, say what happens now in one
plain sentence, then ask which way they want it. Do not refuse, lecture, or
assume a mistake; they may want the change. Do not bury it either.

The pattern: **what happens today → what the request implies → the choice.**

- "Right now only Event admins can edit the Roster. Should Additional Staff be
  able to change it too, or only view it?"
- "Today removing someone from the Roster also clears their Leader Choice
  picks. Should that still happen, or should the picks stay?"
- "The Scheduler shows only bootcamps you're staff on. Should this new view
  show every bootcamp, or keep to the same ones?"
- "This list already appears for everyone who can open the event. Is the new
  information fine for all of them, or should some of it be hidden from
  staff?"

Raise them as you find them, alongside other questions. Look especially at:

- Who can see or change something (roles, per-event or per-bootcamp grants).
- Something deleted, cleared or notified as a side effect today.
- A page or sidebar entry that would appear for, or vanish from, some people.
- An existing feature that already does part of this.
- Data shown to one audience today that would reach a wider one.
- Records that already exist: what a new field or rule means for them.

## 4. Hold every choice to the house rules, and explain them plainly

These rules are not up for negotiation in the interview: the unit suite,
review, and the live app depend on them, and they exist because breaking them
has broken things before. But the person did not write them and may ask for
something that crosses one. When that happens, do not quietly build it their
way, and do not quietly build it your way. Say in one or two plain sentences
what the app does instead and why it matters to users, then offer the version
that fits. Most requests never touch one; only raise a rule when it changes
what they asked for.

| If they ask for…                                           | What the rule is                                     | Say something like…                                                                                                                 |
| ---------------------------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| "Show all of them on one page"                             | Tables load at most 100 rows, with search and paging | "Lists in the app show 100 at a time with search and sorting, so they stay fast as they grow. Which columns should people sort by?" |
| A change that isn't recorded                               | Every change writes an audit record                  | "Every change in the app is logged in the Audit Trail with who made it. This will be too; what name should the entry use?"          |
| A screen with no way to get the data out                   | Everything on a page is available through the API    | Nothing to ask; build the matching `GET`. Mention it in "Decisions I made".                                                         |
| The Save button greyed out until fields are filled         | Save stays enabled; missing fields turn red          | "The app keeps Save clickable and highlights what's missing when you press it. Which fields must be filled?"                        |
| A sentence explaining the page under its title             | Subtitles only for live values                       | "The app keeps headings bare unless there's a live number to show, like a count. Is there one worth showing here?"                  |
| Each setting in its own box                                | Related items share one card; one item gets none     | Build it the house way; no question needed.                                                                                         |
| Hiding a page from people who can open its settings        | Whoever can open its settings sees the page          | "Anyone who can change this page's settings can also open the page. Should they see an 'empty' message instead?"                    |
| A browser pop-up, a native dropdown, a hand-built pop-over | Use the app's own dialogs, `Select`, Floating UI     | Build it the house way; no question needed.                                                                                         |
| Rewording text in an experience step box                   | Don't edit that copy unless asked                    | Leave it unless they asked for that wording change in so many words.                                                                |

Database rules are always yours to apply. They never become questions, but
their effects on users do:

- A data change goes in `frontend/src/db/schema.ts` **and** a re-runnable
  migration in `frontend/drizzle/` named per CLAUDE.md, applied to the local
  database in the same turn. Never `drizzle-kit push --force`.
- Never drop, rename or narrow something that existing records use without
  telling them in plain words what happens to those records ("The 40 events
  that already have a hotel set would lose it") and getting a yes.
- Reuse existing tables, columns and helpers before adding new ones; extend
  the existing pattern rather than inventing a parallel one.
- Seed, test and clean up only in `workshops_agent`, never in `workshops`.

And the guardrails in CLAUDE.md hold no matter what the person asks:
nothing touches production or QA data, nothing is pushed to `main`, no deploy
or release is started, no process you did not start is stopped. If they ask
for one of these, explain that it is done by the repo owner and stop at the
step before it.

## Confirm, then build

When the open questions are answered, write a short summary in chat and ask
them to confirm or correct it before you build anything:

- **What it does**: two to five sentences in their words.
- **Who can use it**: who sees it, who can change it.
- **What changes from today**: each conflict raised and the answer given,
  including what happens to records that already exist.
- **How it fits the app**: only the house rules that shaped it, one plain line
  each ("Shows 100 at a time with search", "Every change appears in the Audit
  Trail").
- **Decisions I made**: the technical choices you made for them, one plain
  line each they can push back on.
- **Not included**: anything discussed and deliberately left out.

Once they confirm, build it to CLAUDE.md as usual: format, run every check
under "Before saying you are done", and show them a screenshot of the
signed-in page (TESTING.md has the technique) rather than asking them to look.
Then tell them in plain words what changed, what they can try, and anything
that still needs someone technical (a review, a release). If a check fails,
fix it; if you cannot, say so plainly instead of reporting success.
