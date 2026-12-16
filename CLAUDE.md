# Working in this repo

Guidance for AI coding agents. Humans: [CONTRIBUTING.md](CONTRIBUTING.md) is the
one to read.

## Offer the feature interview first

Many people who open this repo are not engineers: they run events, workshops
and training, and they want the app to do something new. In your first reply
of a session, if the person asks for a feature or a change in plain product
terms ("I want the Roster to…", "can we add…", "attendees should be able
to…"), or simply says hello or asks what you can help with, offer the
`feature-interview` skill before doing anything else. One or two sentences,
for example: "I can walk you through this with a few plain-language questions
first, then build it to fit how the app already works. Want to do that?" If
they say yes, invoke it. If they decline, or are clearly an engineer asking for
a specific code change, carry on normally and don't offer it again that
session. Anyone can also start it themselves with `/feature-interview`.

## Getting a working checkout

`frontend/` is the Next.js app and owns the database schema; `runner/` is the
Cloud Run job that provisions workshops; `infra/admin/` is the control-plane
Terraform. From a fresh clone:

```bash
cd frontend && npm install && npm run dev:setup   # .env, Postgres, both local databases
cd ../runner && npm install
```

`dev:setup` is safe to re-run: it creates what is missing and leaves any
database that already has tables alone. After it, every check under
[Before saying you are done](#before-saying-you-are-done) passes with **no
credentials at all**. If one fails on an untouched checkout, the setup is
wrong, not the code; say so rather than working around it.

What a contributor's machine usually does _not_ have: Google OAuth values in
`.env`, `infra/admin/terraform.tfvars` (which holds the Harness PAT), and
gcloud access to production. Without OAuth you cannot sign in through the
browser; to see a signed-in page, use the session-row technique in
[TESTING.md](TESTING.md#a-screenshot-of-a-signed-in-page). Anything in
`docs/harness.md` or `docs/operations.md` that needs the others is for someone
who holds them. Say what you need and stop; do not look for a credential
elsewhere.

**Anything that needs a gcloud login uses a service-account key, not a
person's login.** That covers `gcloud`, `cloud-sql-proxy`, `scripts/with-db.sh`
and tofu. A user login is re-challenged by Workspace every 16 hours, so a
non-interactive run dies with "Reauthentication failed". The keys don't expire:

| Environment | Key file                                     | Service account                     |
| ----------- | -------------------------------------------- | ----------------------------------- |
| Production  | `~/.config/gcloud/workshop-tf-admin.json`    | `tf-admin-sa@administration-459416` |
| QA          | `~/.config/gcloud/workshop-tf-admin-qa.json` | `tf-admin-qa@harnessevents-qa`      |

Set the key on each command, for gcloud and for the proxy:

```bash
K=$HOME/.config/gcloud/workshop-tf-admin.json; CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE=$K GOOGLE_APPLICATION_CREDENTIALS=$K PROJECT=administration-459416 ./scripts/with-db.sh "…"
```

If the key file isn't there, stop and tell the person to ask the repo owner for
it. Don't fall back to their own login, and don't create a key. Never print or
copy a key's contents. Each key holds owner on its project, and having one
doesn't make a production or QA change any less something the user must ask
for.

### Reading production data (a worked recipe)

Questions like "what did person X do in production" are answered by a
read-only query through `scripts/with-db.sh`. It finds the instance, fetches
the credentials from Secret Manager, opens `cloud-sql-proxy` on `:6543`, runs
your command with `DATABASE_URL` set, and shuts the proxy down. Needs
`cloud-sql-proxy` v2 and `gcloud` on PATH, plus the production key above.

1. Write a small script outside the repo (the scratchpad) that uses the
   frontend's `pg`: `require('<repo>/frontend/node_modules/pg')`, then
   `new pg.Client({ connectionString: process.env.DATABASE_URL })`.
2. Run it from `frontend/`, with the key set as in the block above:
   `…PROJECT=administration-459416 ../scripts/with-db.sh "node <script>.js"`.
3. Make the first query `select current_database(), inet_server_port()`. On
   production it returns `workshops` with a null port; that is the proof you
   are not on the local database.
4. Filter the proxy's own log lines with `grep -v "^20[0-9][0-9]/\|^>>"`.
5. Read only. Select statements, no writes, and say in your answer that you
   only read.

Tables worth knowing, with columns as in `frontend/src/db/schema.ts`
(check there before guessing; `employees` has `full_name`, not `name`):

- `audit_events` has who did what and when: `actor_email`, `action` (such as
  `PUT /api/events/{id}/leader-choice`, `auth.sign-in`), `summary`, `detail`
  (the request body), `outcome`, `at`. Start here for "what did they do".
- `events`, `event_tracks`, `event_roster`, `event_roster_tracks`,
  `event_track_leaders`, `event_leader_choices` for events and Leader Choice.
- `employees` has `reports_to_email` and `company_chain` (`;`-joined managers).
  Someone's org is where `';'||company_chain||';' like '%;leader@harness.io;%'`.

**If the connection fails, check Zscaler first.** Harness laptops run Zscaler,
which can block or break traffic to Google APIs and to Cloud SQL's port 3307.
Look for these symptoms: `cloud-sql-proxy` hangs at "Authorizing" or exits
without ever printing "ready for new connections", `Waiting for proxy...` times
out, `gcloud` or the proxy reports TLS or certificate errors (`x509`, "unknown
authority"), or a `dial tcp … i/o timeout`. Ask the person to check whether
Zscaler is on and, if so, pause it or switch it off and retry before debugging
anything else. If that fixes it, tell them so others can learn from it. (This
list is from how Zscaler is expected to fail; the recipe above worked without
it being a problem, so correct this note with the real error text the first time
someone hits it.) A missing or expired key looks different: see the key rules
above, and never fall back to a personal login.

Before investigating a failure in the deployed app, read
[Known issues](docs/operations.md#known-issues). Several things that look broken
are expected or were deliberately left alone.

## Guardrails

These are the mistakes that have actually been made here, each of which
destroyed work or broke something live.

**The local `workshops` database is not scratch space.** It holds real authored
workshops and lab guides. Use **`workshops_agent`** for anything you seed,
mutate, or clean up. Never run an unqualified `DELETE` or `TRUNCATE` against
`workshops`; if a test must touch it, delete only rows by the ids that test
created.
`npm run db:import-production` replaces `workshops` with production's data
and reads production to do it; run it only when the user asks.

**Verify which database you are on rather than inferring it from `lsof`.** On a
Colima machine the local Postgres shows up as an `ssh` process on `:5432` — that
is the VM's port-forward, not a foreign tunnel. A `cloud-sql-proxy` on `:5433`
or `6543`+ is **production**. Confirm with a query:

```bash
node -e "const pg=require('pg');(async()=>{const c=new pg.Client({connectionString:process.env.DATABASE_URL});await c.connect();console.log((await c.query('select current_database(), inet_server_port()')).rows);await c.end();})()"
```

**Never kill a process you did not start.** Port 3000 is usually a developer's
own dev server. A port collision is not evidence the process is yours. Start
test servers elsewhere: `npm run dev -- -p 3100`.

**Other sessions share this working tree.** Another agent — or a person — may
have uncommitted edits in the same checkout. So:

- Run `git status --short` before reverting anything.
- Stage **explicit paths**. Never `git add -A`.
- Never `git checkout -- <dir>` on a shared path; uncommitted work is not
  recoverable from the reflog.
- If a file holds both your change and someone else's, leave it out of your
  commit and say so in the message.

**Start in the main checkout; open a worktree only for work alongside it.**
The first change in a session goes in the main checkout, on a branch cut from
`main` (the pull-request rule below still applies). Check first that nothing
is under way there: `git status --short` is clean, the branch is `main` or
holds only merged work, and no dev server or other session is running from
it (`lsof -a -d cwd | grep <checkout>`). If something is, or another piece of
development starts in a new window while this one is open, put the new work in
a worktree instead. A worktree for every change only leaves stale checkouts
and databases to clean up.

**A worktree you create gets its own database before anything runs in it.**
Every checkout pointed at `workshops` shares one schema, so a branch's
migrations would reach every other checkout's server, and theirs yours. After
`git worktree add` (or `EnterWorktree`), and before `npm run dev`, a test, or
anything else that reads `DATABASE_URL`:

```bash
cd <worktree>/frontend && npm install && npm run db:worktree
```

It copies the main checkout's `.env` and database into `workshops_wt_<branch>`,
repoints the worktree's `.env`, and applies the branch's migrations; see
[Working in a git worktree](CONTRIBUTING.md#working-in-a-git-worktree). Never
point a worktree at `workshops` itself. When you remove a worktree you made,
run `npm run db:worktree:drop` in it first; it drops only `workshops_wt_*`.
The copy is disposable: nothing in it is merged back, so tell the user before
they author anything there they mean to keep.

**Work on a branch and open a pull request. Never push to `main`.** A merge to
`main` deploys QA (https://qa.harnessevents.io): it applies `qa_control_plane`,
migrates QA's Cloud SQL, and rolls QA's Cloud Run. The GitHub ruleset lets
repository admins bypass the PR requirement, and the credentials on this
machine may belong to one. That bypass is for the owner, not for you. Push a
branch, run `gh pr create`, and stop there unless the user says to merge.

**Production is released by a person, not by you.** `deploy_production` copies
the image QA built into production. It has no approval stage, so **starting it
is releasing**: once preflight passes it migrates production's database and
rolls production's Cloud Run. Do not start `deploy_production` unless the user
asks you to in so many words. The Harness PAT on this machine is the owner's
own, so a run you start is recorded as theirs. Do not change the ruleset or
who can run `deploy_production` either. The full flow is in
[docs/environments.md](docs/environments.md).

A merge can also release. `deploy_qa` starts `deploy_production` when the
merged commit's message ends with the trailer `Release: production` and the
merger is in `release_mergers`. A merge you make or auto-merge you enable with
the owner's `gh` login counts as the owner's, so that check does not stop you.
Never write `Release: production` or `Release-Infra:` in a commit, a squash
message or a PR body unless the user asks for that release in so many words.
Before you merge or enable auto-merge on a PR, check its commits for either
line and tell the user if you find one; the squash message picks it up from
any commit on the branch. Never edit `release_mergers` or use
`deploy_production_trigger_token`. See
[Releasing from a merge](docs/environments.md#releasing-from-a-merge).

When the user does ask ("merge this and release it to production"), put the
trailer in the squash message you set when enabling auto-merge. Keep it out of
the branch's commits and the PR body, so it reaches only the merge they asked
for:

```bash
gh pr merge <n> --auto --squash --subject "<title> (#<n>)" --body-file msg.txt
```

`msg.txt` is the summary, a blank line, then one final paragraph holding every
trailer: `Co-Authored-By: …`, `Release: production`, and `Release-Infra: false`
when nothing under `infra/` changed since production's last release (the
default, true, runs `tofu apply` on production). Before enabling, check it with
`git interpret-trailers --parse < msg.txt`. Afterwards, read it back from
`gh pr view <n> --json autoMergeRequest`.

After the merge, `deploy_qa` takes 10–15 minutes. `QueuedGlobalInfraCapacityReached`
only means it is waiting for a build machine. Its Release Production stage
starts a `deploy_production` run whose notes name the PR and the merger,
recorded as the `deploy_production_trigger` service account. Watch that run to
its end and tell the user how it finished. If a stage failed, say so; do not
start `deploy_production` again yourself.

**QA is not a sandbox either.** It shares the Harness account, the AWS
organization, the Azure subscription and the Google Workspace with production.
A QA workshop run creates real orgs, accounts and users. Prefer Azure or GCP
runs: AWS limits how many accounts can be closed each month. **Never copy production data into QA's database.** QA's
reaper would then tear down production's live workshops, because the accounts
are shared. The only exception is the import on QA's Backups page, which a
person starts; do not start one yourself, and do not restore a production
backup into QA any other way.

**Do not run a deploy pipeline to test something.** Run `verify` on your branch,
or `deploy_qa` by hand with `deploy=false` and `apply_infra=false`. Each deploy
pipeline has a Queue step, so a second run waits rather than fighting the
first over the same OpenTofu workspace and database.

# Codebase Merging & Integrity Rules

- NEVER overwrite, delete, or drastically refactor existing architectural patterns, helper functions, or utility classes unless explicitly directed. Always search the codebase for existing implementations before writing new logic.
- COMPLIANCE: All new code additions must exactly adhere to the established design patterns, linter configurations, and file structuring already present in the repository.
- TEST PRESERVATION: You must verify that existing unit tests still pass before modifying any file. If code changes alter an existing implementation, update the associated test file instead of bypassing it.
- REDUNDANCY CHECK: Before introducing new dependencies or large helper files, cross-reference existing modules to see if the capability already exists.

## Conventions

**Run Prettier on every file you create or edit.** `frontend` and `runner` each
have `.prettierrc.json` (`printWidth` 140) and `npm run format -- <paths>` /
`npm run format:check -- <paths>`; the whole codebase was formatted with it, so
a file you touched that fails `format:check` is your change's fault. Use the
project's script, never a bare `npx prettier` (Prettier's defaults rewrap at
80 columns), and name paths rather than `.`, so a stray file or generated
output is left alone. Format before the checks under
[Before saying you are done](#before-saying-you-are-done).

**Use Tailwind v4's canonical utility names, not the v3 aliases.**
`frontend` is on `tailwindcss: ^4.0.0`, which renamed several utilities and
kept the old ones only as deprecated aliases (`break-words` →
`wrap-break-word`, `flex-shrink-*` → `shrink-*`, `flex-grow-*` → `grow-*`,
`overflow-ellipsis` → `text-ellipsis`). Write the v4 name in new or edited
JSX; don't reintroduce the alias just because it still compiles.

**A `schema.ts` change must be applied to the local database in the same
turn.** Code reading a column the local database lacks fails at _runtime_;
`npm run typecheck` passes and the developer finds out by hitting a broken page.
`npm run dev` applies every migration to the local container before it starts,
but a server that is already running does not. Run the new
`frontend/drizzle/*.sql` (they are written to be re-runnable) rather than
`drizzle-kit push --force`, which drops things.

**A `schema.ts` change must also be paired with a migration in
`frontend/drizzle/`**, or it never reaches QA or production — the pipelines run
the `.sql` files and never `db:push`. Name it
`$(date -u +%Y%m%d%H%M%S)_what_it_does.sql`, never the next number after
`0063_`; `test/unit/migrations.test.ts` enforces it, and why is in
[Naming a migration](CONTRIBUTING.md#naming-a-migration).

**The Harness pipelines are stored inline and mirrored in
`infra/admin/pipelines/`** (`verify.yml`, `deploy-qa.yml`,
`deploy-production.yml`). Update Harness and the mirror in the same change, or
the change either does not run or is invisible to review. Editing
`deploy-production.yml` is a production change: say so in the PR.

**`infra/admin` serves both environments.** Anything environment-specific is a
variable. Production's value is the default; QA's is set on `qa_control_plane`.
Never hard-code `administration-459416` or `harnessevents.io` in a new
resource. A `.tf` change reaches QA on merge but reaches production only when
`deploy_production` runs with `run_infra=true`.

**Every feature meets three requirements**, set out in
[CONTRIBUTING.md](CONTRIBUTING.md#adding-a-feature):

- It can be reached through the API.
- Every action it adds writes an audit record.
- Every table it adds fetches at most 100 rows per query.

In practice:

- Wrap each `POST`, `PATCH`, `PUT` and `DELETE` handler in `audited`
  (`frontend/src/lib/audit.ts`) and name its target with `noteAudit`. Actions
  outside a route call `recordAudit`, or `recordRunAudit` in the runner.
- Back each table with a `ListSpec` in `frontend/src/lib/list-specs.ts`, a list
  function built from `paging.ts` and `paging-sql.ts`, and the controls in
  `frontend/src/components/data-table.tsx`.
- Never load every row and filter or sort it in the browser. Neither the
  unit suite nor review catches that, so it falls to you.

**A new API route goes through `requireCaller`** (`frontend/src/lib/api-auth.ts`)
so that a personal access token works on it as well as a session. Call `auth()`
directly only for the session-only kinds listed in [docs/api.md](docs/api.md),
and mark those `sessionOnly` in the e2e matrix. A page that shows data needs a
`GET` that returns the same data. Every route also needs an entry in
`frontend/src/lib/api-reference/`, which is published at `/api`. The unit suite
fails until that entry exists, so describe the handler as it actually behaves.

**Whoever can open a page's settings sees the page itself.** A sidebar entry
with a `settings` href is visible to everyone who sees that settings entry, and
its page opens for them, even when there is nothing in it for them: show why
("No Tests currently assigned to you.") rather than hiding the entry or
answering 404. A page that vanishes while its settings stay is confusing.
`test/unit/nav.test.ts` checks every entry against every combination of roles,
and the e2e matrix checks the page opens.

**A page that needs more room than the reading column uses `WideView`.**
The shell wraps every page in `max-w-6xl`. A map, a wide table or a canvas
that gains from the browser's width wraps its content in `WideView`
(`frontend/src/components/wide-view.tsx`), which spans 95% of the space beside
the sidebar. Don't widen the shell or hand-roll a breakout; the Mimir map page
is the shape to copy.

**A heading's subtitle must earn its place with a live value.** A `<p>` under
an `<h1>`/`<h2>`/`<h3>` stays only if it leads with or consists of something
that changes at runtime — a count, a timestamp, a configured value, a name.
Prose that only explains what the page is or how it works, with nothing live
in it, gets deleted rather than written in the first place; don't reach for a
subtitle to restate what the heading and the surrounding controls already
make obvious. `frontend/src/app/(app)/admin-settings/employees/employees-table.tsx`
("N active employees, as of the HiBob sync on {date}") is the shape to copy;
a page like the old `frontend/src/app/(app)/settings/layout.tsx` ("Configuration
for running events, visible only to administrators.") is the shape to avoid.

**Group related items in one card with separators, not a stack of cards.**
A run of checks, settings or steps that belong together goes in a single
bordered card whose rows are split by `divide-y`, each row padded on its own
and kept compact: `px-5 py-2.5`, with a row's label and its live value on one
line where they fit rather than stacked. Don't give each item its own `rounded-2xl border` card with
`space-y-*` between them: the gaps and repeated borders spread one task across
the page. `frontend/src/app/(app)/me/check-pc/check-pc-view.tsx` is the shape
to copy. Separate cards are for things that really are separate, such as a
status banner above the list.

**A single item gets no box.** A card, bordered list or section header earns
its border only when it holds two or more rows. One setting, one field or one
person sits plainly in the form with its own label: the Hotel choice on an
event is a checkbox line, not a card titled "Hotel" around it. A list that
can hold one or many, such as an event's Additional Staff, draws its border
only once it has a second row. Keep a picker or field with a suggestion list
outside any box with `overflow-hidden`, which clips the list.
`frontend/src/app/(app)/events/event-dialog.tsx` is the shape to copy.

**A table row that opens something is clickable across its whole width.**
If a row's name links to a detail page or opens an edit dialog, a click
anywhere on the row must do the same, not just on the name. Give the `<tr>`
`LINK_ROW` and `onClick={rowLink(href)}` from `useRowLink`
(`frontend/src/components/data-table.tsx`); pass a function instead of an href
for a dialog. Keep the `<Link>` in the first cell for keyboard and
middle-click, styled `group-hover:underline`. Buttons, checkboxes and other
links in the row keep their own behaviour without any extra work.
`frontend/src/app/(app)/scheduler/scheduler-view.tsx` is the shape to copy.

**Every popup is placed by Floating UI, never by hand.** A tooltip, popover,
menu or suggestion list must stay on screen near any edge, so none is placed
with `getBoundingClientRect` arithmetic or hung off its trigger with
`top-full`. Where the trigger is a React element, use the Radix-based
`Tooltip`, `DropdownMenu` or `Dialog` in `frontend/src/components/ui/`, which
already do this. Otherwise call `anchorFloating` (`frontend/src/lib/floating.ts`):
it flips, shifts, caps the height and follows scrolling. A suggestion list
under a field uses `useAnchoredToParent`
(`frontend/src/components/use-anchored.ts`), which keeps the list in the DOM so
a dialog still counts it as inside. `frontend/src/components/employee-picker.tsx`
is the shape to copy for a list, and `frontend/src/app/(app)/coach-canary/map/map-view.tsx`
for a hover popup.

**A Save / OK / Create button is never greyed out for a missing field.** Leave
it enabled. Clicking it with something required missing or invalid does not
submit: every such field goes red (`aria-invalid`) and shakes once, and so does
any tab that holds one. This is `useRequiredCheck`
(`frontend/src/components/use-required-check.ts`): build a `Set` of the missing
field ids, then `check.flag(id)` and `wrapperClassName={check.shake(id)}` on
each field, `check.tab(bad)` on a tab, and `onSubmit={check.submit(save)}` (or
`onClick={() => check.run(save)}`) on the form. Keep `disabled` only for
`pending`/`busy` and reasons that are not a field (a limit reached, nothing
changed). A free-text send box (chat, comment) may still disable on empty.
`frontend/src/app/(app)/events/event-dialog.tsx` is the shape to copy. Mark
required fields `required`, so the label shows its asterisk.

**A dropdown is `Select`, never a native `<select>`.** `Select`
(`frontend/src/components/ui/select.tsx`) takes the same props and `<option>` /
`<optgroup>` children as a native select, so it drops in, but opens a themed list
directly under its trigger at the same width. A labelled field is
`FloatingSelect` (`floating-field.tsx`). ESLint refuses `<select>`. Style the
trigger with `INLINE_SELECT` plus a size, as the Roster track filter does.

**A modal is a `DialogContent`, styled as it comes.** It owns how a modal
stands off the page: the dimmed backdrop, its own surface (`--dialog`, lifted
above the card in dark mode), and in dark mode a brighter edge and a deeper
shadow. A call site sets the size and the layout. It never gives the dialog a
background, border or shadow of its own, and never builds a modal from a
`fixed` div; check a new dialog in dark mode, where an edge that blends in is
the usual failure.

**Ask with `confirmDialog`, never the browser's popups.** `window.confirm`,
`alert` and `prompt` ignore the theme, and ESLint refuses them. A yes-or-no
before an action is
`if (!(await confirmDialog({ title, description, confirmLabel, destructive })))
return;` from `frontend/src/components/ui/confirm.tsx`, and a message to
acknowledge is `await noticeDialog({ title, description })`. Put the question
in `title`, what follows from it in `description`, name the action on the
button ("Delete", "Go live") and set `destructive` for deleting or removing.
It opens over another dialog without closing it. A confirmation that needs
more than text, such as a field or a list of what goes with it, is its own
`DialogContent`, as in `frontend/src/app/(app)/users/delete-user-button.tsx`.

## Before saying you are done

```bash
cd frontend  && npm run format -- <the files you changed>    # then run the checks below
cd runner    && npm run verify              # typecheck + unit tests, the CI gate
cd frontend  && npm run verify              # typecheck + lint + unit tests, also the CI gate
cd frontend  && npm run test:db             # role rules, against workshops_agent
```

If you touched a role, a `can*` check, or the gate on a page or route, also run
`npm run build && npm run test:e2e` in `frontend/`. It starts the standalone
server on :3100 and checks every persona against every page and route; add
any new route to its matrix.

`runner`'s unit suite is the corpus of provider messages that real runs have
died on. If you touch a classifier in `runner/src/classify.ts` or
`destroy-policy.ts`, add the string that motivated the change as a fixture —
[TESTING.md](TESTING.md) explains why that file exists.

Prefer verifying behaviour over asserting it. [TESTING.md](TESTING.md) has three
techniques that beat deploying: driving a runner module with `tsx`, running a
`server-only` lib with `--conditions=react-server`, and screenshotting a
signed-in page.

`psql` is not on the host PATH:

```bash
docker exec workshoporchestrator-postgres-1 psql -U postgres -d workshops_agent -c "..."
```

## Where things are written down

| Document                                     | Covers                                                                                                                                 |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| [CONTRIBUTING.md](CONTRIBUTING.md)           | Clone to running locally; schema changes; how a change ships                                                                           |
| [docs/environments.md](docs/environments.md) | QA vs production: what is separate, what is shared, who can release; where secrets and settings live (Harness, not `terraform.tfvars`) |
| [README.md](README.md)                       | What the product does, architecture, standing up a new deployment                                                                      |
| [DEPLOY.md](DEPLOY.md)                       | Makefile targets, the deploy pipeline, rollback                                                                                        |
| [TESTING.md](TESTING.md)                     | Why the runner's tests exist; exercising code without deploying                                                                        |
| [docs/operations.md](docs/operations.md)     | The deployed environment, its quirks, production data, known issues                                                                    |
| [docs/harness.md](docs/harness.md)           | Harness API access and the pipeline/trigger traps                                                                                      |
| [docs/evals-port.md](docs/evals-port.md)     | Every feature of the eVals Google Sheet and whether it is ported, partial, or still to decide; update a row when you port one          |
| [docs/api.md](docs/api.md)                   | Personal access tokens, which routes take one, and the session-only exceptions; the endpoint reference itself is `/api`                |
