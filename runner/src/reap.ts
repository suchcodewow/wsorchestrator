import path from "node:path";
import { resolveRunAccount } from "./run-account.js";
import {
  azureCfg,
  gcpCfg,
  stateBucket,
  TF_ROOT,
  challengeProjectMap,
  challengeResourceGroupMap,
  makeAwsAccountName,
  makeChallengeAwsAccountName,
  makeClusterName,
  makeProjectId,
  makeResourceGroupName,
  makeHarnessIdentity,
  regionFromLocation,
  withHarnessAccount,
} from "./config.js";
import { writeTfvars } from "./workspace.js";
import { summarize } from "./retry.js";
import { tfDestroy, tfInit } from "./terraform.js";
import { deleteAccount, deleteOrgUnit } from "./directory.js";
import { teardownOrder } from "./components.js";
import {
  deleteAccountUser,
  deleteConnector,
  deleteOrg,
  deleteProject,
  deleteSecret,
  listOrgProjects,
  orgIdentifier,
  projectIdentifier,
  revokeOrgDelegateToken,
} from "./harness.js";
import {
  accountsFor,
  deleteAccounts,
  deleteResources,
  claimDestroy,
  loadTemplateSources,
  reapableRuns,
  withRunLock,
  log,
  setDestroyed,
  setDestroyFailed,
  setDestroyRetry,
  type Component,
  type RunRow,
} from "./db.js";
import { decideDestroyFailure } from "./destroy-policy.js";
import { awsErrorOf, callerIdentity, closeAccount, envCredentials, listOrganizationAccounts, planAccountClose } from "./aws.js";
import {
  applicationDeleteRefusal,
  deleteResourceGroup,
  getResourceGroup,
  groupDeleteRefusal,
  isDeleting,
  searchRunResourceGroups,
  type AzureGroup,
} from "./azure-groups.js";
import { deleteApplication, deleteEntraUser, findApplications, type EntraApplication } from "./graph.js";
import {
  awsStateObjects,
  azureStateObjects,
  deleteProject as deleteGcpProject,
  deleteStateObject,
  gcpStateObjects,
  getProject,
  listStateObjects,
  projectDeleteRefusal,
  searchRunProjects,
} from "./gcp-projects.js";

/** Grant-only config: revoking here removes attendee access, not the project. */
const GCP_SANDBOX_TF_SOURCE = "workshops/gcp-sandbox";

/**
 * Destroy every run that is due: past its end time, or explicitly deleted in
 * the UI (see `reapableRuns`). Runs sequentially within this container.
 *
 * Each run is taken under `withRunLock`, so several of these executions can be
 * in flight at once — which they routinely are, since a teardown outlasts the
 * scheduler's tick — without two of them tearing down the same run. Any run
 * another execution is already working is skipped, and the ticks spread across
 * the remaining ones instead of piling onto the first.
 *
 * A teardown gets one attempt. Whether it fails or is killed mid-flight, the run
 * ends in `destroy_failed` with the reason on the row and waits for a person. The
 * single exception is a failure whose message is on a short list of conditions
 * known to clear themselves, which is handed back here for up to
 * `MAX_DESTROY_ATTEMPTS` ticks. See `destroy-policy.ts` for both halves: the
 * retry this replaced cost 9,482 identical attempts on one run, and the flag that
 * replaced *it* stopped three teardowns that would have finished by themselves.
 */
export async function reap(): Promise<void> {
  const runs = await reapableRuns();
  if (runs.length === 0) {
    console.log("reaper: nothing to destroy");
    return;
  }
  console.log(`reaper: destroying ${runs.length} run(s)`);

  for (const run of runs) {
    // Every Harness call in the teardown goes to the account the run was built
    // in — see `withHarnessAccount`. One that cannot be reached any more still
    // has its clouds and attendees torn down; only the Harness half is left.
    const ran = await withRunLock(run.id, async () => {
      const account = await resolveRunAccount(run);
      await withHarnessAccount(account.ok ? account.account : null, () => destroyRun(run, account.ok ? null : account.reason));
    });
    if (!ran) {
      console.log(`reaper: ${run.id} already being destroyed elsewhere, skipping`);
    }
  }
}

async function destroyRun(run: RunRow, harnessUnreachable: string | null): Promise<void> {
  // Claimed before any work starts, and released on every way out below. We hold
  // this run's advisory lock, so finding the claim already taken means the
  // attempt that took it is gone — killed before it could finish or report. That
  // is flagged, not retried: an attempt that dies the same way every time is the
  // one shape a retry budget cannot see, because nothing ever increments it.
  const claim = await claimDestroy(run.id);
  if (claim.outcome === "abandoned") {
    const decision = decideDestroyFailure("died", "", claim.attempts);
    if (decision.action === "retry") {
      await log(run.id, "stderr", decision.note);
      await setDestroyRetry(run.id, decision.note);
      console.error(`reaper: ${run.id} teardown died mid-attempt, retrying next tick`);
      return;
    }
    await log(run.id, "stderr", decision.reason);
    await setDestroyFailed(run.id, decision.reason);
    console.error(`reaper: ${run.id} teardown died mid-attempt again, flagged`);
    return;
  }

  try {
    // Clouds first — the accounts may hold access to them.
    if (run.harness_only) {
      // A sandbox run never ran Terraform, so there is no state to destroy and
      // no cloud to reach into. Its Harness org still goes, below.
    } else if (run.clouds.length === 0) {
      // No-cloud run: only attendee grants on the shared project to revoke.
      await destroySandbox(run);
    } else {
      for (const cloud of run.clouds) {
        if (cloud === "gcp") {
          if (run.mode === "challenge") await destroyGcpPerUser(run);
          else await destroyGcp(run);
        } else if (cloud === "azure") {
          if (run.mode === "challenge") await destroyAzurePerUser(run);
          else await destroyAzure(run);
        } else if (cloud === "aws") {
          if (run.mode === "challenge") await destroyAwsPerUser(run);
          else await destroyAws(run);
        }
        // An unrecognized cloud never got provisioned, so there is nothing to
        // tear down for it.
      }
    }

    if (harnessUnreachable) {
      await log(
        run.id,
        "stderr",
        `Harness organization ${orgIdentifier(run.name, run.id)} and its users left in place — ${harnessUnreachable}`,
      );
    } else {
      await destroyHarness(run);
    }

    const accounts = await accountsFor(run.id);

    // The attendees' Harness account membership, which outlives the org they
    // worked in — see `deleteAccountUser`. Runs before the roster is dropped
    // below, for the same reason the Google deletes do: it is the only record of
    // who has to be removed.
    if (!harnessUnreachable) {
      await removeHarnessUsers(
        run,
        accounts.map((a) => a.email),
      );
    }

    if (accounts.length > 0) {
      await log(run.id, "system", `Deleting ${accounts.length} attendee account(s)`);
      for (const { email } of accounts) {
        await deleteAccount(email);
        await log(run.id, "stdout", `deleted ${email}`);
      }
    }

    if (run.org_unit_path) {
      // `deleteOrgUnit` sweeps whoever is actually in the OU, so this also
      // clears any user the roster above never knew about — e.g. an orphan a
      // gateway 502 left behind when a create failed after Google made the
      // account. It must run before dropping the roster below.
      await log(run.id, "system", `Deleting org unit ${run.org_unit_path}`);
      const outcome = await deleteOrgUnit(run.org_unit_path);
      if (outcome === "held") {
        await log(
          run.id,
          "stdout",
          `Org unit ${run.org_unit_path} has no accounts left but cannot be deleted yet: Google still counts attendees deleted from it ` +
            `before they were moved out, for up to 20 days. It grants nothing and is left for Google to release.`,
        );
      }
    }

    // Only now that the accounts and their OU are gone is it safe to forget the
    // roster. If any step above threw, the run is flagged with the roster intact
    // — so a person's retry still has the record of what is left to delete.
    if (accounts.length > 0) await deleteAccounts(run.id);

    // The list of what this run built described what was standing; nothing is
    // now, so it goes with the resources rather than outliving them on a page
    // that would then be advertising a cluster that is gone.
    await deleteResources(run.id);

    // Logged first: `setDestroyed` may remove the run outright — it does when
    // somebody deleted it — and a log line for a run that is gone has nothing
    // to reference.
    await log(run.id, "system", "Destroyed.");
    await setDestroyed(run.id);
  } catch (err) {
    // One attempt, then a person — except for the named conditions that clear
    // themselves, which get another tick up to a cap. Every retry is a Cloud Run
    // execution and a full init/destroy against live cloud APIs, so the exception
    // is a short list of strings with runs behind them, not a category.
    // `destroy-policy.ts` has the reasoning and the numbers.
    const message = err instanceof Error ? err.message : String(err);
    const decision = decideDestroyFailure("failed", message, claim.attempt);

    // Logged before the status change for the same reason `setDestroyed` demands
    // it: this is the line that explains why the run stopped — or why it has not
    // — and it has to be on the page next to the state it explains.
    if (decision.action === "retry") {
      await log(run.id, "stderr", decision.note);
      await setDestroyRetry(run.id, decision.note);
      console.error(
        `reaper: destroy of ${run.id} hit a self-clearing failure on attempt ` + `${claim.attempt}, retrying next tick:`,
        message,
      );
      return;
    }

    await log(run.id, "stderr", decision.reason);
    await setDestroyFailed(run.id, decision.reason);
    console.error(`reaper: failed to destroy ${run.id}:`, message);
  }
}

/**
 * Delete the workshop's Harness projects, then its organization. Projects go
 * first because Harness refuses to delete an organization that still has any.
 *
 * The projects are read from the org itself, not recomputed from the attendee
 * roster — a project created for an attendee whose DB row was later lost would
 * otherwise linger and block the org delete, the same orphan-wedge that stalled
 * OU deletion. If the org can't be listed, fall back to the ids a provision
 * would have made: one per attendee, deterministic in the address, plus one per
 * project-scoped template source (see `copyOrgContent`). Either of those left
 * behind wedges the org delete just as surely.
 */
async function destroyHarness(run: RunRow): Promise<void> {
  const orgId = orgIdentifier(run.name, run.id);

  await log(run.id, "system", `Deleting Harness organization ${orgId}`);

  let projectIds: string[];
  try {
    projectIds = await listOrgProjects(orgId);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await log(run.id, "stdout", `could not list org projects (${message}); falling back to the roster`);
    projectIds = [
      ...(await accountsFor(run.id)).map((a) => projectIdentifier(a.email)),
      ...(await loadTemplateSources(run)).map((s) => s.projectIdentifier).filter((id): id is string => id !== null),
    ];
  }
  for (const projectId of projectIds) {
    await deleteProject(orgId, projectId);
    await log(run.id, "stdout", `deleted project ${projectId}`);
  }

  // Everything the component catalog put in the org, dependents first.
  //
  // The credentials themselves die with the identities the cloud teardown has
  // already removed, so this is about not leaving the org's contents behind it
  // — and Harness refuses to delete a secret a connector still references, so
  // the order is not merely tidy. `teardownOrder` is the apply order reversed,
  // derived from the same dependency graph, which is what keeps this correct as
  // the catalog grows: it used to be a hand-written list of three cloud
  // triples, and a contributed template above a contributed connector would
  // have been left standing by it.
  //
  // Best-effort, and attempted for every component whatever this run applied: a
  // delete of something absent answers 404, which the client already treats as
  // done.
  let catalog: Component[] = [];
  try {
    catalog = await teardownOrder(run.component_set_id ?? undefined);
  } catch (err) {
    // A catalog that will not resolve must not strand the org. Nothing below
    // runs, the org delete still does, and Harness removes the contents with it.
    const message = err instanceof Error ? err.message : String(err);
    await log(run.id, "stdout", `component teardown skipped: ${message}`);
  }
  for (const component of catalog) {
    // Templates are left to the org delete below rather than removed one at a
    // time. A template is identified by version as well as identifier, so
    // deleting one properly means enumerating its versions and removing each —
    // several requests per template to tidy an organization that is about to
    // stop existing. Ordering still matters and still holds: templates come
    // first in the reversed order, so a connector is never deleted while a
    // template above it is still being considered.
    if (component.kind === "template") continue;

    const remove =
      component.kind === "connector" ? () => deleteConnector(orgId, component.identifier) : () => deleteSecret(orgId, component.identifier);
    try {
      await remove();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await log(run.id, "stdout", `${component.kind} ${component.identifier} delete skipped: ${message}`);
    }
  }

  // Revoke the org's delegate token before deleting the org — a live token
  // can keep the org from being removed. Best-effort: nothing was necessarily
  // created (delegates are opt-in and best-effort), so a failure here must not
  // block teardown.
  try {
    await revokeOrgDelegateToken(orgId);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await log(run.id, "stdout", `delegate token revoke skipped: ${message}`);
  }

  await deleteOrg(orgId);
}

/**
 * Remove the run's attendees from the Harness account, so a torn-down workshop
 * leaves nobody behind in the account's user list.
 *
 * Driven by the run's roster rather than by who Harness reports in the org. An
 * org's user list also shows whoever holds an inherited account-level binding —
 * the instructor among them — and these addresses are the accounts this run
 * created, which makes them the only ones it has any business deleting. A
 * sandbox run has no roster at all: its projects belong to the contributor's own
 * address, and that is a real person's Harness login, not a workshop account.
 *
 * Best-effort per attendee. `rawRequest` already retries Harness's own 5xx and
 * rate limiting, so what reaches here is a refusal a retry would repeat — and a
 * run must not sit in `destroying` forever, with its clouds already gone, over
 * one user Harness will not remove.
 */
async function removeHarnessUsers(run: RunRow, emails: string[]): Promise<void> {
  if (emails.length === 0) return;

  await log(run.id, "system", `Removing ${emails.length} attendee(s) from the Harness account`);
  for (const email of emails) {
    try {
      const removed = await deleteAccountUser(email);
      await log(run.id, "stdout", removed ? `removed Harness user ${email}` : `no Harness user for ${email} — nothing to remove`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await log(run.id, "stdout", `Harness user ${email} removal skipped: ${message}`);
    }
  }
}

/**
 * Tear down a workshop's GCP project by deleting it, then its GCP state.
 *
 * Deleting the project removes everything built inside it (the cluster, its
 * network, the Harness service account and its key), so there is nothing for
 * `tofu destroy` to take down first. See `gcp-projects.ts`.
 */
async function destroyGcp(run: RunRow): Promise<void> {
  const known = run.gcp_project_id ?? makeProjectId(run.slug, run.id);
  await deleteRunProjects(run, [known]);
}

/**
 * Revoke a no-cloud run's attendee grants on the shared long-lived project.
 * `terraform destroy` here removes only the `google_project_iam_member`
 * bindings this run added — the project is not managed by this config, so it
 * (and every other run's grants) is left running. Nothing here can delete it.
 */
async function destroySandbox(run: RunRow): Promise<void> {
  const cfg = gcpCfg();
  if (!cfg.sandboxProjectId) {
    // Never configured, so nothing was granted — nothing to revoke.
    return;
  }
  const workDir = path.join(TF_ROOT, GCP_SANDBOX_TF_SOURCE);

  // Accounts are still on record here — this runs before they are deleted — so
  // the roster matches the grants Terraform is revoking.
  const attendees = (await accountsFor(run.id)).map((a) => a.email);

  await log(
    run.id,
    "system",
    `Revoking ${attendees.length} attendee grant(s) and destroying the GKE cluster on the shared testing project ${cfg.sandboxProjectId} (the project itself stays running)`,
  );
  writeTfvars(workDir, cfg.sandboxProjectId, run.id, attendees, {
    clusterName: makeClusterName(run.slug, run.id),
    region: regionFromLocation(run.outputs?.gke_cluster_location),
    // The shared project outlives the run, so this is the one teardown that
    // has to name the account explicitly for it to be removed with everything
    // else — and deleting it is what revokes the key Harness was given.
    serviceAccountId: makeHarnessIdentity(run.slug, run.id),
  });
  await tfInit(workDir, cfg.stateBucket, run.state_prefix, (l) => log(run.id, l.stream, l.text));
  await tfDestroy(workDir, (l) => log(run.id, l.stream, l.text));
}

/**
 * Tear down a challenge's per-competitor projects by deleting them, then the
 * run's GCP state.
 *
 * Each competitor's project holds everything the challenge built for them,
 * including any cluster and scenario layers, so deleting the project takes
 * those too. They used to be destroyed one layer at a time first, and one
 * layer that would not destroy stopped the project delete from ever running.
 */
async function destroyGcpPerUser(run: RunRow): Promise<void> {
  // Accounts are still on record here — this runs before they are deleted.
  const known = Object.values(
    challengeProjectMap(
      run.slug,
      run.id,
      (await accountsFor(run.id)).map((a) => a.email),
    ),
  );
  await deleteRunProjects(run, known);
}

/**
 * Delete each of the run's own GCP projects, then the run's GCP state.
 *
 * `known` holds the ids the run computes. A label search of the workshops
 * folder adds any the run built that are no longer on its roster. Every project
 * is checked by `projectDeleteRefusal` before it is deleted. A refusal fails
 * the teardown before anything is deleted, so the run waits for a person.
 *
 * Safe to repeat: a project already pending deletion, or already purged, counts
 * as deleted.
 */
async function deleteRunProjects(run: RunRow, known: string[]): Promise<void> {
  const cfg = gcpCfg();
  const ids = new Set(known);
  try {
    for (const id of await searchRunProjects(run.id, cfg.folderId)) ids.add(id);
  } catch (err) {
    await log(
      run.id,
      "stdout",
      `could not search the workshops folder for this run's projects (${summarize(err)}); deleting the ${known.length} it records`,
    );
  }

  const guard = {
    runId: run.id,
    folderId: cfg.folderId,
    adminProjectId: cfg.adminProjectId,
    sandboxProjectId: cfg.sandboxProjectId,
  };

  // Every project is looked up and checked before any is deleted, so one that
  // fails the check leaves the rest standing for the person who reads why.
  const standing: string[] = [];
  for (const id of ids) {
    const project = await getProject(id);
    if (!project) {
      await log(run.id, "stdout", `GCP project ${id} does not exist — nothing to delete`);
      continue;
    }
    const refusal = projectDeleteRefusal(project, guard);
    if (refusal) {
      throw new Error(`Refusing to delete GCP project ${id}: ${refusal}`);
    }
    if (project.state === "DELETE_REQUESTED") {
      await log(run.id, "stdout", `GCP project ${id} is already pending deletion`);
      continue;
    }
    standing.push(id);
  }

  if (standing.length > 0) {
    await log(
      run.id,
      "system",
      standing.length === 1 ? `Deleting GCP project ${standing[0]}` : `Deleting ${standing.length} GCP project(s)`,
    );
  }
  for (const id of standing) {
    await deleteGcpProject(id);
    await log(run.id, "stdout", `deleted GCP project ${id} (pending deletion for 30 days)`);
  }

  await deleteGcpState(run);
}

/**
 * Remove the run's GCP Terraform state, now that what it describes is gone.
 *
 * Best-effort: the projects are already deleted, and a state file left behind
 * costs nothing and builds nothing, so it is logged rather than holding the
 * Harness org and the Workspace accounts back. The bucket is versioned, so a
 * deleted state file can still be recovered.
 */
async function deleteGcpState(run: RunRow): Promise<void> {
  const bucket = stateBucket();
  try {
    const names = gcpStateObjects(run.state_prefix, await listStateObjects(bucket, `${run.state_prefix}/`));
    for (const name of names) await deleteStateObject(bucket, name);
    await log(run.id, "stdout", `deleted ${names.length} GCP state file(s)`);
  } catch (err) {
    await log(
      run.id,
      "stderr",
      `Could not delete this run's GCP state under gs://${bucket}/${run.state_prefix}/ (${summarize(err)}). The projects are deleted, so it describes nothing.`,
    );
  }
}

/**
 * Tear down a workshop's Azure environment by deleting its resource group, the
 * Azure counterpart of deleting a GCP project. The group holds the AKS cluster
 * and every role assignment, so they go with it; the attendees' Entra users and
 * the Harness app registration live outside it and are deleted directly. See
 * `azure-groups.ts`.
 */
async function destroyAzure(run: RunRow): Promise<void> {
  await deleteRunAzure(run, {
    mode: "workshop",
    groups: [makeResourceGroupName(run.slug, run.id)],
    // Accounts are still on record here — this runs before they are deleted.
    emails: (await accountsFor(run.id)).map((a) => a.email),
    // Deterministic in (slug, runId), so this names the app registration
    // provisioning created. Deleting it is what revokes the client secret
    // Harness was given.
    harnessApp: makeHarnessIdentity(run.slug, run.id),
  });
}

/**
 * A challenge's per-competitor resource groups, deleted the same way as a
 * workshop's. Each holds the competitor's cluster and any scenario layer on it,
 * so those go with the group, and nothing has to be destroyed layer by layer
 * first. A challenge registers no Harness app.
 */
async function destroyAzurePerUser(run: RunRow): Promise<void> {
  const emails = (await accountsFor(run.id)).map((a) => a.email);
  await deleteRunAzure(run, {
    mode: "challenge",
    groups: Object.values(challengeResourceGroupMap(run.slug, run.id, emails)),
    emails,
    harnessApp: null,
  });
}

/**
 * Delete a run's Azure resource groups and the Entra identities outside them,
 * then the run's Azure state.
 *
 * `groups` holds the names the run computes. A tag search of the subscription
 * adds any the run built that are no longer on its roster. Every group, and the
 * Harness app registration, is checked before anything is deleted, so one that
 * fails `groupDeleteRefusal` leaves everything standing for the person who
 * reads why. The identities go before the groups so access stops at once;
 * Azure then deletes the groups in the background, which is not waited on.
 *
 * Safe to repeat: a group already deleting or gone, and a user or app already
 * gone, count as deleted.
 */
async function deleteRunAzure(
  run: RunRow,
  plan: { mode: "workshop" | "challenge"; groups: string[]; emails: string[]; harnessApp: string | null },
): Promise<void> {
  const cfg = azureCfg();
  const sub = cfg.subscriptionId;

  const found = new Map<string, AzureGroup | null>();
  for (const name of plan.groups) found.set(name, await getResourceGroup(sub, name));
  try {
    for (const group of await searchRunResourceGroups(sub, run.id)) {
      // AKS's node resource group can carry its cluster's tags. Azure owns it
      // and removes it with the cluster, so it is not this run's to delete.
      if (group.managedBy) continue;
      found.set(group.name, group);
    }
  } catch (err) {
    await log(
      run.id,
      "stdout",
      `could not search the Azure subscription for this run's resource groups (${summarize(err)}); deleting the ${plan.groups.length} it records`,
    );
  }

  const guard = { runId: run.id, mode: plan.mode, known: plan.groups };
  const standing: string[] = [];
  for (const [name, group] of found) {
    if (!group) {
      await log(run.id, "stdout", `Azure resource group ${name} does not exist — nothing to delete`);
      continue;
    }
    const refusal = groupDeleteRefusal(group, guard);
    if (refusal) throw new Error(`Refusing to delete Azure resource group ${name}: ${refusal}`);
    if (isDeleting(group)) {
      await log(run.id, "stdout", `Azure resource group ${name} is already being deleted`);
      continue;
    }
    standing.push(name);
  }

  // Looked up when the run recorded one, or could have made one. A tenant that
  // switched the connector off may not let the orchestrator read app
  // registrations at all, and a run built there has none to delete.
  let apps: EntraApplication[] = [];
  if (plan.harnessApp && (run.outputs?.harness_azure_client_id || cfg.harnessConnectorEnabled)) {
    apps = await findApplications(plan.harnessApp);
    for (const app of apps) {
      const refusal = applicationDeleteRefusal(app, plan.harnessApp);
      if (refusal) throw new Error(`Refusing to delete Entra app registration ${app.appId}: ${refusal}`);
    }
  }

  if (plan.emails.length > 0) {
    await log(run.id, "system", `Deleting ${plan.emails.length} attendee Entra user(s)`);
    for (const email of plan.emails) {
      const deleted = await deleteEntraUser(email);
      await log(run.id, "stdout", deleted ? `deleted Entra user ${email}` : `no Entra user for ${email} — nothing to delete`);
    }
  }

  for (const app of apps) {
    await log(run.id, "system", `Deleting Entra app registration ${app.displayName} (${app.appId}), which revokes Harness's client secret`);
    await deleteApplication(app);
  }

  for (const name of standing) {
    await log(run.id, "system", `Deleting Azure resource group ${name}, which removes everything in it`);
    const outcome = await deleteResourceGroup(sub, name);
    await log(
      run.id,
      "stdout",
      outcome === "gone" ? `Azure resource group ${name} was already gone` : `Azure is deleting resource group ${name} in the background`,
    );
  }

  await deleteAzureState(run);
}

/** Remove the run's Azure state, best-effort, as `deleteGcpState` does for GCP. */
async function deleteAzureState(run: RunRow): Promise<void> {
  const bucket = stateBucket();
  try {
    const names = azureStateObjects(run.state_prefix, await listStateObjects(bucket, `${run.state_prefix}/`));
    for (const name of names) await deleteStateObject(bucket, name);
    await log(run.id, "stdout", `deleted ${names.length} Azure state file(s)`);
  } catch (err) {
    await log(
      run.id,
      "stderr",
      `Could not delete this run's Azure state under gs://${bucket}/${run.state_prefix}/ (${summarize(err)}). The resource groups are being deleted, so it describes nothing.`,
    );
  }
}

/**
 * Tear down a workshop's AWS environment by closing its member account, then
 * removing its AWS state — the AWS counterpart of deleting a GCP project.
 *
 * Everything the workshop built is inside the member account (the EKS cluster,
 * its VPC, the attendees' and Harness's IAM users, the delegate, any scenario
 * layer), so closing the account stops all of it and its bill. It used to be
 * `tofu destroy` resource by resource and then a close, and that failed four
 * ways in production, none of which a close has: a load balancer Kubernetes
 * made for an attendee's service, which Terraform never knew about, blocked
 * the subnet; an account already suspended could not be assumed into, so the
 * provider fell back to the management account and was refused; the close
 * outran the provider's ten-minute wait; and the whole sequence outran the
 * reaper's job timeout. A close is one call and is not waited on.
 */
async function destroyAws(run: RunRow): Promise<void> {
  const id = typeof run.outputs?.aws_account_id === "string" ? run.outputs.aws_account_id : undefined;
  await closeRunAwsAccounts(run, [{ name: makeAwsAccountName(run.slug, run.id), id }]);
}

/** A challenge's per-competitor AWS accounts, closed the same way as a workshop's. */
async function destroyAwsPerUser(run: RunRow): Promise<void> {
  const emails = (await accountsFor(run.id)).map((a) => a.email);
  const accountIds = mapOutput(run.outputs?.aws_accounts);
  await closeRunAwsAccounts(
    run,
    emails.map((email) => ({ name: makeChallengeAwsAccountName(run.slug, run.id, email), id: accountIds[email] })),
  );
}

/**
 * Close each of a run's member accounts, then remove the run's AWS state.
 *
 * Each account is matched by name as well as by any recorded id, and the
 * orchestrator's own account is refused (see `planAccountClose`). A close AWS
 * refuses — the organization's closure quota is the one that matters — fails
 * the teardown with AWS's words, since nothing the runner can do lifts it.
 */
async function closeRunAwsAccounts(run: RunRow, wanted: { name: string; id?: string }[]): Promise<void> {
  const credentials = envCredentials();
  if (!credentials) throw new Error("AWS credentials are not configured, so this run's member account cannot be closed");

  const caller = await callerIdentity(credentials);
  if (!caller.ok) throw new Error(`AWS refused the orchestrator's credentials: ${awsErrorOf(caller.reply)}`);
  const callerAccountId = caller.arn.split(":")[4];

  const listed = await listOrganizationAccounts(credentials);
  if (!listed.ok) throw new Error(`could not list the AWS organization's accounts: ${awsErrorOf(listed.reply)}`);

  for (const want of wanted) {
    const plan = planAccountClose(listed.accounts, { ...want, callerAccountId });
    if (plan.action === "absent") {
      await log(run.id, "stdout", `AWS account ${want.name} does not exist — nothing to close`);
      continue;
    }
    if (plan.action === "closed") {
      await log(run.id, "stdout", `AWS account ${want.name} (${plan.id}) is already ${plan.status}`);
      continue;
    }
    await log(run.id, "system", `Closing AWS account ${want.name} (${plan.id}), which stops everything in it`);
    const closed = await closeAccount(credentials, plan.id);
    if (!closed.ok) throw new Error(`AWS would not close account ${want.name} (${plan.id}): ${awsErrorOf(closed.reply)}`);
    await log(run.id, "stdout", `closed AWS account ${want.name} (${plan.id}); AWS suspends it within minutes`);
  }

  await deleteAwsState(run);
}

/** Remove the run's AWS state, best-effort, as `deleteGcpState` does for GCP. */
async function deleteAwsState(run: RunRow): Promise<void> {
  const bucket = stateBucket();
  try {
    const names = awsStateObjects(run.state_prefix, await listStateObjects(bucket, `${run.state_prefix}/`));
    for (const name of names) await deleteStateObject(bucket, name);
    await log(run.id, "stdout", `deleted ${names.length} AWS state file(s)`);
  } catch (err) {
    await log(
      run.id,
      "stderr",
      `Could not delete this run's AWS state under gs://${bucket}/${run.state_prefix}/ (${summarize(err)}). The account is closed, so it describes nothing.`,
    );
  }
}

/** A run output that should be an address -> string map, or an empty one. */
function mapOutput(v: unknown): Record<string, string> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  return Object.fromEntries(
    Object.entries(v as Record<string, unknown>).flatMap(([k, val]) => (typeof val === "string" ? [[k, val] as const] : [])),
  );
}
