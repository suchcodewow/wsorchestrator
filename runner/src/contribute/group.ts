import { askJson } from "./claude.js";
import { fingerprintOf, itemOf, type Card, type RawChange } from "./diff.js";
import type { CaptureSource } from "./types.js";

/**
 * Claude's half of a capture: turning the differences `diff.ts` found into
 * the cards a person reviews.
 *
 *   * **Noise out.** A difference that exists only because the workshop's own
 *     names, ids, regions or generated values differ from where the content
 *     came from is not a change anyone made.
 *   * **Chains together.** A new stage template and the step templates written
 *     for it are one card. A step added to an official stage is a card about
 *     the step, with the official stage named as its parent, which the page
 *     shows greyed out because it is not the contributor's to remove.
 *   * **Words a person reads**: a short title and a sentence or two on what
 *     changed.
 *
 * The cards' identity is not Claude's to choose: each is keyed by the item
 * it is about, so the same change keeps its card, and the choice made on it,
 * from one capture to the next.
 */

const MAX_BODY_CHARS = 12_000;
const MAX_PROMPT_CHARS = 600_000;

export const changeId = (c: Pick<RawChange, "source" | "key">) => `${c.source}|${c.key}`;

const clip = (value: unknown) => {
  if (value === undefined) return undefined;
  const text = JSON.stringify(value);
  return text.length > MAX_BODY_CHARS ? `${text.slice(0, MAX_BODY_CHARS)}… (cut, ${text.length} characters in all)` : text;
};

const SYSTEM = `You review what changed in a hands-on training workshop between its starting point and now, so the person who ran it can choose what to keep.

The workshop has a Harness organization (connectors, templates, environments, infrastructure definitions, services, variables, secrets, policies, filters) and cloud resources (Azure, GCP, AWS, and Kubernetes objects in each cloud's cluster). You are given every item that differs: added, changed or removed, with its configuration before and after.

Do three things.

1. Drop noise. A difference is noise when it exists only because names, identifiers, regions, account or project ids, generated suffixes, timestamps, counters or default values differ, or because the platform rewrote a field on its own, and not because a person changed what the thing does. Placeholders like {{org_id}} or {{project_id}} stand for the workshop's own names and are never a change. A copy of the same thing made for one attendee is noise too. Content inside a Harness project (an item with a project) was chosen to be read and is never noise for being in an attendee's project; the same item, made the same way in several projects, goes on one card. When in doubt, keep it: a person can ignore a card, but cannot recover one you dropped.

2. Group chains into cards. A card is one change a person would describe in one sentence. Put items that only make sense together on one card: a new stage template with the step templates written for it, a deployment with its service and config map, a resource with the role assignment made for it. Each card names its primary item, the one the change is about. When an item that existed at the start (an official item) changed because something was added inside it, such as a step added to an official stage template, the card's primary item is that changed item and official_parent names it, so the page can show the official part greyed out with the addition under it.

3. Write a title (under 80 characters, plain words, starting with what happened, such as "Added stage template Build and Test" or "Changed connector GitHub to use a token") and a summary of one or two sentences saying what changed and why it matters to someone running the workshop again.

The title and summary must name every kind of thing on the card, dependencies included. A repository, registry, workspace, pipeline, connector, secret, policy or variable that a card includes only because something else needs it is still named: say "with the code repository X and the secret Y", never leave one out because it is a supporting piece. Item kinds include Harness Code repositories (code_repo), Artifact Registry registries (registry), IaCM workspaces and variable sets, Database DevOps schemas and instances, and pipelines, as well as the kinds listed above. An item with a project is in that project; one without is at the org's level, and the summary says which when a card mixes the two.

Every item id you are given appears exactly once: in one card's members, or in noise. Use the ids exactly as given.`;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["cards", "noise"],
  properties: {
    cards: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["primary", "members", "title", "summary", "official_parent"],
        properties: {
          primary: { type: "string" },
          members: { type: "array", items: { type: "string" } },
          title: { type: "string" },
          summary: { type: "string" },
          official_parent: {
            anyOf: [
              {
                type: "object",
                additionalProperties: false,
                required: ["id", "name"],
                properties: { id: { type: "string" }, name: { type: "string" } },
              },
              { type: "null" },
            ],
          },
        },
      },
    },
    noise: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "reason"],
        properties: { id: { type: "string" }, reason: { type: "string" } },
      },
    },
  },
} as const;

type Reply = {
  cards: { primary: string; members: string[]; title: string; summary: string; official_parent: { id: string; name: string } | null }[];
  noise: { id: string; reason: string }[];
};

export function promptFor(changes: RawChange[], context: { workshop: string; baseline: "start" | "official" | "account" }): string {
  const lines = [
    `Workshop: ${context.workshop}`,
    context.baseline === "account"
      ? "Not compared: this is everything read from a Harness account, so every item is listed as added. Items are at the account's level or in an org, and each says which. Group the pieces that belong together as usual."
      : context.baseline === "start"
        ? "Compared against: the workshop's own starting point, saved when it finished building."
        : "Compared against: the site's official content, because this workshop has no saved starting point. Items the build itself made are already left out.",
    "",
    "Items that differ:",
  ];
  let used = lines.join("\n").length;
  for (const c of changes) {
    const entry = JSON.stringify({
      id: changeId(c),
      source: c.source,
      kind: c.kind,
      name: c.name,
      ...(c.group ? { inside: c.group } : {}),
      ...(c.project ? { project: c.project } : {}),
      ...(c.org ? { org: c.org } : {}),
      change: c.type,
      ...(c.before !== undefined ? { before: clip(c.before) } : {}),
      ...(c.after !== undefined ? { after: clip(c.after) } : {}),
    });
    // A capture too big for one prompt still gets every item: past the
    // budget, items go in by name only and Claude groups them on that.
    const short = JSON.stringify({
      id: changeId(c),
      source: c.source,
      kind: c.kind,
      name: c.name,
      ...(c.project ? { project: c.project } : {}),
      change: c.type,
      note: "configuration left out for length",
    });
    const text = used + entry.length < MAX_PROMPT_CHARS ? entry : short;
    used += text.length + 1;
    lines.push(text);
  }
  return lines.join("\n");
}

/** Words for an item's kind, as the page shows it. */
const KIND_LABELS: Record<string, string> = {
  code_repo: "code repository",
  registry: "artifact registry",
  iacm_workspace: "IaCM workspace",
  iacm_variable_set: "IaCM variable set",
  db_schema: "database schema",
  db_instance: "database instance",
  policy_set: "policy set",
};

const kindLabel = (kind: string) => KIND_LABELS[kind] ?? kind.replace(/^k8s:/, "").replace(/_/g, " ");

/**
 * What a card says about its own pieces, whatever Claude wrote: every piece
 * not already named in the title or summary, by kind and name, with where it
 * lives. A repository only there as a dependency is still on the card's face.
 */
export function includesLine(title: string, summary: string, items: RawChange[]): string {
  const said = `${title} ${summary}`.toLowerCase();
  const missing = items.filter((i) => !said.includes(i.name.toLowerCase()));
  if (!missing.length) return "";
  const shown = missing
    .slice(0, 12)
    .map(
      (i) =>
        `${kindLabel(i.kind)} ${i.name}${i.project ? ` (project ${i.project})` : i.source === "harness" ? (i.org ? ` (org ${i.org})` : i.key.startsWith("account|") ? " (account)" : " (org)") : ""}`,
    );
  return `Also includes: ${shown.join(", ")}${missing.length > shown.length ? `, and ${missing.length - shown.length} more` : ""}.`;
}

const titleOf = (c: RawChange) =>
  `${c.type === "added" ? "Added" : c.type === "changed" ? "Changed" : "Removed"} ${c.kind.replace(/^k8s:/, "")} ${c.name}`;

/**
 * Turn Claude's reply into cards, holding it to the rules the prompt states:
 * an id it invented is ignored, one it forgot gets a card of its own, and one
 * it put on two cards stays on the first.
 */
export function cardsFrom(changes: RawChange[], reply: Reply | null): Card[] {
  const byId = new Map(changes.map((c) => [changeId(c), c]));
  const placed = new Set<string>();
  for (const n of reply?.noise ?? []) if (byId.has(n.id)) placed.add(n.id);

  const cards: Card[] = [];
  const make = (
    primary: RawChange,
    members: RawChange[],
    title: string,
    summary: string,
    parent: { id: string; name: string } | null,
  ): Card => {
    const pieces = [primary, ...members.filter((m) => m !== primary)];
    const items = pieces.map(itemOf);
    const also = includesLine(title, summary, pieces);
    const parentChange = parent ? byId.get(parent.id) : undefined;
    return {
      source: primary.source as CaptureSource,
      changeKey: changeId(primary),
      changeType: primary.type,
      title: title.trim().slice(0, 200) || titleOf(primary),
      summary: [summary.trim(), also].filter(Boolean).join(" "),
      officialParent: parent ? { key: parent.id, kind: parentChange?.kind ?? "", name: parent.name } : null,
      items,
      fingerprint: fingerprintOf(items),
      position: 0,
    };
  };

  for (const card of reply?.cards ?? []) {
    const members = card.members.filter((id) => byId.has(id) && !placed.has(id));
    const primaryId = members.includes(card.primary) ? card.primary : (members[0] ?? null);
    if (!primaryId) continue;
    // One source per card: a card lives on one tab.
    const primary = byId.get(primaryId)!;
    const same = members.map((id) => byId.get(id)!).filter((m) => m.source === primary.source);
    for (const m of same) placed.add(changeId(m));
    cards.push(make(primary, same, card.title, card.summary, card.official_parent));
  }
  for (const c of changes) {
    if (!placed.has(changeId(c))) cards.push(make(c, [c], titleOf(c), "", null));
  }

  cards.sort((a, b) => a.source.localeCompare(b.source) || a.title.localeCompare(b.title));
  return cards.map((card, position) => ({ ...card, position }));
}

/**
 * The cards for one capture. Without Claude (no key, a refusal, an outage)
 * every difference still gets a card of its own, with its full copy saved:
 * the point of capturing is that nothing is lost when the workshop is torn
 * down, and grouping can wait for the next capture.
 */
export async function groupChanges(
  changes: RawChange[],
  context: { workshop: string; baseline: "start" | "official" | "account" },
): Promise<{ cards: Card[]; note: string | null }> {
  if (changes.length === 0) return { cards: [], note: null };
  try {
    const reply = await askJson<Reply>({
      system: SYSTEM,
      user: promptFor(changes, context),
      schema: SCHEMA as unknown as Record<string, unknown>,
    });
    return { cards: cardsFrom(changes, reply), note: null };
  } catch (err) {
    return { cards: cardsFrom(changes, null), note: `Changes were saved ungrouped: ${err instanceof Error ? err.message : String(err)}` };
  }
}
