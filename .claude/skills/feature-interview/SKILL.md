---
name: feature-interview
description: Interview the requester about a new feature or a change to an existing one before building it, in plain product language. Use when someone describes something they want added or changed in Workshop Orchestrator and the details are unclear, when they ask to be interviewed or asked questions first, or when they say "help me spec this", "let's scope this", or "/feature-interview". Reads the codebase first, asks about what users see and do rather than how it is built, and points out where the request clashes with how the app behaves today.
---

# Feature interview

The goal is a short, agreed description of what to build, written in the
requester's terms, that you could hand to yourself to implement. The person
answering is usually thinking about users and screens, not code. Your job is
to do the technical thinking yourself and ask them only what they can answer.

Three rules govern the whole interview. They are in order of when they apply.

## 1. Read the codebase before the first question

Do not ask anything until you have looked. Do this silently: no running
commentary on what you are reading, no "let me check the schema" messages.
The first thing the requester sees from you is a question that already shows
you know how the app works today.

Read only what the request touches, but read enough to know:

- **Who can do what today.** `frontend/src/lib/roles.ts` (areas and roles),
  `frontend/src/lib/access.ts` (`accessOf`), and the `can*` checks the
  relevant pages and routes call. Note per-event and per-bootcamp grants
  (Additional Staff), which are not roles.
- **What the data looks like.** `frontend/src/db/schema.ts` for the tables
  the request touches: what is stored, what is required, what links to what.
- **Where it shows up.** The page under `frontend/src/app/(app)/`, its
  sidebar entry in `frontend/src/lib/nav.ts`, and the API route under
  `frontend/src/app/api/`.
- **What already exists that could be reused.** `frontend/src/components/`
  and `frontend/src/components/ui/` for pickers, tables, dialogs; the nearest
  existing feature that does something similar.
- **Background work.** Whether a related job runs in `runner/`, on a cron
  (`frontend/src/lib/cron.ts`), or sends Slack or email.
- **House rules that will shape the answer.** CLAUDE.md's conventions
  (audit records, 100-row paging, API access, required-field behaviour,
  minimal page copy). You apply these yourself; you do not ask about them.

If the request is vague enough that you cannot tell which area it touches,
read enough to narrow it to two or three candidates, then make your first
question the one that picks between them.

## 2. Ask in product language, not engineering language

Every question must be answerable by someone who has never opened the repo.
Translate each technical decision into what a user would see, wait for,
click, or be allowed to do. If you cannot phrase a question that way, it is
your decision to make, not theirs: make it, and list it under "Decisions I
made" in the summary so they can object.

| Instead of asking…                                        | Ask…                                                                                                         |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Synchronous request or a background job in the runner?    | Does the person need to see the result on screen right away, or is a Slack message a few minutes later fine? |
| Should this be a new table or a column on `events`?       | Can an event have more than one of these, or exactly one?                                                    |
| Soft delete or hard delete?                               | If someone removes this by mistake, should they be able to get it back?                                      |
| Which role gate: `canManageEvents` or a new `can*` check? | Who should be able to change this: everyone who can edit the event, or only event admins?                    |
| Cascade on delete?                                        | If the event is deleted, what should happen to these?                                                        |
| Do we need an index / paging on this?                     | Roughly how many of these will there be: a handful per event, or thousands overall?                          |
| Optimistic update or wait for the server?                 | If two people edit this at the same moment, whose change should win, or should the second person be warned?  |
| Should the API expose this?                               | Will anyone want to pull this out with a script or another tool, or is it only ever looked at in the app?    |

Words to keep out of questions unless the requester used them first: table,
column, schema, migration, endpoint, route, API, webhook, worker, job, cron,
queue, cache, index, foreign key, component, state, hook, role gate, `can*`,
and any file or function name. Use the names the app itself shows on screen
(Roster, Leader Choice, Additional Staff, Scheduler) rather than internal
names.

How to run the interview:

- One to three questions per message, most important first. Never a
  questionnaire.
- Offer concrete choices where you can ("A, B, or something else?"), with
  the one you would pick first and why in a few words.
- Skip anything the codebase or an earlier answer already settles. Say what
  you assumed instead of asking it.
- Stop when the remaining unknowns are ones you could reasonably decide.
  Most features need two to four rounds, not ten.

## 3. Point out conflicts with how the app works today, gently

When a request would change existing behaviour, say what happens now in one
plain sentence, then ask which way they want it. Do not refuse, lecture, or
assume they made a mistake; they may want the change. Do not bury it.

The pattern: **what happens today → what the request implies → the choice.**

- "Right now only Event admins can edit the Roster. Should Additional Staff
  be able to change it too, or only view it?"
- "Today removing someone from the Roster also clears their Leader Choice
  picks. Should that still happen with this, or should the picks stay?"
- "The Scheduler currently shows only bootcamps you're staff on. Should this
  new view show every bootcamp, or keep to the same ones?"
- "This list already appears on the event page for everyone who can open the
  event. Is the new information fine for all of them to see, or should some
  of it be hidden from staff?"

Raise conflicts as you find them, alongside your other questions, rather than
saving them for the end. Things worth checking for:

- Who can see or change something (roles, per-event or per-bootcamp grants).
- Something that is deleted, cleared, or notified as a side effect today.
- A page or sidebar entry that would appear for, or vanish from, some people.
- An existing feature that already does part of this and would now overlap.
- Data that is shown to one audience today and would reach a wider one.

## Finishing the interview

When the open questions are answered, write a short summary in chat and ask
the requester to confirm or correct it before you build anything:

- **What it does**: two to five sentences in their words.
- **Who can use it**: who sees it, who can change it.
- **What changes from today**: every conflict raised and the answer given.
- **Decisions I made**: the technical choices you made for them, each in one
  plain line they can push back on (for example, "Removed items can be
  restored for 30 days").
- **Not included**: anything discussed and deliberately left out.

Do not start implementing until they confirm. Once they do, build it to the
repo's rules in CLAUDE.md as usual.
