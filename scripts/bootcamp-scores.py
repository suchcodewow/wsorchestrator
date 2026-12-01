#!/usr/bin/env python3
"""Every BTC and INT score from one bootcamp, as CSV on stdout.

  TOKEN=wo_... BASE=https://harnessevents.io python3 scripts/bootcamp-scores.py 2026-11-17 > scores.csv

The argument is the bootcamp's start date (the day of its first class).
SHOW=all reads everyone with a record instead of the latest released bootcamp's graduates.
"""

import csv
import json
import os
import sys
import urllib.error
import urllib.request

base = os.environ.get("BASE", "https://harnessevents.io").rstrip("/")
token = os.environ.get("TOKEN")
show = os.environ.get("SHOW", "graduates")
if not token or len(sys.argv) != 2:
    sys.exit("usage: TOKEN=wo_... [BASE=...] [SHOW=graduates|all] bootcamp-scores.py YYYY-MM-DD")
day = sys.argv[1]


def get(path):
    req = urllib.request.Request(base + path, headers={"Authorization": f"Bearer {token}"})
    try:
        with urllib.request.urlopen(req, timeout=120) as res:
            return json.load(res)
    except urllib.error.HTTPError as e:
        sys.exit(f"{path}: HTTP {e.code} {e.read().decode()[:200]}")


people, page = [], 1
while True:
    d = get(f"/api/reporting/bootcamp?show={show}&page={page}")
    if show == "graduates" and d["graduates"]["startDate"] != day:
        sys.exit(
            f"the latest released bootcamp started {d['graduates']['startDate']}, not {day}; "
            "rerun with SHOW=all, which takes longer"
        )
    people += d["people"]
    if not d["hasMore"]:
        break
    page += 1

out = csv.writer(sys.stdout)
out.writerow(["name", "email", "bootcamp_score", "intermediate_score"])
for p in people:
    classes = get(f"/api/reporting/bootcamp/people/{p['key']}")["classes"]
    # classes holds the newest class they were scored in; keep it only if it is this bootcamp's.
    row = [c["score"] if c["date"] == day else "" for c in (classes["bootcamp"], classes["intermediate"])]
    if any(v != "" for v in row):
        out.writerow([p["fullName"] or "", p["email"], *row])
