/**
 * Page tours, without a database: which pages a pattern covers, how a step
 * finds its element again, and who may write a page's tour.
 *
 * The regex is what the database matches a page against, so the cases here
 * run it through JavaScript's engine, which reads these simple patterns the
 * same way Postgres does. `canEditTour` is pinned one page per area: moving an
 * entry between sections, or giving it a gear, changes who administers its
 * tour, and that should be done on purpose.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { canEditTour } from "@/lib/nav";
import { isTourPattern, normalizePath, patternRegex, patternSpecificity, suggestPattern } from "@/lib/tours/pattern";
import {
  cssString,
  isStableId,
  nameOf,
  resolveTarget,
  roleOf,
  structuralPath,
  targetFor,
  type PickNode,
  type TargetNode,
  type TargetRoot,
} from "@/lib/tours/target";
import { PERSONAS, type Persona } from "../support/access";

describe("patterns", () => {
  test("accepts literal and [name] segments only", () => {
    for (const ok of ["/", "/workshops", "/workshops/[id]", "/me/check-pc", "/labs/[slug]/guide.v2"]) {
      assert.ok(isTourPattern(ok), ok);
    }
    for (const bad of ["", "workshops", "/workshops/", "//workshops", "/workshops/*", "/workshops/[1d]", "/a b", "/(app)/x"]) {
      assert.ok(!isTourPattern(bad), bad);
    }
  });

  test("a [name] segment stands for exactly one segment", () => {
    const re = new RegExp(patternRegex("/workshops/[id]"));
    assert.ok(re.test("/workshops/3f2c"));
    assert.ok(!re.test("/workshops"));
    assert.ok(!re.test("/workshops/3f2c/runs"));
    assert.ok(!re.test("/xevents/3f2c"));
  });

  test("dots are literal", () => {
    const re = new RegExp(patternRegex("/labs/guide.v2"));
    assert.ok(re.test("/labs/guide.v2"));
    assert.ok(!re.test("/labs/guideXv2"));
  });

  test("the root pattern matches the root alone", () => {
    const re = new RegExp(patternRegex("/"));
    assert.ok(re.test("/"));
    assert.ok(!re.test("/workshops"));
  });

  test("written-out segments make a pattern more specific", () => {
    assert.ok(patternSpecificity("/workshops/new") > patternSpecificity("/workshops/[id]"));
    assert.equal(patternSpecificity("/[a]/[b]"), 0);
  });

  test("suggests [id] for segments that are records, not pages", () => {
    assert.equal(suggestPattern("/workshops/3f2c1b8e-1d2a-4c3b-9a8f-0e1d2c3b4a59"), "/workshops/[id]");
    assert.equal(suggestPattern("/cohorts/42/attendees"), "/cohorts/[id]/attendees");
    assert.equal(suggestPattern("/labs/cm3k9z0qe0000abcd1234efgh"), "/labs/[id]");
    assert.equal(suggestPattern("/scheduler-settings/checklist"), "/scheduler-settings/checklist");
    assert.equal(suggestPattern("/"), "/");
  });

  test("a path is cleaned of its query, hash and trailing slash", () => {
    assert.equal(normalizePath("/workshops/?tab=runs"), "/workshops");
    assert.equal(normalizePath("/workshops#top"), "/workshops");
    assert.equal(normalizePath("/"), "/");
  });
});

/** A tree of fake elements, matched by a few hand-written selectors. */
type Fake = TargetNode & { attrs: Record<string, string> };

function el(tagName: string, attrs: Record<string, string> = {}, text = ""): Fake {
  return { tagName: tagName.toUpperCase(), attrs, textContent: text, getAttribute: (n) => attrs[n] ?? null };
}

function rootOf(nodes: Fake[], paths: Record<string, Fake[]> = {}): TargetRoot {
  return {
    querySelectorAll(selector) {
      if (selector in paths) return paths[selector]!;
      const attr = /^\[([a-z-]+)="(.*)"\]$/.exec(selector);
      if (attr) return nodes.filter((n) => n.attrs[attr[1]!] === attr[2]);
      // A role's selector list: match the explicit role or the bare tag names in it.
      const parts = selector.split(", ");
      return nodes.filter((n) =>
        parts.some((p) => {
          const role = /^\[role="(.*)"\]$/.exec(p);
          return role ? n.attrs.role === role[1] : p === n.tagName.toLowerCase();
        }),
      );
    },
  };
}

describe("finding a step's element", () => {
  const save = el("button", {}, "  Save\n changes ");
  const cancel = el("button", { "aria-label": "Cancel the edit" }, "×");
  const tab = el("div", { role: "tab", "data-tour": "runs-tab" }, "Runs");
  const field = el("input", { id: "event-name" });
  const root = rootOf([save, cancel, tab, field], { "main > section:nth-of-type(2)": [tab] });

  test("data-tour first, then id", () => {
    assert.equal(resolveTarget({ tour: "runs-tab", id: "event-name", label: "" }, root), tab);
    assert.equal(resolveTarget({ tour: "gone", id: "event-name", label: "" }, root), field);
  });

  test("then role and accessible name, collapsed, preferring aria-label to text", () => {
    assert.equal(nameOf(save), "Save changes");
    assert.equal(resolveTarget({ role: "button", name: "Save changes", label: "" }, root), save);
    assert.equal(resolveTarget({ role: "button", name: "Cancel the edit", label: "" }, root), cancel);
    assert.equal(resolveTarget({ role: "tab", name: "Runs", label: "" }, root), tab);
  });

  test("then the structural path", () => {
    assert.equal(resolveTarget({ tour: "gone", path: "main > section:nth-of-type(2)", label: "" }, root), tab);
  });

  test("a way that matches two elements is passed over", () => {
    const twins = rootOf([el("button", {}, "Add"), el("button", {}, "Add"), field]);
    assert.equal(resolveTarget({ role: "button", name: "Add", label: "" }, twins), null);
    assert.equal(resolveTarget({ role: "button", name: "Add", id: "event-name", label: "" }, twins), field);
  });

  test("nothing found is null, and a selector the browser rejects is not an error", () => {
    const throwing: TargetRoot = {
      querySelectorAll() {
        throw new Error("SyntaxError");
      },
    };
    assert.equal(resolveTarget({ path: "div:nth-of-type(", label: "" }, throwing), null);
    assert.equal(resolveTarget({ label: "nothing" }, root), null);
  });

  test("attribute values are quoted safely", () => {
    assert.equal(cssString(`a"b\\c`), `"a\\"b\\\\c"`);
  });
});

/** A fake element with a parent and children, for building a target from a pick. */
type Tree = PickNode & { attrs: Record<string, string>; parentElement: Tree | null; children: Tree[] };

function node(tagName: string, attrs: Record<string, string> = {}, text = "", kids: Tree[] = []): Tree {
  const n: Tree = {
    tagName: tagName.toUpperCase(),
    attrs,
    textContent: text || kids.map((k) => k.textContent).join(" "),
    getAttribute: (a) => attrs[a] ?? null,
    parentElement: null,
    children: kids,
  };
  for (const k of kids) k.parentElement = n;
  return n;
}

function all(n: Tree): Tree[] {
  return [n, ...n.children.flatMap(all)];
}

describe("building a target from a pick", () => {
  test("React's and Radix's made-up ids are not kept", () => {
    for (const made of ["«r1»", ":r3:", "_r_7_", "_R_2ab_", "radix-:r5:-content"]) assert.ok(!isStableId(made), made);
    assert.ok(isStableId("welcome-mimir"));
  });

  test("roles, explicit and implicit", () => {
    assert.equal(roleOf(node("div", { role: "tab button" })), "tab");
    assert.equal(roleOf(node("a", { href: "/x" })), "link");
    assert.equal(roleOf(node("a")), null);
    assert.equal(roleOf(node("h3")), "heading");
    assert.equal(roleOf(node("input", { type: "submit" })), "button");
    assert.equal(roleOf(node("div")), null);
  });

  test("the structural path starts at the nearest anchored ancestor, numbering only repeated tags", () => {
    const pick = node("span", {}, "Third");
    node("body", {}, "", [node("section", { id: "runs" }, "", [node("div"), node("div", {}, "", [node("p"), node("span"), pick])])]);
    assert.equal(structuralPath(pick), '[id="runs"] > div:nth-of-type(2) > span:nth-of-type(2)');

    const loose = node("em");
    node("body", {}, "", [node("main", { id: ":r1:" }, "", [loose])]);
    assert.equal(structuralPath(loose), "body > main > em");
  });

  test("keeps only the ways that find the pick alone, and always the path", () => {
    const save = node("button", { id: "save" }, "Save");
    const twin = node("button", {}, "Add");
    const other = node("button", {}, "Add");
    const body = node("body", {}, "", [node("main", {}, "", [save, twin, other])]);
    const tree = all(body);
    const root: TargetRoot = {
      querySelectorAll(selector) {
        const id = /^\[id="(.*)"\]$/.exec(selector);
        if (id) return tree.filter((n) => n.attrs.id === id[1]);
        if (selector.startsWith("[role=")) return tree.filter((n) => n.tagName === "BUTTON");
        if (selector === "body > main > button:nth-of-type(2)") return [twin];
        return [];
      },
    };

    assert.deepEqual(targetFor(save, root), {
      label: "Save",
      path: "body > main > button:nth-of-type(1)",
      id: "save",
      role: "button",
      name: "Save",
    });
    // "Add" names two buttons, so only the path is kept.
    assert.deepEqual(targetFor(twin, root), { label: "Add", path: "body > main > button:nth-of-type(2)" });
    assert.equal(resolveTarget(targetFor(twin, root), root), twin);
  });
});

describe("who may write a page's tour", () => {
  const CASES: [path: string, editors: Persona[]][] = [
    ["/workshops", ["workshopAdmin", "bothAdmins", "platform"]],
    ["/workshops/[id]", ["workshopAdmin", "bothAdmins", "platform"]],
    ["/workshop-settings/org-secrets", ["workshopAdmin", "bothAdmins", "platform"]],
    ["/scheduler", ["trainingAdmin", "bothAdmins", "platform"]],
    ["/scheduler-settings", ["trainingAdmin", "bothAdmins", "platform"]],
    ["/recordings", ["trainingAdmin", "bothAdmins", "platform"]],
    ["/evals", ["assessmentsAdmin", "platform"]],
    ["/diagnostic", ["assessmentsAdmin", "platform"]],
    ["/diagnostic-settings", ["assessmentsAdmin", "platform"]],
    // Coach Canary sits under Assessments, and its gear, Coach Canary Settings, is theirs too.
    ["/coach-canary", ["assessmentsAdmin", "platform"]],
    ["/coach-canary-settings", ["assessmentsAdmin", "platform"]],
    ["/me", ["platform"]],
    ["/welcome", ["platform"]],
    ["/users", ["platform"]],
    ["/not-in-the-sidebar", ["platform"]],
  ];

  for (const [path, editors] of CASES) {
    test(path, () => {
      const allowed = (Object.keys(PERSONAS) as Persona[]).filter((p) => canEditTour(PERSONAS[p], path));
      assert.deepEqual(allowed.sort(), [...editors].sort());
    });
  }
});
