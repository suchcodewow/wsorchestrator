import { log, pool, type Cloud, type RunRow } from "../db.js";
import { orgIdentifier } from "../harness.js";
import { readAws, awsCluster } from "./aws.js";
import { readAzure, azureCluster } from "./azure.js";
import { readGcp, gcpCluster } from "./gcp.js";
import { readWorkshopOrg } from "./harness-org.js";
import { readCluster } from "./kubernetes.js";
import type { ClusterConnection, CloudReader, Snapshot, SnapshotGap, SnapshotItem } from "./types.js";

/**
 * A whole workshop at one moment: its Harness org's own level and its projects, everything in
 * each of its clouds, and each cloud's cluster. Readers that cannot finish
 * leave a gap and the rest is still taken, so a capture never loses the parts
 * it could read because of the part it could not.
 *
 * Harness calls go to whichever account the run was built in, so this is
 * called inside `withHarnessAccount` (the build already is; a capture sets it
 * up itself).
 */

const READERS: Record<Cloud, { read: CloudReader; cluster: (run: RunRow) => Promise<ClusterConnection | null> }> = {
  azure: { read: readAzure, cluster: azureCluster },
  gcp: { read: readGcp, cluster: gcpCluster },
  aws: { read: readAws, cluster: awsCluster },
};

export type SnapshotKind = "start" | "latest";

/**
 * `madeByBuild` is the keys the copy or the catalog tagged as theirs. It is not
 * stored: only a capture of a workshop with no starting point needs it, to tell
 * the build's own content from what someone added. `projects` is the Harness
 * projects that were read: those asked for, or every one in the org when
 * `opts.projects` is null or left out.
 */
export async function takeSnapshot(
  run: RunRow,
  opts: { harness?: boolean; projects?: string[] | null } = {},
): Promise<Snapshot & { madeByBuild: Set<string>; projects: string[] }> {
  const items: SnapshotItem[] = [];
  const gaps: SnapshotGap[] = [];
  let madeByBuild = new Set<string>();
  let projects: string[] = [];
  const say = (message: string) => log(run.id, "system", message);

  if (opts.harness !== false) {
    try {
      const org = await readWorkshopOrg(orgIdentifier(run.name, run.id), opts.projects ?? null);
      items.push(...org.items);
      gaps.push(...org.gaps);
      madeByBuild = org.tagged;
      projects = org.projects;
    } catch (err) {
      gaps.push({ source: "harness", detail: err instanceof Error ? err.message : String(err) });
    }
  }

  if (!run.harness_only) {
    for (const cloud of run.clouds) {
      const reader = READERS[cloud];
      try {
        const read = await reader.read({ run, log: say });
        items.push(...read.items);
        gaps.push(...read.gaps);
      } catch (err) {
        gaps.push({ source: cloud, detail: err instanceof Error ? err.message : String(err) });
      }

      try {
        const conn = await reader.cluster(run);
        if (conn) {
          const read = await readCluster(conn, {});
          // A cluster's objects belong to the cloud the cluster runs in, so
          // they appear on that cloud's tab.
          items.push(...read.items.map((i) => ({ ...i, source: cloud })));
          gaps.push(...read.gaps.map((g) => ({ ...g, source: cloud })));
        }
      } catch (err) {
        gaps.push({ source: cloud, detail: `cluster: ${err instanceof Error ? err.message : String(err)}` });
      }
    }
  }

  return { takenAt: new Date().toISOString(), items, gaps, madeByBuild, projects };
}

export async function saveSnapshot(runId: string, kind: SnapshotKind, snapshot: Snapshot): Promise<void> {
  await pool.query(
    `insert into workshop_snapshots (run_id, kind, taken_at, items, gaps)
     values ($1, $2, $3, $4::jsonb, $5::jsonb)
     on conflict (run_id, kind) do update set taken_at = excluded.taken_at, items = excluded.items, gaps = excluded.gaps`,
    [runId, kind, snapshot.takenAt, JSON.stringify(snapshot.items), JSON.stringify(snapshot.gaps)],
  );
}

export async function loadSnapshot(runId: string, kind: SnapshotKind): Promise<Snapshot | null> {
  const { rows } = await pool.query<{ taken_at: Date; items: SnapshotItem[]; gaps: SnapshotGap[] }>(
    `select taken_at, items, gaps from workshop_snapshots where run_id = $1 and kind = $2`,
    [runId, kind],
  );
  const row = rows[0];
  return row ? { takenAt: row.taken_at.toISOString(), items: row.items, gaps: row.gaps } : null;
}

/**
 * The starting point, taken once when a workshop first finishes building.
 * Best-effort: a workshop is ready whether or not this worked, and one with
 * no starting point is compared against the site's official content instead.
 */
export async function takeStartSnapshot(run: RunRow): Promise<void> {
  if (run.mode !== "workshop") return;
  if (await loadSnapshot(run.id, "start")) return;
  try {
    await log(run.id, "system", "Saving the workshop's starting point for Contribute");
    const snapshot = await takeSnapshot(run);
    await saveSnapshot(run.id, "start", snapshot);
    await log(
      run.id,
      "system",
      `Starting point saved: ${snapshot.items.length} item(s)` +
        (snapshot.gaps.length ? `, ${snapshot.gaps.length} part(s) could not be read` : ""),
    );
  } catch (err) {
    await log(run.id, "stderr", `Could not save the starting point for Contribute: ${err instanceof Error ? err.message : String(err)}`);
  }
}
