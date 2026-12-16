/**
 * What each person sees in the sidebar, and across the top of event settings
 * and My settings.
 *
 * The sidebar is the only place most people learn a feature exists, so these
 * pin the exact entries per role rather than "at least these": a platform
 * page appearing for a workshop administrator is as much a bug as one missing
 * for the platform administrator. Visibility is not access — every page checks
 * again on the server, which `test/e2e` covers — but a link that 404s is how a
 * mismatch between the two first shows up.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { NAV_SECTIONS, UNHIDEABLE_HREFS, hideableSections, isNavItemActive, navItemAt, visibleSections, type NavItem } from "@/lib/nav";
import { WORKSHOP_SETTINGS_TABS, visibleWorkshopSettingsTabs } from "@/app/(app)/workshop-settings/tabs";
import { MY_SETTINGS_TABS, visibleMySettingsTabs } from "@/app/(app)/me/tabs";
import { canUseWorkshops } from "@/lib/roles";
import type { Access } from "@/lib/roles";
import { EVERY_ACCESS, PERSONAS, describeAccess, type Persona } from "../support/access";

/** The sidebar as a person sees it: headings in brackets, then their entries. */
function sidebar(a: Access): string[] {
  return visibleSections(a).flatMap((s) => [`[${s.heading}]`, ...s.items.map((i) => i.label)]);
}

const HOME = ["[Home]", "Welcome"];

const WORKSHOPS_USER = ["[Workshops]", "Workshop Guides", "Orchestrator", "Contribute"];
const WORKSHOPS_MANAGER = [...WORKSHOPS_USER];
const WORKSHOPS_ADMIN = [...WORKSHOPS_MANAGER, "Cloud Status", "Orchestrator Settings", "Contribute Settings"];
const ACCOUNT = ["[Account]", "My inbox", "My settings"];
const EVENTS_USER = ["[Events]", "Events"];
const EVENTS_ADMIN = [...EVENTS_USER, "Event Settings"];

// Mimir and Reporting are for everyone, so every sidebar has an Assessments section holding at least them.
const MIMIR_ONLY = ["[Assessments]", "Coach Canary", "Reporting"];
const TRAINING_ADMIN = [
  "[Training]",
  "Scheduler",
  "Scheduler settings",
  "Logistics",
  "Logistics settings",
  "Async Recordings",
  "Presentations",
  "Games",
  "Games settings",
];
const MIMIR_ADMIN = ["Coach Canary", "Coach Canary Settings"];

const EXPECTED_SIDEBAR: Record<Persona, string[]> = {
  nobody: [...HOME, ...MIMIR_ONLY, ...ACCOUNT],
  contributor: [...HOME, ...WORKSHOPS_USER, ...MIMIR_ONLY, ...ACCOUNT],
  operator: [...HOME, ...WORKSHOPS_USER, ...MIMIR_ONLY, ...ACCOUNT],
  manager: [...HOME, ...WORKSHOPS_MANAGER, ...MIMIR_ONLY, ...ACCOUNT],
  workshopAdmin: [...HOME, ...WORKSHOPS_ADMIN, ...MIMIR_ONLY, ...ACCOUNT, "[Administration]", "Manage users"],
  trainingViewer: [...HOME, "[Training]", "Scheduler", "Logistics", "Async Recordings", "Presentations", ...MIMIR_ONLY, ...ACCOUNT],
  trainingAdmin: [...HOME, ...TRAINING_ADMIN, ...MIMIR_ONLY, ...ACCOUNT, "[Administration]", "Manage users"],
  // Diagnostic is part of the assessments area: an administrator runs it, and only a Participant takes it;
  // an administrator still sees Diagnostic, since whoever sees an entry's settings sees the entry.
  assessmentsViewer: [...HOME, "[Assessments]", "eVals", "Coach Canary", "Reporting", ...ACCOUNT],
  assessmentsAdmin: [
    ...HOME,
    "[Assessments]",
    "eVals",
    "Diagnostic",
    "Diagnostic Settings",
    "eVals settings",
    ...MIMIR_ADMIN,
    "Reporting",
    "Reporting Settings",
    ...ACCOUNT,
    "[Administration]",
    "Manage users",
  ],
  // The Scheduler, for the active bootcamp's schedule alone, and the active bootcamp's Cohort tab to mark participation; the rest of Training stays a Training Viewer's.
  activeBootcampStaff: [...HOME, "[Training]", "Scheduler", "[Assessments]", "eVals", "Coach Canary", "Reporting", ...ACCOUNT],
  // A Participant takes the Diagnostic's tests, and has nothing else beyond what everyone has.
  participant: [...HOME, "[Assessments]", "Diagnostic", "Coach Canary", "Reporting", ...ACCOUNT],
  // HiBob has people reporting to them: the Canary Wire as well as Bootcamp, under the Reporting everyone has.
  peopleManager: [...HOME, "[Assessments]", "Coach Canary", "Reporting", ...ACCOUNT],
  bothAdmins: [...HOME, ...WORKSHOPS_ADMIN, ...TRAINING_ADMIN, ...MIMIR_ONLY, ...ACCOUNT, "[Administration]", "Manage users"],
  // Named on one event's Access controls: Events, for the events they are on, and nothing else beyond what everyone has.
  eventEditor: [...HOME, ...EVENTS_USER, ...MIMIR_ONLY, ...ACCOUNT],
  eventGuest: [...HOME, ...EVENTS_USER, ...MIMIR_ONLY, ...ACCOUNT],
  eventsManager: [...HOME, ...EVENTS_USER, ...MIMIR_ONLY, ...ACCOUNT],
  eventsAdmin: [...HOME, ...EVENTS_ADMIN, ...MIMIR_ONLY, ...ACCOUNT, "[Administration]", "Manage users"],
  platform: [
    ...HOME,
    ...WORKSHOPS_ADMIN,
    ...EVENTS_ADMIN,
    ...TRAINING_ADMIN,
    "[Assessments]",
    "eVals",
    "Diagnostic",
    "Diagnostic Settings",
    "eVals settings",
    ...MIMIR_ADMIN,
    "Reporting",
    "Reporting Settings",
    ...ACCOUNT,
    "[Administration]",
    "Manage users",
    "Backups",
    "Admin Settings",
    "Audit Trail",
  ],
};

describe("sidebar", () => {
  for (const [persona, want] of Object.entries(EXPECTED_SIDEBAR) as [Persona, string[]][]) {
    test(`${persona} (${describeAccess(PERSONAS[persona])})`, () => {
      assert.deepEqual(sidebar(PERSONAS[persona]), want);
    });
  }

  test("My settings and My inbox are visible to everyone, including someone with no access", () => {
    for (const a of EVERY_ACCESS) {
      assert.ok(sidebar(a).includes("My settings"), describeAccess(a));
      // A guest judge with no Training role can still own checklist items and be tagged.
      assert.ok(sidebar(a).includes("My inbox"), describeAccess(a));
    }
  });

  test("whoever sees an entry's settings sees the entry too", () => {
    for (const a of EVERY_ACCESS) {
      const labels = new Set(sidebar(a));
      for (const entry of NAV_SECTIONS.flatMap((s) => s.items)) {
        if (!entry.settings) continue;
        const settings = navItemAt(entry.settings);
        assert.ok(settings, `${entry.label}'s settings ${entry.settings} is a sidebar entry`);
        if (labels.has(settings.label))
          assert.ok(labels.has(entry.label), `${describeAccess(a)}: ${settings.label} without ${entry.label}`);
      }
    }
  });

  test("a heading never appears with nothing under it", () => {
    for (const a of EVERY_ACCESS) {
      for (const s of visibleSections(a)) {
        assert.ok(s.items.length > 0, `${describeAccess(a)}: empty "${s.heading}"`);
      }
    }
  });

  test("platform-only pages never show for anyone who is not a platform administrator", () => {
    for (const a of EVERY_ACCESS.filter((a) => !a.platform)) {
      const labels = sidebar(a);
      for (const page of ["Backups", "Admin Settings", "Audit Trail"]) {
        assert.ok(!labels.includes(page), `${describeAccess(a)} sees ${page}`);
      }
    }
  });

  test("Welcome comes first, for everyone", () => {
    for (const a of EVERY_ACCESS) assert.deepEqual(sidebar(a).slice(0, 2), HOME, describeAccess(a));
  });

  test("every entry says what it is for, for its card on the Welcome page", () => {
    for (const item of NAV_SECTIONS.flatMap((s) => s.items)) assert.ok(item.description.trim().length > 10, item.label);
  });

  test("every entry has a distinct href", () => {
    const hrefs = NAV_SECTIONS.flatMap((s) => s.items.map((i) => i.href));
    assert.equal(new Set(hrefs).size, hrefs.length);
  });
});

describe("isNavItemActive", () => {
  const link = (label: string) => NAV_SECTIONS.flatMap((s) => s.items).find((i) => i.label === label)!;
  const orchestrator = link("Orchestrator");
  const scheduler = link("Scheduler");
  const schedulerSettings = link("Scheduler settings");
  const evals = link("eVals");
  const evalsSettings = link("eVals settings");

  test("matches the page itself and anything beneath it", () => {
    assert.equal(isNavItemActive("/workshops", orchestrator), true);
    assert.equal(isNavItemActive("/workshops/2026-09", orchestrator), true);
  });

  test("matches the extra paths an entry claims", () => {
    // A run's page belongs to the Orchestrator entry.
    assert.equal(isNavItemActive("/runs/abc", orchestrator), true);
  });

  test("does not match a path that merely starts with the same letters", () => {
    const item: NavItem = { ...orchestrator, href: "/event", also: [] };
    assert.equal(isNavItemActive("/workshops", item), false);
  });

  test("scheduler settings does not also light up the Scheduler entry", () => {
    // Why /scheduler-settings sits beside /scheduler rather than under it.
    assert.equal(isNavItemActive("/scheduler-settings", scheduler), false);
    assert.equal(isNavItemActive("/scheduler-settings", schedulerSettings), true);
  });

  test("logistics settings does not also light up the Logistics entry", () => {
    assert.equal(isNavItemActive("/logistics-settings/pre-bootcamp", link("Logistics")), false);
    assert.equal(isNavItemActive("/logistics-settings/pre-bootcamp", link("Logistics settings")), true);
  });

  test("eVals settings does not also light up the eVals entry", () => {
    assert.equal(isNavItemActive("/evals-settings", evals), false);
    assert.equal(isNavItemActive("/evals-settings", evalsSettings), true);
  });

  test("Contribute Settings does not also light up the Contribute entry", () => {
    assert.equal(isNavItemActive("/contribute/capture", link("Contribute")), true);
    assert.equal(isNavItemActive("/contribute-settings/recommendations", link("Contribute")), false);
    assert.equal(isNavItemActive("/contribute-settings/recommendations", link("Contribute Settings")), true);
  });

  test("Coach Canary Settings does not also light up the Coach Canary entry", () => {
    const mimir = link("Coach Canary");
    assert.equal(isNavItemActive("/coach-canary/library/cd", mimir), true);
    assert.equal(isNavItemActive("/coach-canary-settings/content", mimir), false);
    assert.equal(isNavItemActive("/coach-canary-settings/content", link("Coach Canary Settings")), true);
  });
});

describe("Orchestrator Settings tabs", () => {
  const labels = (a: Access) => visibleWorkshopSettingsTabs(a).map((t) => t.label);

  test("every workshop administrator gets every tab, platform administrators included", () => {
    for (const a of [PERSONAS.workshopAdmin, PERSONAS.platform]) {
      assert.deepEqual(labels(a), ["Org Secrets", "Templates", "GitHub Repos", "Flags"], describeAccess(a));
    }
  });

  test("sign-in domains is not here: it belongs to Admin Settings", () => {
    // It decides who may sign in at all, which reaches past the workshop area.
    for (const a of EVERY_ACCESS) assert.ok(!labels(a).includes("Sign-in domains"), describeAccess(a));
  });

  test("every tab lives under /workshop-settings", () => {
    for (const t of WORKSHOP_SETTINGS_TABS) assert.match(t.href, /^\/workshop-settings\//);
  });
});

describe("My settings tabs", () => {
  const labels = (a: Access) => visibleMySettingsTabs(a).map((t) => t.label);
  const WORKSHOP_TABS = ["My Harness tokens", "My org secrets", "My templates", "Flags"];
  const EVERYONE = ["Check PC", "My API tokens"];
  const FIRST = "Preferences";

  test("anyone in the workshop area gets the workshop tabs, then the rest", () => {
    for (const a of EVERY_ACCESS.filter(canUseWorkshops)) {
      assert.deepEqual(labels(a), [FIRST, ...WORKSHOP_TABS, ...EVERYONE], describeAccess(a));
    }
  });

  test("anyone else gets only Preferences, Check PC and their API tokens", () => {
    // A guest judge, a Training or eVals-only user, or someone given nothing.
    for (const a of EVERY_ACCESS.filter((a) => !canUseWorkshops(a))) {
      assert.deepEqual(labels(a), [FIRST, ...EVERYONE], describeAccess(a));
    }
  });

  test("everyone lands on Preferences", () => {
    for (const a of EVERY_ACCESS) assert.equal(visibleMySettingsTabs(a)[0]!.href, "/me/preferences", describeAccess(a));
  });

  test("every tab lives under /me", () => {
    for (const t of MY_SETTINGS_TABS) assert.match(t.href, /^\/me\//);
  });
});

describe("settings gears", () => {
  test("every entry's settings link points at another sidebar entry", () => {
    for (const item of NAV_SECTIONS.flatMap((s) => s.items)) {
      if (item.settings) assert.ok(navItemAt(item.settings), `${item.label}: no entry at ${item.settings}`);
    }
  });
});

describe("hidden pages", () => {
  const platform = PERSONAS.platform;
  const labels = (hidden: string[]) => visibleSections(platform, new Set(hidden)).flatMap((s) => s.items.map((i) => i.label));

  test("hiding an entry takes it and the settings its gear leads to out of the sidebar", () => {
    const shown = labels([]);
    assert.ok(shown.includes("Presentations"));
    assert.ok(!labels(["/presentations"]).includes("Presentations"));
    assert.ok(shown.includes("Games") && shown.includes("Games settings"));
    const without = labels(["/games"]);
    assert.ok(!without.includes("Games") && !without.includes("Games settings"));
  });

  test("a heading left with nothing under it goes too", () => {
    const events = visibleSections(platform, new Set(["/events"])).map((s) => s.heading);
    assert.ok(!events.includes("Events"));
  });

  test("the pages everyone needs cannot be hidden", () => {
    assert.deepEqual(labels(UNHIDEABLE_HREFS.slice()), labels([]));
  });

  test("Enabled Pages lists each hideable entry once, and never an unhideable one or a gear's settings page", () => {
    const hrefs = hideableSections().flatMap((s) => s.items.map((i) => i.href));
    assert.equal(new Set(hrefs).size, hrefs.length);
    assert.ok(hrefs.includes("/presentations"));
    for (const href of UNHIDEABLE_HREFS) assert.ok(!hrefs.includes(href), href);
    assert.ok(!hrefs.includes("/games-settings"));
  });
});
