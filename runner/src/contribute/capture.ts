import { withHarnessAccount } from "../config.js";
import { accountsFor, getRun, log, pool, recordRunAudit, type RunRow } from "../db.js";
import { projectIdentifier } from "../harness.js";
import { readAccountContent, readHarnessScope } from "./harness-org.js";
import { loadTemplateSources } from "../db.js";
import { resolveRunAccount } from "../run-account.js";
import { notifyCapture } from "../slack-notice.js";
import { openSecret } from "../secret-box.js";
import { diffSnapshots, generalizeSuffix, planMerge, type Card, type ChangeItem } from "./diff.js";
import { groupChanges } from "./group.js";
import { applyRecipe, cloudOf, orderRecipes, placeholdersFor, prepareRecipe } from "./recipe.js";
import { loadSnapshot, saveSnapshot, takeSnapshot } from "./snapshot.js";
import type { CaptureSource, Recipe, SnapshotGap, SnapshotItem } from "./types.js";

/**
 * Contribute's three jobs in the runner:
 *
 *   * `runCapture`: read a live workshop, compare it with its starting point,
 *     and fold what changed into the capture's cards;
 *   * `prepareRecipes`: turn the cards someone added to My Content into
 *     recipes;
 *   * `deployMyContent`: build the ticked My Content into a new workshop,
 *     after its official content.
 */

type CaptureRow = {
  id: string;
  run_id: string | null;
  user_id: string;
  workshop_name: string;
  status: string;
  /** The Harness projects ticked in the Capture dialog; every one when null. */
  projects: string[] | null;
  kind: "workshop" | "account";
  harness_token_id: string | null;
  account_level: boolean;
  orgs: string[] | null;
};

const setCapture = (id: string, fields: Record<string, unknown>) => {
  const keys = Object.keys(fields);
  return pool.query(
    `update contribution_captures set ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")}, updated_at = now() where id = $1`,
    [id, ...keys.map((k) => fields[k])],
  );
};

/** The attendees' names, which their own copies of a lab step carry. */
async function attendeeNames(run: RunRow): Promise<string[]> {
  const accounts = await accountsFor(run.id);
  return accounts.flatMap(({ email }) => [email.split("@")[0] ?? email, projectIdentifier(email)]);
}

/**
 * The official content, for a workshop built before starting points were
 * saved: the org-wide template sources it was built from, read the way the
 * workshop's own org is. Only Harness can be compared this way; a cloud has no
 * official copy to set beside it.
 */
async function officialBaseline(run: RunRow): Promise<{ items: SnapshotItem[]; gaps: SnapshotGap[] }> {
  const items: SnapshotItem[] = [];
  const gaps: SnapshotGap[] = [];
  for (const source of await loadTemplateSources(run)) {
    if (source.projectIdentifier !== null) continue;
    const token = openSecret(source.secret);
    if (!token) {
      gaps.push({ source: "harness", detail: `template source ${source.orgIdentifier}: its token cannot be decrypted` });
      continue;
    }
    const reading = await readHarnessScope({ token, accountId: source.accountId, org: source.orgIdentifier });
    items.push(...reading.items);
    gaps.push(...reading.gaps);
  }
  return { items, gaps };
}

async function saveCards(captureId: string, cards: Card[]): Promise<{ added: number; updated: number; gone: number }> {
  const { rows } = await pool.query<{
    id: string;
    change_key: string;
    fingerprint: string;
    choice: string;
    present: boolean;
    recipe_status: string | null;
  }>(`select id, change_key, fingerprint, choice, present, recipe_status from contribution_changes where capture_id = $1`, [captureId]);
  const plan = planMerge(
    rows.map((r) => ({
      id: r.id,
      changeKey: r.change_key,
      fingerprint: r.fingerprint,
      choice: r.choice,
      present: r.present,
      recipeStatus: r.recipe_status,
    })),
    cards,
  );

  const client = await pool.connect();
  try {
    await client.query("begin");
    for (const c of plan.insert) {
      await client.query(
        `insert into contribution_changes
           (capture_id, source, change_key, change_type, title, summary, official_parent, items, fingerprint, position)
         values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9, $10)`,
        [
          captureId,
          c.source,
          c.changeKey,
          c.changeType,
          c.title,
          c.summary,
          c.officialParent ? JSON.stringify(c.officialParent) : null,
          JSON.stringify(c.items),
          c.fingerprint,
          c.position,
        ],
      );
    }
    for (const u of plan.update) {
      const c = u.card;
      await client.query(
        `update contribution_changes
            set change_type = $2, title = $3, summary = $4, official_parent = $5::jsonb, items = $6::jsonb, fingerprint = $7,
                position = $8, present = true, updated_at = now()
                ${u.reprepare ? ", recipe = null, recipe_status = 'preparing', recipe_error = null" : ""}
          where id = $1`,
        [
          u.id,
          c.changeType,
          c.title,
          c.summary,
          c.officialParent ? JSON.stringify(c.officialParent) : null,
          JSON.stringify(c.items),
          c.fingerprint,
          c.position,
        ],
      );
    }
    if (plan.gone.length) {
      await client.query(`update contribution_changes set present = false, updated_at = now() where id = any($1::uuid[])`, [plan.gone]);
    }
    await client.query("commit");
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
  return { added: plan.insert.length, updated: plan.update.length, gone: plan.gone.length };
}

/**
 * Capture Content: everything in the places ticked of a Harness account, read
 * with the person's saved token. No starting point and no comparison, so every
 * item is a card's piece; Harness only, never a cloud.
 */
async function runAccountCapture(capture: CaptureRow): Promise<void> {
  const fail = async (error: string) => {
    await setCapture(capture.id, { status: "failed", error });
    await recordAccountAudit(capture, "failed", { error });
    await notifyCapture(capture.id, false);
  };

  if (!capture.harness_token_id) return fail("The saved token for this capture is gone.");
  const { rows } = await pool.query<{ secret: Buffer; account_id: string }>(
    `select secret, account_id from harness_tokens where id = $1 and user_id = $2`,
    [capture.harness_token_id, capture.user_id],
  );
  const row = rows[0];
  const token = row ? openSecret(row.secret) : null;
  if (!row || !token) return fail("The saved token cannot be opened.");

  await setCapture(capture.id, { status: "capturing", error: null });
  try {
    const read = await readAccountContent(token, row.account_id, { account: capture.account_level, orgs: capture.orgs ?? [] });
    const changes = diffSnapshots([], read.items, { attendeeNames: [] });
    const gaps = read.gaps.map((g) => `${g.source}: ${g.detail}`);
    const grouped = await groupChanges(changes, { workshop: capture.workshop_name, baseline: "account" });
    const counts = await saveCards(capture.id, grouped.cards);
    const notes = grouped.note ? [grouped.note] : [];
    await setCapture(capture.id, {
      status: "ready",
      baseline: null,
      captured_at: new Date(),
      error: [...notes, ...(gaps.length ? [`Some parts could not be read: ${gaps.slice(0, 10).join("; ")}`] : [])].join("\n") || null,
    });
    await recordAccountAudit(capture, "succeeded", { ...counts, items: read.items.length, gaps: gaps.length });
  } catch (err) {
    await fail(err instanceof Error ? err.message : String(err));
    return;
  }
  await notifyCapture(capture.id, true);
  await prepareRecipes(capture.id);
}

async function recordAccountAudit(capture: CaptureRow, outcome: "succeeded" | "failed", detail: Record<string, unknown>): Promise<void> {
  try {
    await pool.query(
      `insert into audit_events (actor_name, via, action, summary, target, target_label, outcome, detail)
       values ('Runner', 'system', 'contribute.capture', $1, $2, $3, $4::audit_outcome, $5::jsonb)`,
      [`Captured ${capture.workshop_name}`, capture.id, capture.workshop_name, outcome, JSON.stringify(detail)],
    );
  } catch (err) {
    console.error(`audit: could not record the capture of ${capture.id}:`, err);
  }
}

export async function runCapture(captureId: string): Promise<void> {
  const { rows } = await pool.query<CaptureRow>(
    `select id, run_id, user_id, workshop_name, status, projects, kind, harness_token_id, account_level, orgs
       from contribution_captures where id = $1`,
    [captureId],
  );
  const capture = rows[0];
  if (!capture) throw new Error(`capture ${captureId} not found`);
  if (capture.kind === "account") return runAccountCapture(capture);

  const fail = async (error: string) => {
    await setCapture(captureId, { status: "failed", error });
    if (capture.run_id)
      await recordRunAudit(capture.run_id, "contribute.capture", `Capture of ${capture.workshop_name} failed`, "failed", { error });
    await notifyCapture(captureId, false);
  };

  const run = capture.run_id ? await getRun(capture.run_id) : undefined;
  if (!run) return fail("The workshop is no longer there to capture.");
  if (run.status !== "ready") return fail("The workshop is not running, so there is nothing live to capture.");

  await setCapture(captureId, { status: "capturing", error: null });
  await log(run.id, "system", "Capturing this workshop's changes for Contribute");

  try {
    const account = await resolveRunAccount(run);
    if (!account.ok) return fail(account.reason);

    await withHarnessAccount(account.account, async () => {
      const latest = await takeSnapshot(run, { projects: capture.projects });
      await saveSnapshot(run.id, "latest", latest);

      // The starting point holds every project; only the ones read now are compared, or each
      // project left unticked would show everything in it as removed.
      const read = new Set(latest.projects);
      const inScope = (i: SnapshotItem) => !i.project || read.has(i.project);
      const stored = await loadSnapshot(run.id, "start");
      const start = stored && { ...stored, items: stored.items.filter(inScope) };
      const names = await attendeeNames(run);
      let changes;
      let baseline: "start" | "official";
      const notes: string[] = [];
      const suffix = run.id.replace(/-/g, "").slice(0, 6);
      if (start) {
        baseline = "start";
        // A starting point saved before projects were read has none, so what the build put in a
        // project is told from what someone added by its tag, as with the official content.
        const startHasProjects = stored!.items.some((i) => i.project);
        changes = diffSnapshots(generalizeSuffix(start.items, suffix), generalizeSuffix(latest.items, suffix), {
          attendeeNames: names,
          ...(startHasProjects ? {} : { madeByBuild: latest.madeByBuild }),
        });
      } else {
        baseline = "official";
        const official = await officialBaseline(run);
        const harnessNow = generalizeSuffix(
          latest.items.filter((i) => i.source === "harness"),
          suffix,
        );
        changes = diffSnapshots(official.items, harnessNow, { attendeeNames: names, madeByBuild: latest.madeByBuild });
        if (run.clouds.length)
          notes.push("This workshop was built before starting points were saved, so only its Harness org could be compared.");
      }

      const gaps = latest.gaps.map((g) => `${g.source}: ${g.detail}`);
      const grouped = await groupChanges(changes, { workshop: run.name, baseline });
      if (grouped.note) notes.push(grouped.note);
      const counts = await saveCards(captureId, grouped.cards);

      await setCapture(captureId, {
        status: "ready",
        baseline,
        captured_at: new Date(),
        error: [...notes, ...(gaps.length ? [`Some parts could not be read: ${gaps.slice(0, 10).join("; ")}`] : [])].join("\n") || null,
      });
      await log(
        run.id,
        "system",
        `Capture ready: ${counts.added} new change(s), ${counts.updated} updated, ${counts.gone} no longer in the workshop`,
      );
      await recordRunAudit(run.id, "contribute.capture", `Captured ${grouped.cards.length} change(s) in ${run.name}`, "succeeded", {
        captureId,
        ...counts,
        gaps: gaps.length,
      });
    });
  } catch (err) {
    await fail(err instanceof Error ? err.message : String(err));
    return;
  }

  await notifyCapture(captureId, true);
  await prepareRecipes(captureId);
}

/**
 * Every change on a capture waiting for its recipe. One that cannot be
 * prepared says why on its card and the rest still are.
 */
export async function prepareRecipes(captureId: string): Promise<void> {
  const { rows } = await pool.query<{ id: string; source: CaptureSource; title: string; items: ChangeItem[]; run_id: string | null }>(
    `select ch.id, ch.source, ch.title, ch.items, c.run_id
       from contribution_changes ch join contribution_captures c on c.id = ch.capture_id
      where ch.capture_id = $1 and ch.choice = 'my_content' and ch.recipe_status = 'preparing'
      order by ch.position`,
    [captureId],
  );
  const runIds = [...new Set(rows.map((r) => r.run_id).filter((id): id is string => !!id))];
  const attendeeProjects = new Set((await Promise.all(runIds.map(accountsFor))).flat().map(({ email }) => projectIdentifier(email)));
  for (const change of rows) {
    try {
      const recipe = await prepareRecipe(change.source, change.title, change.items, { attendeeProjects });
      await pool.query(
        `update contribution_changes set recipe = $2::jsonb, recipe_status = 'ready', recipe_error = null, updated_at = now() where id = $1`,
        [change.id, JSON.stringify(recipe)],
      );
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      await pool.query(`update contribution_changes set recipe_status = 'failed', recipe_error = $2, updated_at = now() where id = $1`, [
        change.id,
        detail,
      ]);
      if (change.run_id)
        await recordRunAudit(change.run_id, "contribute.prepare", `Could not prepare "${change.title}" for My Content`, "failed", {
          error: detail,
        });
    }
  }
}

/** Captures with something waiting: queued captures to run, and kept changes to prepare. */
export async function contributeDue(): Promise<void> {
  const { rows: queued } = await pool.query<{ id: string }>(
    `update contribution_captures set status = 'capturing', updated_at = now()
      where status = 'queued' and requested_at < now() - interval '2 minutes'
      returning id`,
  );
  for (const { id } of queued) await runCapture(id).catch((err: unknown) => console.error(`capture ${id}: ${err}`));

  const { rows: preparing } = await pool.query<{ capture_id: string }>(
    `select distinct capture_id from contribution_changes where recipe_status = 'preparing' and updated_at < now() - interval '2 minutes'`,
  );
  for (const { capture_id } of preparing)
    await prepareRecipes(capture_id).catch((err: unknown) => console.error(`prepare ${capture_id}: ${err}`));
}

/**
 * The My Content an organizer ticked when booking this workshop, built after
 * the official content. Best-effort item by item: a recipe that fails is
 * logged on the run and the workshop carries on, and one for a cloud this
 * workshop does not have is skipped.
 */
export async function deployMyContent(run: RunRow): Promise<void> {
  const ids = run.my_content_capture_ids ?? [];
  if (ids.length === 0) return;

  const { rows } = await pool.query<{ title: string; recipe: Recipe[] | null; recipe_status: string | null; name: string }>(
    `select ch.title, ch.recipe, ch.recipe_status, coalesce(c.my_content_name, c.workshop_name) as name
       from contribution_changes ch join contribution_captures c on c.id = ch.capture_id
      where c.id = any($1::uuid[]) and c.user_id = $2 and ch.choice = 'my_content'
      order by c.created_at, ch.position`,
    [ids, run.user_id],
  );
  if (rows.length === 0) return;

  await log(run.id, "system", `Building ${rows.length} change(s) from My Content`);
  const ctx = { run, placeholders: placeholdersFor(run), log: (m: string) => log(run.id, "stdout", m) };
  let built = 0;
  let failed = 0;
  let skipped = 0;

  // Ordered across every card at once, so a change that uses something from another card comes after it.
  const labels = new Map<Recipe, string>();
  for (const row of rows) {
    const label = `My Content "${row.name}": ${row.title}`;
    if (row.recipe_status !== "ready" || !row.recipe) {
      skipped += 1;
      await log(
        run.id,
        "stderr",
        `${label} skipped — ${row.recipe_status === "failed" ? "its recipe could not be prepared" : "its recipe is not ready yet"}`,
      );
      continue;
    }
    for (const recipe of row.recipe) labels.set(recipe, label);
  }

  for (const recipe of orderRecipes([...labels.keys()])) {
    const label = labels.get(recipe)!;
    const cloud = cloudOf(recipe);
    if (cloud && !run.clouds.includes(cloud)) {
      skipped += 1;
      await log(run.id, "stdout", `${label} skipped — this workshop has no ${cloud}`);
      continue;
    }
    try {
      const outcome = await applyRecipe(ctx, recipe);
      if (outcome.ok) {
        built += 1;
        await log(run.id, "stdout", `${label} built` + (outcome.detail ? ` — ${outcome.detail}` : ""));
      } else {
        failed += 1;
        await log(run.id, "stderr", `${label} not built — ${outcome.detail}`);
      }
    } catch (err) {
      failed += 1;
      await log(run.id, "stderr", `${label} not built — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  await recordRunAudit(
    run.id,
    "contribute.deploy",
    `Built My Content into ${run.name}: ${built} built, ${failed} failed, ${skipped} skipped`,
    failed ? "failed" : "succeeded",
    {
      built,
      failed,
      skipped,
    },
  );
}
