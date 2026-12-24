import { hashBody } from "./canonical.js";
import type { CaptureSource, SnapshotItem } from "./types.js";

/**
 * The deterministic half of a capture: which items differ between the
 * baseline and now. What they mean, and how they group into cards, is
 * Claude's half (`group.ts`); nothing here guesses.
 */

export type ChangeType = "added" | "changed" | "removed";

/** One item that differs, with full copies of both sides so nothing depends on the workshop still existing. */
export type RawChange = {
  source: CaptureSource;
  key: string;
  kind: string;
  name: string;
  group?: string;
  project?: string;
  org?: string;
  type: ChangeType;
  before?: unknown;
  after?: unknown;
  /** The item's latest hash, or its last hash when it is gone. */
  hash: string;
};

/** A stored item on a change card: the latest copy of one thing the change is made of. */
export type ChangeItem = {
  key: string;
  kind: string;
  name: string;
  group?: string;
  /** The Harness project it is in; absent at the org's level and for the clouds. */
  project?: string;
  /** The org it is in, for an account capture. */
  org?: string;
  type: ChangeType;
  body: unknown;
  before?: unknown;
  hash: string;
};

export type DiffOptions = {
  /**
   * The attendees' usernames and project identifiers. An item named after
   * one is that attendee's own copy of a lab step, not a change to the
   * workshop, and is left out.
   */
  attendeeNames: string[];
  /**
   * Keys the copy or the catalog made, for a baseline of official content:
   * those are the workshop being built, not someone adding to it, so an
   * item with one of these keys that the baseline lacks is not "added".
   */
  madeByBuild?: Set<string>;
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * True when the item's key, name or group carries an attendee's name as a
 * whole token: `jdoe`, `jdoe-api`, `ns-jdoe` and `jdoe_test` all match,
 * `jdoey` does not. Names shorter than three characters are ignored, since
 * they would match half the cluster.
 */
export function isAttendeeCopy(item: Pick<SnapshotItem, "key" | "name" | "group">, attendeeNames: string[]): boolean {
  const names = [...new Set(attendeeNames.map((n) => n.toLowerCase()).filter((n) => n.length >= 3))];
  if (names.length === 0) return false;
  const pattern = new RegExp(`(^|[^a-z0-9])(${names.map(escape).join("|")})($|[^a-z0-9])`);
  return [item.key, item.name, item.group ?? ""].some((text) => pattern.test(text.toLowerCase()));
}

/**
 * Every occurrence of the workshop's own short suffix (the six characters of
 * its run id every cloud name carries, as in `ws-spring-1a2b3c`) written as
 * `{{suffix}}`, so a kept change builds under the new workshop's names rather
 * than colliding with this one's. Storage account and bucket names are global,
 * and a recipe naming the old workshop's would fail, or worse, succeed under a
 * misleading name. Applied to both sides of a comparison, so it never shows as
 * a change itself; a body that already says `{{suffix}}` is left as it is.
 */
export function generalizeSuffix(items: SnapshotItem[], suffix: string): SnapshotItem[] {
  if (!/^[0-9a-f]{6}$/.test(suffix)) return items;
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return v.split(suffix).join("{{suffix}}");
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [walk(k) as string, walk(x)]));
    return v;
  };
  return items.map((item) => {
    const body = walk(item.body);
    return { ...item, body, hash: hashBody(body) };
  });
}

export function diffSnapshots(base: SnapshotItem[], latest: SnapshotItem[], opts: DiffOptions): RawChange[] {
  const id = (i: SnapshotItem) => `${i.source}|${i.key}`;
  const before = new Map(base.map((i) => [id(i), i]));
  const after = new Map(latest.map((i) => [id(i), i]));
  const out: RawChange[] = [];

  // An attendee's name on something in a project is the project's own name: those were ticked to be read.
  const attendeeCopy = (i: SnapshotItem) => !i.project && isAttendeeCopy(i, opts.attendeeNames);

  for (const [k, now] of after) {
    if (attendeeCopy(now)) continue;
    const was = before.get(k);
    const common = {
      source: now.source,
      key: now.key,
      kind: now.kind,
      name: now.name,
      ...(now.group ? { group: now.group } : {}),
      ...(now.project ? { project: now.project } : {}),
      ...(now.org ? { org: now.org } : {}),
      hash: now.hash,
    };
    if (!was) {
      if (opts.madeByBuild?.has(now.key)) continue;
      out.push({ ...common, type: "added", after: now.body });
    } else if (was.hash !== now.hash) {
      out.push({ ...common, type: "changed", before: was.body, after: now.body });
    }
  }
  for (const [k, was] of before) {
    if (after.has(k) || attendeeCopy(was)) continue;
    out.push({
      source: was.source,
      key: was.key,
      kind: was.kind,
      name: was.name,
      ...(was.group ? { group: was.group } : {}),
      ...(was.project ? { project: was.project } : {}),
      ...(was.org ? { org: was.org } : {}),
      type: "removed",
      before: was.body,
      hash: was.hash,
    });
  }

  return out.sort((a, b) => a.source.localeCompare(b.source) || a.key.localeCompare(b.key));
}

export function itemOf(change: RawChange): ChangeItem {
  return {
    key: change.key,
    kind: change.kind,
    name: change.name,
    ...(change.group ? { group: change.group } : {}),
    ...(change.project ? { project: change.project } : {}),
    ...(change.org ? { org: change.org } : {}),
    type: change.type,
    body: change.type === "removed" ? change.before : change.after,
    ...(change.type === "changed" ? { before: change.before } : {}),
    hash: change.hash,
  };
}

/** Equal when every item on the card is as it was: what says "edited since the last capture". */
export function fingerprintOf(items: ChangeItem[]): string {
  return hashBody(
    items
      .map((i) => `${i.type}:${i.key}:${i.hash}`)
      .sort()
      .join("\n"),
  );
}

/* ------------------------------------------------------------------ *
 * Folding a new capture into the cards already there
 * ------------------------------------------------------------------ */

export type Card = {
  source: CaptureSource;
  /** `source|key` of the item the card is about. Stable from one capture to the next. */
  changeKey: string;
  changeType: ChangeType;
  title: string;
  summary: string;
  officialParent: { key: string; kind: string; name: string } | null;
  items: ChangeItem[];
  fingerprint: string;
  position: number;
};

export type ExistingChange = {
  id: string;
  changeKey: string;
  fingerprint: string;
  choice: string;
  present: boolean;
  recipeStatus: string | null;
};

export type MergePlan = {
  insert: Card[];
  /** A card already there, with its latest copy. `edited` when its contents changed, which makes a kept recipe stale. */
  update: { id: string; card: Card; edited: boolean; reprepare: boolean }[];
  /** Cards from an earlier capture with nothing left in the workshop: kept, and marked. */
  gone: string[];
};

/**
 * What a capture does to the cards: new ones are added, ones already there
 * keep the choice someone made and take the latest copy, and ones whose
 * change is no longer in the workshop stay, marked as gone, so a choice made
 * on a change from a workshop since torn down is never lost.
 */
export function planMerge(existing: ExistingChange[], cards: Card[]): MergePlan {
  const byKey = new Map(existing.map((e) => [e.changeKey, e]));
  const seen = new Set<string>();
  const plan: MergePlan = { insert: [], update: [], gone: [] };

  for (const card of cards) {
    const was = byKey.get(card.changeKey);
    if (!was) {
      plan.insert.push(card);
      continue;
    }
    seen.add(card.changeKey);
    const edited = was.fingerprint !== card.fingerprint;
    plan.update.push({ id: was.id, card, edited, reprepare: edited && was.choice === "my_content" });
  }
  for (const e of existing) {
    if (!seen.has(e.changeKey) && e.present) plan.gone.push(e.id);
  }
  return plan;
}
