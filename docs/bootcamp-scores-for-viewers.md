# Pulling a bootcamp's BTC and INT scores as an Assessments Viewer

For someone whose only role is **Assessments Viewer**: no Workshop, Training
or Events role, and not a platform administrator. It gets every BTC
(bootcamp) and INT (intermediate) score from one bootcamp, here the November
2026 one, which started **2026-11-17**, as a CSV.

A viewer reads everyone's scores through `GET /api/reporting/bootcamp`
(Reporting → Live Sessions on the site) and `GET /api/reporting/bootcamp/people/{key}`.
Both take a personal access token and need nothing beyond the viewer role.

## One-time setup

1. An Assessments Administrator sets your Assessments role to **Assessments
   Viewer** on **Manage users**.
2. Sign in at https://harnessevents.io and open **My settings → My API
   tokens** (`/me/api-tokens`). Create a token. It looks like
   `wo_<16 hex>_<secret>` and is shown once. It carries your roles, so it can
   read what the viewer role reads and change nothing.

## Pull the scores

```bash
export TOKEN="wo_..."
python3 scripts/bootcamp-scores.py 2026-11-17 > november-scores.csv
```

The argument is the bootcamp's start date. `BASE` defaults to
`https://harnessevents.io`. The output has one row per person scored at that
bootcamp: `name, email, bootcamp_score, intermediate_score`. A score is 1 to
4, to one decimal place, with the exams counting as one more exercise; it is
blank for a class they did not attend at that bootcamp. The script needs only
Python 3's standard library.

If a newer bootcamp has had a class released since, the script stops and says
so. Run it again with `SHOW=all`, which reads everyone with a record and takes
a call per person instead of a call per page.

## Why the script does not just read the list

`GET /api/reporting/bootcamp` returns one row per person, whose
`bootcampScore` and `intermediateScore` are their score in each class **at the
newest bootcamp they had it**. Someone who sat BTC in September and only INT
in November shows September's BTC score on a November row. The script asks
each person's `classes` for the date of the class and keeps a score only when
it is the November class. `stage=bootcamp` does not fix this: it narrows to
people whose _furthest_ class is BTC, which leaves out everyone who also went
on to INT.

## By hand

```bash
curl -H "Authorization: Bearer $TOKEN" "https://harnessevents.io/api/reporting/bootcamp?show=graduates&page=1"
curl -H "Authorization: Bearer $TOKEN" "https://harnessevents.io/api/reporting/bootcamp/people/<key>"
```

The first lists 100 people a page (`hasMore` says whether there is another).
The second's `classes.bootcamp` and `classes.intermediate` have `date` and
`score`; a viewer's `records.submissions` also lists each assessment behind
them, with its `bootcamp.startDate`, every criterion's score and comment.
Endpoint details are at `/api`.

## Checked

Run against a scratch copy of the app on a `workshops_agent` database with a
user holding only the viewer role and a token of its own: a person who sat BTC
in September and INT in November, one who sat both in November, and one who sat
BTC alone. The CSV held November's scores only; the September one was left
out; a request with no token got 401, a bad token 401, and `POST
/api/reporting/bootcamp/release` as the viewer got 403.
