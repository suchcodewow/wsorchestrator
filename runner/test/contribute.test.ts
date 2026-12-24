/**
 * Contribute's own logic, apart from any cloud: what counts as a change, how
 * Claude's grouping is held to its rules, and how a new capture folds into the
 * cards already there without losing a choice someone made.
 *
 * The merge is the part a person would notice going wrong: a choice that
 * resets on the second capture, or a card that vanishes with the workshop, is
 * exactly the kind of break no error message reports.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";

import { hashBody } from "../src/contribute/canonical.js";
import {
  diffSnapshots,
  fingerprintOf,
  generalizeSuffix,
  isAttendeeCopy,
  itemOf,
  planMerge,
  type RawChange,
} from "../src/contribute/diff.js";
import { cardsFrom, changeId } from "../src/contribute/group.js";
import { comparableYaml, itemKey, madeByOrchestrator, placeholderOrg } from "../src/contribute/harness-org.js";
import { fillPlaceholders, fillString, unfilled } from "../src/contribute/placeholders.js";
import { cloudOf, harnessIdentifier, orderRecipes, prepareRecipe } from "../src/contribute/recipe.js";
import type { Recipe, SnapshotItem } from "../src/contribute/types.js";

const item = (key: string, body: unknown, extra: Partial<SnapshotItem> = {}): SnapshotItem => ({
  source: "harness",
  kind: key.split(":")[0]!,
  key,
  name: key.split(":")[1] ?? key,
  body,
  hash: hashBody(body),
  ...extra,
});

describe("placeholders", () => {
  const p = { org_id: "ws_abc", workshop_slug: "spring", suffix: "1a2b3c", project_id: "ws-spring-1a2b3c" };

  test("fills known names, in strings and keys", () => {
    assert.deepEqual(fillPlaceholders({ "{{org_id}}": ["projects/{{ project_id }}/x"] }, p), { ws_abc: ["projects/ws-spring-1a2b3c/x"] });
  });

  test("leaves a name the workshop lacks, and reports it", () => {
    assert.equal(fillString("{{aws_account_id}}", p), "{{aws_account_id}}");
    assert.deepEqual(unfilled({ a: "{{aws_account_id}}" }), ["aws_account_id"]);
  });

  test("a template's own braces are content, not placeholders", () => {
    const chart = "{{ if .Values.on }}{{ end }} {{ include }}";
    assert.equal(fillString(chart, p), chart);
    assert.deepEqual(unfilled(chart), []);
  });
});

describe("reading a Harness org", () => {
  test("the org's identifier becomes a placeholder, as a whole word only", () => {
    assert.deepEqual(placeholderOrg({ ref: "org.ws_abc", other: "ws_abcd", yaml: "orgIdentifier: ws_abc\n" }, "ws_abc"), {
      ref: "org.{{org_id}}",
      other: "ws_abcd",
      yaml: "orgIdentifier: {{org_id}}\n",
    });
  });

  test("YAML compares without the lines a copy rewrites", () => {
    const source = "template:\n  name: build\n  orgIdentifier: authoring\n  type: Stage  \n";
    const copy = "template:\n  orgIdentifier: ws_abc\n  name: build\n  type: Stage\n";
    assert.notEqual(comparableYaml(source), comparableYaml(copy).replace("name: build\n  ", ""));
    assert.equal(comparableYaml(source), "template:\n  name: build\n  type: Stage");
  });

  test("an item's key names its project, so the same id in two projects is two items", () => {
    assert.equal(itemKey("connector", "git"), "connector:git");
    assert.equal(itemKey("db_instance", "dev", "orders"), "db_instance:orders/dev");
    assert.equal(itemKey("db_instance", "dev", "orders", "attendee_jdoe"), "db_instance:attendee_jdoe:orders/dev");
    assert.notEqual(itemKey("pipeline", "build", undefined, "a"), itemKey("pipeline", "build", undefined, "b"));
  });

  test("the copy's provenance tag marks what the build made", () => {
    assert.equal(madeByOrchestrator({ tags: { managed_by: "workshop-orchestrator" } }), true);
    assert.equal(madeByOrchestrator({ tags: { team: "x" } }), false);
  });
});

describe("diffSnapshots", () => {
  test("added, changed and removed, and nothing for an untouched item", () => {
    const base = [item("connector:git", { url: "a" }), item("template:build@v1", { yaml: "x" }), item("variable:old", { value: 1 })];
    const latest = [
      item("connector:git", { url: "a" }),
      item("template:build@v1", { yaml: "y" }),
      item("template:deploy@v1", { yaml: "z" }),
    ];
    const changes = diffSnapshots(base, latest, { attendeeNames: [] });
    assert.deepEqual(
      changes.map((c) => [c.key, c.type]),
      [
        ["template:build@v1", "changed"],
        ["template:deploy@v1", "added"],
        ["variable:old", "removed"],
      ],
    );
    assert.deepEqual(changes[0]!.before, { yaml: "x" });
  });

  test("an account capture compares against nothing, so every item is added and keeps its org", () => {
    const a = { ...item("org:x|connector:git", { url: "a" }), org: "x" };
    const b = { ...item("account|connector:git", { url: "a" }) };
    const changes = diffSnapshots([], [a, b], { attendeeNames: [] });
    assert.deepEqual(
      changes.map((c) => c.type),
      ["added", "added"],
    );
    assert.equal(changes.find((c) => c.key === a.key)!.org, "x");
    assert.equal(changes.find((c) => c.key === b.key)!.org, undefined);
  });

  test("an attendee's own copy is left out, whole-token matches only", () => {
    assert.equal(isAttendeeCopy({ key: "k8s:Namespace/jdoe", name: "jdoe" }, ["jdoe"]), true);
    assert.equal(isAttendeeCopy({ key: "connector:jdoe-git", name: "x" }, ["jdoe"]), true);
    assert.equal(isAttendeeCopy({ key: "x", name: "y", group: "ns_jdoe" }, ["jdoe"]), true);
    assert.equal(isAttendeeCopy({ key: "connector:jdoey", name: "jdoey" }, ["jdoe"]), false);
    assert.equal(isAttendeeCopy({ key: "connector:ab", name: "ab" }, ["ab"]), false);
  });

  test("content in a project is kept even when it is named after an attendee", () => {
    const inProject = item("pipeline:attendee_jdoe:jdoe_build", { yaml: "x" }, { project: "attendee_jdoe" });
    const atOrg = item("connector:jdoe-git", { a: 1 });
    const changes = diffSnapshots([], [inProject, atOrg], { attendeeNames: ["jdoe"] });
    assert.deepEqual(
      changes.map((c) => [c.key, c.project]),
      [["pipeline:attendee_jdoe:jdoe_build", "attendee_jdoe"]],
    );
  });

  test("against official content, what the build made is not an addition", () => {
    const changes = diffSnapshots([], [item("connector:aws", { a: 1 }), item("connector:mine", { a: 2 })], {
      attendeeNames: [],
      madeByBuild: new Set(["connector:aws"]),
    });
    assert.deepEqual(
      changes.map((c) => c.key),
      ["connector:mine"],
    );
  });
});

const change = (key: string, type: RawChange["type"] = "added", source: RawChange["source"] = "harness"): RawChange => ({
  source,
  key,
  kind: key.split(":")[0]!,
  name: key,
  type,
  after: { k: key },
  hash: hashBody(key),
});

describe("cardsFrom", () => {
  const changes = [change("template:stage@v1"), change("template:step@v1"), change("variable:noise"), change("connector:lonely")];

  test("chains group, noise drops, and a forgotten item gets a card of its own", () => {
    const cards = cardsFrom(changes, {
      cards: [
        {
          primary: "harness|template:stage@v1",
          members: ["harness|template:step@v1", "harness|template:stage@v1"],
          title: "Added stage",
          summary: "s",
          official_parent: null,
        },
        { primary: "harness|invented", members: ["harness|invented"], title: "Made up", summary: "", official_parent: null },
      ],
      noise: [{ id: "harness|variable:noise", reason: "a suffix" }],
    });
    assert.equal(cards.length, 2);
    const stage = cards.find((c) => c.changeKey === "harness|template:stage@v1")!;
    assert.deepEqual(
      stage.items.map((i) => i.key),
      ["template:stage@v1", "template:step@v1"],
    );
    assert.ok(cards.some((c) => c.changeKey === "harness|connector:lonely" && c.title === "Added connector connector:lonely"));
  });

  test("a piece the title and summary leave out is named on the card, as a repository with where it lives", () => {
    const pieces = [
      change("pipeline:Migrate"),
      { ...change("code_repo:brownfield-aws-azure-resources"), kind: "code_repo", name: "brownfield-aws-azure-resources" },
    ];
    const [card] = cardsFrom(pieces, {
      cards: [
        {
          primary: changeId(pieces[0]!),
          members: pieces.map(changeId),
          title: "Added pipeline pipeline:Migrate",
          summary: "",
          official_parent: null,
        },
      ],
      noise: [],
    });
    assert.match(card!.summary, /Also includes: code repository brownfield-aws-azure-resources \(org\)\./);
  });

  test("without Claude, every change is still kept", () => {
    assert.equal(cardsFrom(changes, null).length, 4);
  });

  test("a card never spans two sources", () => {
    const mixed = [change("template:a@v1"), change("k8s:Deployment:web", "added", "azure")];
    const cards = cardsFrom(mixed, {
      cards: [{ primary: changeId(mixed[0]!), members: mixed.map(changeId), title: "t", summary: "", official_parent: null }],
      noise: [],
    });
    assert.equal(cards.length, 2);
  });
});

describe("planMerge", () => {
  const card = (key: string, body: string) => {
    const items = [itemOf({ ...change(key), hash: hashBody(body) })];
    return { ...cardsFrom([change(key)], null)[0]!, changeKey: `harness|${key}`, items, fingerprint: fingerprintOf(items) };
  };

  test("new cards are added, a change still there keeps its choice, one gone stays and is marked", () => {
    const kept = card("connector:a", "v1");
    const plan = planMerge(
      [
        {
          id: "1",
          changeKey: "harness|connector:a",
          fingerprint: kept.fingerprint,
          choice: "recommend",
          present: true,
          recipeStatus: null,
        },
        { id: "2", changeKey: "harness|connector:gone", fingerprint: "f", choice: "my_content", present: true, recipeStatus: "ready" },
      ],
      [kept, card("connector:new", "v1")],
    );
    assert.deepEqual(
      plan.insert.map((c) => c.changeKey),
      ["harness|connector:new"],
    );
    assert.deepEqual(
      plan.update.map((u) => [u.id, u.edited, u.reprepare]),
      [["1", false, false]],
    );
    assert.deepEqual(plan.gone, ["2"]);
  });

  test("an edited change kept in My Content gets its recipe again", () => {
    const plan = planMerge(
      [
        {
          id: "1",
          changeKey: "harness|connector:a",
          fingerprint: card("connector:a", "v1").fingerprint,
          choice: "my_content",
          present: true,
          recipeStatus: "ready",
        },
      ],
      [card("connector:a", "v2")],
    );
    assert.deepEqual(
      plan.update.map((u) => [u.edited, u.reprepare]),
      [[true, true]],
    );
  });

  test("a card already marked gone is not marked again", () => {
    const plan = planMerge(
      [{ id: "1", changeKey: "harness|x", fingerprint: "f", choice: "ignore", present: false, recipeStatus: null }],
      [],
    );
    assert.deepEqual(plan.gone, []);
  });
});

describe("recipes", () => {
  test("Harness content goes in dependency order, clusters last", () => {
    const recipes: Recipe[] = [
      { type: "k8s_manifests", cloud: "azure", manifests: [] },
      { type: "harness", kind: "template", identifier: "t", body: {} },
      { type: "arm_template", template: {} },
      { type: "harness", kind: "connector", identifier: "c", body: {} },
    ];
    assert.deepEqual(
      orderRecipes(recipes).map((r) => (r.type === "harness" ? r.kind : r.type)),
      ["connector", "template", "arm_template", "k8s_manifests"],
    );
  });

  test("a stage template comes after the step template it uses, whichever was captured first", () => {
    const stage: Recipe = {
      type: "harness",
      kind: "template",
      identifier: "demo_stage@v1",
      body: {
        yaml: "template:\n  identifier: demo_stage\n  spec:\n    steps:\n      - step:\n          template:\n            templateRef: org.hello_step\n",
      },
    };
    const step: Recipe = {
      type: "harness",
      kind: "template",
      identifier: "hello_step@v1",
      body: { yaml: "template:\n  identifier: hello_step\n" },
    };
    const similar: Recipe = {
      type: "harness",
      kind: "template",
      identifier: "hello@v1",
      body: { yaml: "template:\n  identifier: hello\n" },
    };
    const ids = (rs: Recipe[]) => rs.map((r) => (r.type === "harness" ? r.identifier : r.type));
    assert.deepEqual(ids(orderRecipes([stage, step])), ["hello_step@v1", "demo_stage@v1"]);
    assert.deepEqual(ids(orderRecipes([stage, similar])), ["demo_stage@v1", "hello@v1"], "hello_step does not reference hello");
  });

  test("a project's content builds into its project, an attendee's into every attendee's, once", async () => {
    const added = (key: string, project?: string) => ({
      ...itemOf(change(key)),
      ...(project ? { project } : {}),
      body: { yaml: "pipeline:\n  projectIdentifier: {{harness_project_id}}\n" },
    });
    assert.equal(harnessIdentifier({ key: "db_instance:shared:orders/dev", kind: "db_instance", project: "shared" }), "orders/dev");
    const recipes = await prepareRecipe(
      "harness",
      "Build pipeline",
      [
        added("pipeline:attendee_a:build", "attendee_a"),
        added("pipeline:attendee_b:build", "attendee_b"),
        added("pipeline:shared:build", "shared"),
      ],
      { attendeeProjects: new Set(["attendee_a", "attendee_b"]) },
    );
    assert.deepEqual(
      recipes.map((r) => (r.type === "harness" ? [r.identifier, r.project, r.attendees ?? false] : r.type)),
      [
        ["build", "attendee_a", true],
        ["build", "shared", false],
      ],
    );
  });

  test("a database instance comes after its schema", () => {
    const schema: Recipe = { type: "harness", kind: "db_schema", identifier: "orders", body: {} };
    const instance: Recipe = { type: "harness", kind: "db_instance", identifier: "orders/dev", body: { schema: "orders" } };
    assert.deepEqual(
      orderRecipes([instance, schema]).map((r) => (r.type === "harness" ? r.kind : r.type)),
      ["db_schema", "db_instance"],
    );
  });

  test("each recipe names the cloud it needs", () => {
    assert.equal(cloudOf({ type: "harness", kind: "x", identifier: "x", body: {} }), null);
    assert.equal(cloudOf({ type: "cloud_control", resources: [] }), "aws");
    assert.equal(cloudOf({ type: "gcp_rest", steps: [] }), "gcp");
    assert.equal(cloudOf({ type: "k8s_manifests", cloud: "azure", manifests: [] }), "azure");
  });
});

describe("generalizeSuffix", () => {
  test("the workshop's own suffix becomes a placeholder, in names and keys, and the hash follows", () => {
    const [out] = generalizeSuffix([item("azure:sa", { name: "ctest1a2b3c", tags: { "ws-1a2b3c": "x" }, other: "ffffff" })], "1a2b3c");
    assert.deepEqual(out!.body, { name: "ctest{{suffix}}", tags: { "ws-{{suffix}}": "x" }, other: "ffffff" });
    assert.equal(out!.hash, hashBody(out!.body));
  });

  test("both sides generalized, an untouched item is still no change", () => {
    const before = [item("azure:sa", { name: "ctest1a2b3c" })];
    assert.deepEqual(diffSnapshots(generalizeSuffix(before, "1a2b3c"), generalizeSuffix(before, "1a2b3c"), { attendeeNames: [] }), []);
  });
});
