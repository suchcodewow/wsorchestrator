/**
 * The parts of eVals settings that decide without the database: reading a
 * HiBob employee, walking reporting lines up to the org root, matching titles
 * to lists, and the values a bootcamp history holds.
 *
 * The HiBob record is shaped like a real `people/search` answer with
 * `humanReadable: "APPEND"` — the numeric title code nested, the flattened
 * `/work/title` keys, and the readable copy the title actually comes from.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { hibobAuthorization, nameFromEmail, toEmployeeRow } from "@/lib/evals/hibob-record";
import { inScoreRange, isIsoDay, normalEmail, roundScore } from "@/lib/evals/history-values";
import { formatScore } from "@/app/(app)/cohort-settings/format";
import { chainsToTop, chainUpTo, managersFor, orgUnder, ORG_ROOT_EMAIL } from "@/lib/evals/org";
import { cleanTitle, isDeferred, listForTitle, splitTitles, titleKey, trackFor } from "@/lib/evals/title-lists";

describe("toEmployeeRow", () => {
  const record = {
    id: "3332883894",
    email: "Pat.Doe@Harness.io",
    fullName: "Pat Doe",
    displayName: "Pat",
    work: {
      title: 263339071,
      department: 263342115,
      site: "Remote - US",
      startDate: "2025-06-02",
      activeEffectiveDate: "2026-02-01",
      reportsTo: { email: "Lee.Boss@harness.io", displayName: "Lee Boss", id: "1" },
    },
    "/work/title": { value: 263339071 },
    "/root/email": { value: "Pat.Doe@Harness.io" },
    humanReadable: {
      work: { title: "Senior Sales Engineer", department: "Solutions Engineering", site: "Remote - US" },
    },
  };

  test("takes the readable title and department, and lowercases emails", () => {
    const row = toEmployeeRow(record);
    assert.ok(row);
    assert.equal(row.id, "3332883894");
    assert.equal(row.email, "pat.doe@harness.io");
    assert.equal(row.fullName, "Pat Doe");
    assert.equal(row.title, "Senior Sales Engineer");
    assert.equal(row.department, "Solutions Engineering");
    assert.equal(row.site, "Remote - US");
    assert.equal(row.reportsToEmail, "lee.boss@harness.io");
    assert.equal(row.reportsToName, "Lee Boss");
    assert.equal(row.startDate, "2025-06-02");
    assert.equal(row.activeEffectiveDate, "2026-02-01");
  });

  test("keeps the record without its flattened duplicates", () => {
    const row = toEmployeeRow(record)!;
    assert.ok(!Object.keys(row.raw).some((k) => k.startsWith("/")));
    assert.deepEqual(row.raw.humanReadable, record.humanReadable);
  });

  test("tolerates missing fields, and drops a date that is not ISO", () => {
    const row = toEmployeeRow({ id: 7, email: "a@x.com", work: { startDate: "06/02/2025" } });
    assert.deepEqual(
      { ...row, raw: undefined },
      {
        id: "7",
        email: "a@x.com",
        fullName: "a@x.com",
        title: "",
        department: "",
        site: "",
        reportsToEmail: "",
        reportsToName: "",
        startDate: null,
        activeEffectiveDate: null,
        raw: undefined,
      },
    );
  });

  test("skips a record with no id or email", () => {
    assert.equal(toEmployeeRow({ email: "a@x.com" }), null);
    assert.equal(toEmployeeRow({ id: "1" }), null);
    assert.equal(toEmployeeRow(null), null);
    assert.equal(toEmployeeRow("nope"), null);
  });

  test("names the person, and whom they report to, as their emails do", () => {
    const row = toEmployeeRow({
      ...record,
      fullName: "Patricia Anne Doe",
      work: { ...record.work, reportsTo: { email: "lee.boss@harness.io", displayName: "Leland James Boss Jr" } },
    })!;
    assert.equal(row.fullName, "Pat Doe");
    assert.equal(row.reportsToName, "Lee Boss");
  });

  test("builds HiBob's Basic authorization", () => {
    assert.equal(hibobAuthorization("SERVICE-1", "tok"), `Basic ${Buffer.from("SERVICE-1:tok").toString("base64")}`);
  });
});

describe("nameFromEmail", () => {
  const cases: [email: string, hibob: string, shown: string][] = [
    ["geoffrey.lochausen@harness.io", "Geoffrey Marshall Lochausen", "Geoffrey Lochausen"],
    // The email's first name is the one they go by.
    ["trey.suter@harness.io", "Carl William Suter III", "Trey Suter"],
    // HiBob's spelling where it has the word: capitals, hyphens, accents.
    ["sam.mcbride@harness.io", "Samuel McBride", "Sam McBride"],
    ["bilal.al-hassan@harness.io", "Bilal Al-Hassan", "Bilal Al-Hassan"],
    ["ana.mohseni-ejiyeh@harness.io", "Ana Mohseni Ejiyeh", "Ana Mohseni Ejiyeh"],
    ["jose.nunez@harness.io", "José Núñez", "José Núñez"],
    // A word HiBob does not have is capitalised from the email.
    ["mary-jane.watson@harness.io", "Mary Watson", "Mary-Jane Watson"],
    // A contractor's prefix, a number telling namesakes apart, a middle part.
    ["c_ajay.p@harness.io", "Ajay P", "Ajay P"],
    ["abhinav.singh3@harness.io", "Abhinav Kumar Singh", "Abhinav Singh"],
    ["santiago.martinez.binelli@harness.io", "Santiago Binelli", "Santiago Binelli"],
    // Not first.last: HiBob's name, less what stands in for a missing one.
    ["jyoti@harness.io", "Jyoti Bansal", "Jyoti Bansal"],
    ["mehak@harness.io", "Mehak LNU", "Mehak"],
    ["anshul@harness.io", "FNU Anshul", "Anshul"],
    ["dhruv@harness.io", "Dhruv .", "Dhruv"],
  ];
  for (const [email, hibob, shown] of cases) {
    test(`${hibob} <${email}> is ${shown}`, () => assert.equal(nameFromEmail(email, hibob), shown));
  }
});

describe("chainUpTo", () => {
  test("keeps the managers up to and including the leader, and drops everyone above", () => {
    assert.deepEqual(chainUpTo("mgr@x.com;vp@x.com;carlos@x.com;jyoti@x.com", "carlos@x.com"), ["mgr@x.com", "vp@x.com", "carlos@x.com"]);
  });

  test("compares emails case-insensitively", () => {
    assert.deepEqual(chainUpTo("MGR@x.com; Carlos@x.com ;jyoti@x.com", "CARLOS@x.com"), ["mgr@x.com", "carlos@x.com"]);
  });

  test("a chain that never reaches the leader, or no chain, names no one", () => {
    assert.deepEqual(chainUpTo("mgr@x.com;jyoti@x.com", "carlos@x.com"), []);
    assert.deepEqual(chainUpTo(null, "carlos@x.com"), []);
    assert.deepEqual(chainUpTo("", "carlos@x.com"), []);
  });
});

describe("managersFor", () => {
  test("uses the chain up to the leader when there is one", () => {
    assert.deepEqual(managersFor("mgr@x.com;carlos@x.com;jyoti@x.com", "mgr@x.com", "carlos@x.com"), ["mgr@x.com", "carlos@x.com"]);
  });

  test("falls back to the direct manager alone for someone outside the leader's organization", () => {
    assert.deepEqual(managersFor(null, "Nick@x.com", "carlos@x.com"), ["nick@x.com"]);
    assert.deepEqual(managersFor("mgr@x.com;jyoti@x.com", "mgr@x.com", "carlos@x.com"), ["mgr@x.com"]);
  });

  test("names no one for someone with no manager", () => {
    assert.deepEqual(managersFor(null, "", "carlos@x.com"), []);
    assert.deepEqual(managersFor(null, null, "carlos@x.com"), []);
  });
});

describe("chainsToTop", () => {
  const p = (email: string, reportsToEmail: string) => ({ email, reportsToEmail });

  test("gives everyone their chain to whoever reports to nobody", () => {
    const chains = chainsToTop([p("ceo@x.com", ""), p("VP@x.com", "ceo@x.com"), p("ic@x.com", "vp@X.com")]);
    assert.deepEqual(Object.fromEntries(chains), {
      "ceo@x.com": [],
      "vp@x.com": ["ceo@x.com"],
      "ic@x.com": ["vp@x.com", "ceo@x.com"],
    });
  });

  test("stops before a loop and at a manager who was not imported", () => {
    const chains = chainsToTop([p("a@x.com", "b@x.com"), p("b@x.com", "a@x.com"), p("c@x.com", "gone@x.com")]);
    assert.deepEqual(chains.get("a@x.com"), ["b@x.com"]);
    assert.deepEqual(chains.get("c@x.com"), ["gone@x.com"]);
  });
});

describe("orgUnder", () => {
  const p = (email: string, reportsToEmail: string) => ({ email, reportsToEmail });

  test("keeps everyone whose chain reaches the root, with that chain", () => {
    const people = [
      p("root@x.com", "ceo@x.com"),
      p("ceo@x.com", ""),
      p("vp@x.com", "root@x.com"),
      p("mgr@x.com", "vp@x.com"),
      p("ic@x.com", "mgr@x.com"),
      p("other@x.com", "ceo@x.com"),
    ];
    const org = orgUnder(people, "root@x.com");
    assert.deepEqual(
      org.map((m) => [m.email, m.chain]),
      [
        ["vp@x.com", ["root@x.com"]],
        ["mgr@x.com", ["vp@x.com", "root@x.com"]],
        ["ic@x.com", ["mgr@x.com", "vp@x.com", "root@x.com"]],
      ],
    );
  });

  test("compares emails case-insensitively and keeps each person's own fields", () => {
    const org = orgUnder([{ email: "A@x.com", reportsToEmail: "ROOT@x.com", name: "A" }], "root@X.com");
    assert.deepEqual(org, [{ email: "A@x.com", reportsToEmail: "ROOT@x.com", name: "A", chain: ["root@x.com"] }]);
  });

  test("drops a chain that loops or leads to someone not imported", () => {
    const org = orgUnder([p("a@x.com", "b@x.com"), p("b@x.com", "a@x.com"), p("c@x.com", "gone@x.com"), p("d@x.com", "")], "root@x.com");
    assert.deepEqual(org, []);
  });

  test("defaults to the eVals org root", () => {
    assert.equal(ORG_ROOT_EMAIL, "carlos.delatorre@harness.io");
    assert.equal(orgUnder([p("a@harness.io", ORG_ROOT_EMAIL)]).length, 1);
  });
});

describe("title lists", () => {
  test("clean and compare titles whatever their spacing and case", () => {
    assert.equal(cleanTitle("  Senior   Sales\tEngineer "), "Senior Sales Engineer");
    assert.equal(titleKey("  SENIOR sales  engineer"), "senior sales engineer");
  });

  test("split a pasted column, dropping blanks and repeats but keeping the first spelling", () => {
    assert.deepEqual(splitTitles("Account Executive\r\n\n  account executive \nSDR\n"), ["Account Executive", "SDR"]);
  });

  test("find the list holding a title, and none for a blank one", () => {
    const lists = new Map([["account executive", "sales" as const]]);
    assert.equal(listForTitle(" Account  EXECUTIVE", lists), "sales");
    assert.equal(listForTitle("Engineer", lists), null);
    assert.equal(listForTitle("", lists), null);
  });

  test("give a track only in the org, and exempt only by hand", () => {
    const lists = new Map([["account executive", "sales" as const]]);
    const ae = { inOrg: true, title: "Account Executive" };
    assert.equal(trackFor(ae, lists), "sales");
    assert.equal(trackFor({ ...ae, override: { track: "exempt" } }, lists), "exempt");
    assert.equal(trackFor({ ...ae, title: "Director", override: { track: "exempt" } }, lists), "exempt");
    assert.equal(trackFor({ ...ae, title: "Director" }, lists), null);
    // Added to the cohort by hand: their track, ahead of every rule and outside the org too, unless one was set by hand since.
    assert.equal(trackFor({ ...ae, title: "Director", added: { track: "engineer" } }, lists), "engineer");
    assert.equal(trackFor({ ...ae, inOrg: false, added: { track: "sales" } }, lists), "sales");
    assert.equal(trackFor({ ...ae, override: { track: "exempt" }, added: { track: "sales" } }, lists), "exempt");
    assert.equal(trackFor({ ...ae, inOrg: false, override: { track: "engineer" }, added: { track: "sales" } }, lists), "engineer");
    assert.equal(trackFor({ ...ae, inOrg: false }, lists), null);
    assert.equal(trackFor({ ...ae, inOrg: false, override: { track: "exempt" } }, lists), null);
  });

  test("defer anyone who started fewer than the window's days before the bootcamp, or after it", () => {
    const rule = { bootcampStart: "2026-11-02", days: 14 };
    assert.equal(isDeferred("2026-10-19", rule), false);
    assert.equal(isDeferred("2026-10-20", rule), true);
    assert.equal(isDeferred("2026-11-30", rule), true);
    assert.equal(isDeferred(null, rule), false);
    assert.equal(isDeferred("2026-10-30", null), false);
    assert.equal(isDeferred("2026-10-30", { ...rule, days: 0 }), false);
  });

  test("a track set by hand wins, then an ignored title, then deferral, then the title's list", () => {
    const lists = new Map([
      ["account executive", "sales" as const],
      ["intern", "ignored" as const],
    ]);
    const rule = { bootcampStart: "2026-11-02", days: 14 };
    const fresh = { inOrg: true, title: "Account Executive", startDate: "2026-10-30" };
    assert.equal(trackFor(fresh, lists), "sales");
    assert.equal(trackFor(fresh, lists, rule), "deferred");
    assert.equal(trackFor({ ...fresh, title: "Director" }, lists, rule), "deferred");
    assert.equal(trackFor({ ...fresh, title: "Intern" }, lists, rule), "ignored");
    assert.equal(trackFor({ ...fresh, override: { track: "exempt" } }, lists, rule), "exempt");
    assert.equal(trackFor({ ...fresh, title: "Intern", override: { track: "engineer" } }, lists, rule), "engineer");
    assert.equal(trackFor({ ...fresh, override: { track: null } }, lists, rule), null);
    assert.equal(trackFor({ ...fresh, inOrg: false, override: { track: "sales" } }, lists, rule), null);
  });
});

describe("history values", () => {
  test("an email is trimmed and lowercased, or refused", () => {
    assert.equal(normalEmail("  Pat.Doe@Harness.io "), "pat.doe@harness.io");
    assert.equal(normalEmail("pat doe@harness.io"), null);
    assert.equal(normalEmail("pat"), null);
  });

  test("a day must be written YYYY-MM-DD and exist", () => {
    assert.equal(isIsoDay("2026-02-28"), true);
    assert.equal(isIsoDay("2000-01-01"), true);
    assert.equal(isIsoDay("2026-02-30"), false);
    assert.equal(isIsoDay("2026-2-3"), false);
    assert.equal(isIsoDay("2026-02-28T00:00"), false);
  });

  test("a score is kept to one decimal place and shown without a trailing zero", () => {
    assert.equal(roundScore(3.25), 3.3);
    assert.equal(roundScore(3.24), 3.2);
    assert.equal(roundScore(2.0), 2);
    assert.equal(roundScore((3 + 4 + 4) / 3), 3.7);
    assert.equal(formatScore(3), "3");
    assert.equal(formatScore(3.0), "3");
    assert.equal(formatScore(3.333), "3.3");
    assert.equal(formatScore(null), "—");
  });

  test("a score is from 1 to 4, before rounding", () => {
    assert.equal(inScoreRange(1), true);
    assert.equal(inScoreRange(4), true);
    assert.equal(inScoreRange(0.99), false);
    assert.equal(inScoreRange(4.01), false);
    assert.equal(inScoreRange(Number.NaN), false);
  });
});
