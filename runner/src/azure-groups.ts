/**
 * Tearing down a run's Azure environment by deleting its resource groups
 * outright, the Azure counterpart of deleting a GCP project or closing an AWS
 * account.
 *
 * Everything a workshop or challenge builds in Azure lives in the run's own
 * resource groups: the AKS cluster (and the node resource group AKS manages for
 * it, which Azure removes with the cluster), the challenge vnets and subnets,
 * the scenario NSGs, and every role assignment, all of which are scoped to the
 * group. Deleting the group removes them all, so teardown no longer runs
 * `tofu destroy` and no longer depends on the run's Terraform state. The few
 * things outside the group, the attendees' Entra users and the Harness app
 * registration, are deleted directly (see `graph.ts`).
 *
 * QA and production share the one Azure subscription, so `groupDeleteRefusal`
 * is what keeps one environment's teardown out of the other's groups.
 */

import { armDelete, armGet, armPath } from "./graph.js";
import { runLabel } from "./gcp-projects.js";
import { httpStatusOf } from "./retry.js";

const API_VERSION = "2021-04-01";

/** A resource group, as far as teardown needs to know it. */
export type AzureGroup = {
  name: string;
  /** "Succeeded" while it stands, "Deleting" once a delete is under way. */
  provisioningState: string;
  /** The resource that owns the group, for one Azure manages itself (AKS's node group). */
  managedBy: string;
  tags: Record<string, string>;
};

export type GroupGuard = {
  runId: string;
  /** Workshop groups are `ws-…`, a challenge's are `ch-…` (see config.ts). */
  mode: "workshop" | "challenge";
  /** The names the run computes, which pass the name check whatever their shape. */
  known: readonly string[];
};

/**
 * Whether `name` has the shape of one of this run's groups: the run's short id
 * at the end, as `makeResourceGroupName` and `makeChallengeResourceGroup` put
 * it there. The slug is not checked, so a run whose slug changed after it was
 * built is still recognised; the `run_id` tag is what makes the match exact.
 */
export function isRunGroupName(name: string, runId: string, mode: GroupGuard["mode"]): boolean {
  const hex = runId.replace(/-/g, "");
  const shape =
    mode === "workshop"
      ? new RegExp(`^ws-[a-z0-9-]*-${hex.slice(0, 6)}$`)
      : new RegExp(`^ch(-[a-z0-9-]*)?-${hex.slice(0, 4)}-[0-9a-f]{6}$`);
  return shape.test(name);
}

/**
 * Why `group` must not be deleted on this run's behalf, or null if it may.
 *
 * Every condition is one the run's own group always meets, so a refusal means
 * the name is wrong or the group is not what it seems. Teardown then fails and
 * waits for a person rather than guessing. The `managed_by` tag alone is not
 * enough: every run in QA and production carries it, in the same subscription.
 * The `run_id` tag is what tells this run's groups apart.
 */
export function groupDeleteRefusal(group: AzureGroup, guard: GroupGuard): string | null {
  const name = group.name;
  if (group.managedBy) return `${name} is managed by ${group.managedBy}, which removes it itself`;
  if (!guard.known.includes(name) && !isRunGroupName(name, guard.runId, guard.mode)) {
    return `${name} is not named like one of this run's resource groups`;
  }
  if (group.tags.managed_by !== "workshop-orchestrator") return `${name} is not tagged managed_by=workshop-orchestrator`;
  const expected = runLabel(guard.runId);
  if (group.tags.run_id !== expected) return `${name} is tagged run_id=${group.tags.run_id ?? "(none)"}, not this run's ${expected}`;
  return null;
}

/** Whether a delete is already under way, which is all a teardown asks of it. */
export function isDeleting(group: AzureGroup): boolean {
  return group.provisioningState.toLowerCase() === "deleting";
}

/**
 * Why the app registration found under the run's Harness identity name must not
 * be deleted, or null if it may. The name is the run's own (it carries the run's
 * short id), and the description is the one `modules/harness-azure-sp` gives
 * every registration it makes.
 */
export function applicationDeleteRefusal(app: { displayName: string; description: string }, name: string): string | null {
  if (app.displayName !== name) return `it is named "${app.displayName}", not this run's "${name}"`;
  if (!app.description.startsWith("Workshop Orchestrator:")) return `its description does not mark it as the Workshop Orchestrator's`;
  return null;
}

type GroupResource = {
  name?: string;
  managedBy?: string;
  tags?: Record<string, string>;
  properties?: { provisioningState?: string };
};

function toGroup(g: GroupResource): AzureGroup {
  return {
    name: g.name ?? "",
    provisioningState: g.properties?.provisioningState ?? "",
    managedBy: g.managedBy ?? "",
    tags: g.tags ?? {},
  };
}

function groupPath(subscriptionId: string, name: string): string {
  return `/subscriptions/${subscriptionId}/resourcegroups/${encodeURIComponent(name)}?api-version=${API_VERSION}`;
}

/** The group, or null if there is none by that name: never created, or already deleted. */
export async function getResourceGroup(subscriptionId: string, name: string): Promise<AzureGroup | null> {
  try {
    return toGroup(await armGet<GroupResource>(groupPath(subscriptionId, name)));
  } catch (err) {
    if (httpStatusOf(err) === 404) return null;
    throw err;
  }
}

/**
 * Groups in the subscription tagged with this run's `run_id`. Found by tag, not
 * computed, so a challenge competitor whose roster row was lost is still found.
 * Unioned with the names the run computes, never a replacement for them.
 */
export async function searchRunResourceGroups(subscriptionId: string, runId: string): Promise<AzureGroup[]> {
  const filter = encodeURIComponent(`tagName eq 'run_id' and tagValue eq '${runLabel(runId)}'`);
  let next: string | undefined = `/subscriptions/${subscriptionId}/resourcegroups?api-version=${API_VERSION}&$filter=${filter}`;
  const groups: AzureGroup[] = [];
  while (next) {
    const page: { value?: GroupResource[]; nextLink?: string } = await armGet(next);
    for (const g of page.value ?? []) groups.push(toGroup(g));
    next = page.nextLink ? armPath(page.nextLink) : undefined;
  }
  return groups;
}

/** Ask Azure to delete the group. Not waited on; a group already gone counts as deleted. */
export async function deleteResourceGroup(subscriptionId: string, name: string): Promise<"accepted" | "gone"> {
  return armDelete(groupPath(subscriptionId, name));
}
