/**
 * Reading a provider's failure text and deciding what it means: wait and try
 * again, move to another zone, or stop and report.
 *
 * These predicates are the runner's most consequential logic and the least
 * visible. A missing substring here does not misbehave subtly — it fails a whole
 * workshop, in front of a room, on a condition that would have cleared itself in
 * ninety seconds. Nearly every provisioning failure this project has had traces
 * to one of these lists not containing a string some cloud decided to use.
 *
 * They live apart from `run.ts` for one reason: `run.ts` reaches the database and
 * the cloud SDKs at import time, so nothing in it can be exercised without a
 * live environment. Pure functions in a pure module can be, and
 * `classify.test.ts` runs every string a real run has ever failed on through
 * them. That corpus is the point — each entry below is a scar, and the test is
 * what stops it reopening.
 *
 * Matching is substring-on-lowercase throughout: provider messages carry
 * request ids, ARNs and resource names, so an exact match would never hit.
 */

/** Lowercased haystack, so callers do not each have to remember to fold case. */
const has = (text: string, signatures: readonly string[]): boolean => {
  const t = text.toLowerCase();
  return signatures.some((s) => t.includes(s));
};

/**
 * Substrings that mark a GKE apply failure as "this zone can't give us the
 * cluster right now" rather than a real config error, so the runner should try
 * another zone rather than give up. Two shapes:
 *   - an explicit GCE stockout (the zone immediately reports no room), and
 *   - a create that ran past `create_timeout` (a capacity-starved zone where
 *     GKE keeps retrying the initial node internally instead of erroring —
 *     Terraform surfaces this as a "timeout while waiting for state" / context
 *     deadline). Bounding the timeout in the module is what turns that silent
 *     hang into a prompt, catchable failure.
 */
export const GKE_CAPACITY_SIGNATURES = [
  "does not have enough resources available",
  "zone_resource_pool_exhausted",
  "resource pool exhausted",
  "try a different location",
  "timeout while waiting for state to become",
  "context deadline exceeded",
] as const;

/**
 * Azure apply failures that mean "this region can't give us the AKS cluster
 * right now", so the runner should try the next region in `AZURE_LOCATIONS`.
 * Narrower than `CAPACITY_SIGNATURES` on purpose: a region-specific quota
 * refusal is included because another region has its own quota, but nothing
 * that would fail identically anywhere.
 */
export const AZURE_REGION_CAPACITY_SIGNATURES = [
  "allocationfailed",
  "zonalallocationfailed",
  "overconstrainedallocationrequest",
  "skunotavailable",
  "insufficient capacity",
  "insufficientvcpuquota",
  "context deadline exceeded",
] as const;

export function isAzureCapacityError(text: string): boolean {
  return has(text, AZURE_REGION_CAPACITY_SIGNATURES);
}

export function isGkeCapacityError(text: string): boolean {
  return has(text, GKE_CAPACITY_SIGNATURES);
}

/**
 * Signatures AWS Organizations returns when the organization is already busy
 * with another account operation.
 *
 * The management account is shared by every AWS run, and Organizations
 * processes account creation one at a time across the whole org — so two
 * workshops starting together contend on it even though their state, their
 * accounts, and everything else about them are separate. The AWS provider
 * retries only `FinalizingOrganizationException` itself; a
 * `ConcurrentModificationException` is modelled as a client fault and is not
 * retried by the SDK either, so without this the second workshop of a pair
 * just fails.
 */
export const AWS_ORG_CONTENTION_SIGNATURES = [
  "concurrentmodificationexception",
  "finalizingorganizationexception",
  "toomanyrequestsexception",
  "throttlingexception",
] as const;

/**
 * Signatures a member account returns while it is still being switched on.
 *
 * Organizations reports an account ACTIVE the moment CreateAccount finishes,
 * but only IAM is usable that early: for the first few minutes every EC2 call
 * comes back `OptInRequired` ("You are not subscribed to this service"). The
 * apply that creates the account goes straight on to build the cluster inside
 * it, so it walks into exactly that window — the attendee users and the
 * cluster's IAM roles land, and everything touching EC2 fails. Waiting and
 * re-applying resumes there.
 *
 * `InvalidClientTokenId` is the same window seen from IAM rather than EC2. The
 * member account's access key exists the moment Terraform creates it, but STS
 * does not recognise it globally for another minute or two, so the next call is
 * refused as "The security token included in the request is invalid". That reads
 * like a bad credential and is not one — it is the credential we just made, not
 * yet propagated. Two runs died on it while an `OptInRequired` beside it was
 * being patiently retried (2026-08-23 `aws`, 2026-08-25 `nationwide-insurnace`):
 * whichever resource Terraform reached first decided whether the run waited or
 * gave up.
 *
 * The one AccessDenied that *is* this window is assuming the access role into
 * the account Organizations just created. The provider assumes it the moment
 * the account resource returns, and IAM has not finished making the role
 * assumable: run `vaevent` (2026-11-24) was refused one second after account
 * 045634045037 was created, and the same run built cleanly when retried
 * minutes later. It is matched by the provider's own wording for a refused
 * provider-level assume ("Cannot assume IAM Role"), which only a member
 * account's access role produces here.
 *
 * Deliberately *without* a bare "accessdenied". A genuine policy mistake says
 * that too, and a closing account says it for ten minutes straight — spending
 * the whole warm-up budget before failing would bury the real cause instead of
 * fixing it. See `classify.test.ts`, which pins that exclusion. A permanently
 * broken assume path is caught by the routine checks (`checks.ts`), which assume
 * into a live member account every hour, rather than by this budget running out.
 */
export const AWS_ACCOUNT_WARMUP_SIGNATURES = [
  "optinrequired",
  "not subscribed to this service",
  "invalidclienttokenid",
  "cannot assume iam role",
  "subscriptionrequiredexception",
  "notsignedup",
] as const;

/**
 * Something a create just made is not visible yet to the service that has to
 * use it. Every cloud is eventually consistent about identities: an IAM role
 * EKS is handed seconds after it exists, an Entra service principal a role
 * assignment names before it has replicated, an API a fresh GCP project
 * switched on a moment ago. Each clears in a minute or two, and re-applying
 * resumes at the resource that was refused.
 *
 * `gcp-service-disabled` (2026-07-27) was once kept out of this list on the
 * grounds that a blind retry "sometimes papers over" an API the root forgot to
 * enable. The budget below answers that: a root that really does not enable the
 * API fails after four attempts with the same message naming it, and one whose
 * enable simply had not propagated builds instead of failing.
 */
export const PROPAGATION_SIGNATURES = [
  // AWS IAM, seen from EKS and EC2.
  "could not be assumed because it does not exist or the trusted entity is not correct",
  "invalid principal in policy",
  "invalid iam instance profile",
  // Azure: an Entra object a role assignment or AKS names before it replicated.
  "principalnotfound",
  "does not exist in the directory",
  "request_resourcenotfound",
  "serviceprincipalnotfound",
  // GCP: an API just enabled, a service account just created.
  "service_disabled",
  "has not been used in project",
  ".iam.gserviceaccount.com does not exist",
] as const;

/**
 * The provider, the network or the cloud's own control plane having a bad
 * minute: 5xx answers, throttling, dropped connections, a provider plugin that
 * crashed, a registry that did not answer. Nothing about the workshop is wrong,
 * and the next attempt resumes from state.
 */
export const TRANSIENT_SIGNATURES = [
  // The network between the runner and anything.
  "connection reset by peer",
  "connection refused",
  "i/o timeout",
  "tls handshake timeout",
  "unexpected eof",
  "no such host",
  "temporary failure in name resolution",
  "net/http: request canceled",
  "client.timeout exceeded",
  "requesterror: send request failed",
  "context deadline exceeded",
  // Server-side failures, in each cloud's spelling.
  "statuscode: 500",
  "statuscode: 502",
  "statuscode: 503",
  "statuscode: 504",
  "error 500",
  "error 502",
  "error 503",
  "error 504",
  "internal server error",
  "internalerror",
  "internalfailure",
  "serviceunavailable",
  "service unavailable",
  "bad gateway",
  "gateway timeout",
  "backenderror",
  // Throttling.
  "requestlimitexceeded",
  "rate exceeded",
  "ratelimitexceeded",
  "too many requests",
  "toomanyrequests",
  "error 429",
  "statuscode: 429",
  // Something else holding the resource for a moment.
  "anotheroperationinprogress",
  "another operation is in progress",
  "operationpreempted",
  "retryableerror",
  "resourceinuseexception",
  // An EKS node group that did not come up is tainted, so the next apply
  // replaces it rather than tripping over it.
  "nodecreationfailure",
  "asginstancelaunchfailures",
  // OpenTofu itself, and the registry it installs providers from.
  "plugin did not respond",
  "the plugin encountered an error",
  "rpc error: code = unavailable",
  "failed to query available provider packages",
  "could not connect to registry",
] as const;

/**
 * No room for what was asked in this place right now. GKE's stockout and
 * create-timeout signatures (above) come first: on a zonal cluster the
 * runner moves to another zone. The rest — and GKE's, once every zone has been
 * tried — wait and try again, because a stockout is usually minutes long.
 */
export const CAPACITY_SIGNATURES = [
  ...GKE_CAPACITY_SIGNATURES,
  "insufficientinstancecapacity",
  "insufficient capacity",
  "allocationfailed",
  "zonalallocationfailed",
  "skunotavailable",
  "overconstrainedallocationrequest",
] as const;

/**
 * Failures no amount of waiting fixes: the configuration is wrong, a quota is
 * spent, or a credential is refused for an action it may never take. These stop
 * the apply on the spot, with the provider's message, rather than spending
 * minutes of a room's time on a retry budget that is certain to run out.
 *
 * They are checked *after* the retryable lists, so the narrow retryable cases
 * inside a broad word — an AssumeRole refusal on a new account is also an
 * "is not authorized to perform" — still wait.
 */
export const PERMANENT_SIGNATURES = [
  // OpenTofu: the configuration itself.
  "invalid for_each argument",
  "invalid count argument",
  "unsupported argument",
  "unsupported attribute",
  "reference to undeclared",
  "invalid reference",
  "invalid value for variable",
  "inconsistent dependency lock file",
  // Quotas and limits that only a person can raise.
  "quotaexceeded",
  "quota_exceeded",
  "quota exceeded",
  "exceeded quota",
  // GCP Compute names the quota between the words: "Quota 'CPUS' exceeded. Limit: 24.0".
  "' exceeded. limit:",
  "limitexceeded",
  "vcpulimitexceeded",
  "constraintviolationexception",
  "domain user limit",
  "operationnotallowed",
  // Credentials refused for good.
  "accessdenied",
  "is not authorized to perform",
  "authorization_requestdenied",
  "insufficient privileges",
  "authorizationfailed",
  "invalid_client",
  "subscriptionnotfound",
  // Harness refusing a request it understood.
  "invalid_request",
] as const;

/** Why an apply is worth another attempt rather than being a real failure. */
export type ApplyRetryKind = "contention" | "warmup" | "propagation" | "transient" | "capacity" | "stale-lock" | "unrecognised";

/** How an apply failure reads: one of the retry kinds, or a failure that is final. */
export type ApplyFailureKind = ApplyRetryKind | "permanent";

/** The state lock OpenTofu could not take, with its id when the message names one. */
const STATE_LOCK_SIGNATURE = "error acquiring the state lock";

/**
 * What an apply's stderr says about whether to try again.
 *
 * Order matters and is the point of the function. The retryable lists are
 * narrow phrases, the permanent list is broad words, and a message usually
 * carries both — "Cannot assume IAM Role … AccessDenied" is a warm-up and also
 * contains "accessdenied". Reading the narrow ones first is what lets each list
 * stay simple. A message matching nothing is `unrecognised`: given one attempt
 * more, because a provider wording this file has not met yet is far likelier to
 * be a blip than a misconfiguration, and the cost of being wrong is a minute.
 *
 * An empty capture is `permanent`: a crash that printed nothing gives no reason
 * to think a second attempt would go differently, and looping on an error
 * nobody can see is the worst outcome available.
 */
export function applyFailureKind(text: string): ApplyFailureKind {
  if (text.trim().length === 0) return "permanent";
  if (has(text, [STATE_LOCK_SIGNATURE])) return "stale-lock";
  if (has(text, AWS_ORG_CONTENTION_SIGNATURES)) return "contention";
  if (has(text, AWS_ACCOUNT_WARMUP_SIGNATURES)) return "warmup";
  if (has(text, PROPAGATION_SIGNATURES)) return "propagation";
  if (has(text, CAPACITY_SIGNATURES)) return "capacity";
  if (has(text, TRANSIENT_SIGNATURES)) return "transient";
  if (has(text, PERMANENT_SIGNATURES)) return "permanent";
  return "unrecognised";
}

/** Whether a failure message is one no retry can fix, by the same rules as an apply. */
export function isPermanentFailure(text: string): boolean {
  return applyFailureKind(text) === "permanent";
}

/**
 * The runner's own words for a build that cannot go any further without a
 * person: a cloud this deployment has no credentials for, a preflight check
 * that found a credential refused, a Workspace delegation that is not granted.
 */
export const PERMANENT_BUILD_SIGNATURES = [
  "has no credentials for the cloud",
  "is not configured",
  "preflight check failed",
  "workspace delegation to",
  "belongs to another deployment",
] as const;

/**
 * Whether a whole build that failed should be started again on its own.
 *
 * Everything that is not known to be final is worth one: a build resumes from
 * what it already made (accounts are adopted, Harness creates treat a duplicate
 * as success, Terraform re-plans from state), so a second pass costs minutes
 * and turns most of what is left — a provider having a bad half hour, a retry
 * budget that ran out a minute early — into a workshop that is ready anyway.
 */
export function isPermanentBuildFailure(text: string): boolean {
  return has(text, PERMANENT_BUILD_SIGNATURES) || (text.trim().length > 0 && isPermanentFailure(text));
}

/** How long a build that failed waits before it starts again on its own, by retry. */
export const AUTO_RETRY_DELAYS_MS: readonly number[] = [120_000, 300_000];

/**
 * Waits between attempts, counted per reason so a run that hits two of them
 * still gets a full budget for each.
 *
 * Contention is the longest: the management account creates one AWS account at
 * a time for the whole organization, so five workshops starting together queue
 * behind each other for that long. A stale lock is unlocked and retried at once.
 */
export const APPLY_RETRY_DELAYS_MS: Record<ApplyRetryKind, readonly number[]> = {
  contention: [60_000, 120_000, 180_000, 240_000, 300_000, 300_000],
  warmup: [60_000, 120_000, 180_000, 300_000],
  propagation: [30_000, 60_000, 120_000, 180_000],
  transient: [30_000, 60_000, 120_000, 240_000],
  capacity: [120_000, 300_000],
  "stale-lock": [0, 0],
  unrecognised: [60_000],
};

/** A fresh per-reason budget, for the start of an apply. */
export function freshRetryBudget(): Record<ApplyRetryKind, number> {
  return { contention: 0, warmup: 0, propagation: 0, transient: 0, capacity: 0, "stale-lock": 0, unrecognised: 0 };
}

/**
 * What to do with an apply that just exited non-zero, given how many attempts
 * each reason has already spent.
 *
 * Separate from the applying itself because the answer decides two things, not
 * one: whether to go round again, and whether the attempt's stderr was a
 * failure. A retried attempt's diagnostics describe a condition that cleared
 * itself, and logging those in red is what makes a healthy run look broken —
 * every AWS run trips the warm-up race once. `run.ts` writes them at the
 * severity this outcome implies.
 *
 * A stale lock comes back with the lock's id, which the caller force-unlocks
 * before retrying. That is only sound because a build holds its run's claim
 * (`claimBuild` in `db.ts`) for its whole life: a lock under the run's state
 * prefix that this execution did not take belongs to an execution that lost the
 * claim, which only a dead one does.
 */
export type ApplyAttemptOutcome =
  { action: "retry"; kind: ApplyRetryKind; delayMs: number; lockId?: string } | { action: "fail"; kind: ApplyFailureKind };

export function applyAttemptOutcome(stderr: string, spent: Readonly<Record<ApplyRetryKind, number>>): ApplyAttemptOutcome {
  const kind = applyFailureKind(stderr);
  if (kind === "permanent") return { action: "fail", kind };

  const delayMs = APPLY_RETRY_DELAYS_MS[kind][spent[kind]];
  if (delayMs === undefined) return { action: "fail", kind };

  if (kind === "stale-lock") {
    const lockId = staleLockId(stderr);
    // No id, nothing to unlock: waiting on a lock that nobody will release is
    // the loop this refuses to enter.
    if (!lockId) return { action: "fail", kind };
    return { action: "retry", kind, delayMs, lockId };
  }

  return { action: "retry", kind, delayMs };
}

/** A resource the cloud already has that a failed apply's state never recorded. */
export type ExistingResource = { address: string; id: string };

/**
 * The resources an apply failed to create because they already exist.
 *
 * An apply killed or timed out while a resource is still being created leaves
 * it in the cloud with nothing in state, and every retry then plans to create
 * it again and is refused: the azurerm provider says "a resource with the ID
 * "…" already exists - to be managed via Terraform this resource needs to be
 * imported into the State", and the failure never clears by waiting. Importing
 * what the message names brings state level with the cloud, and the next apply
 * carries on from there. Run 9b0021b2 (Azure addons, 2026-12-16) lost an AKS
 * cluster this way.
 *
 * Each error block names the id in its first line and the resource address on
 * its `with <address>,` line; a block with no address is skipped.
 */
export function existingResourcesToImport(stderr: string): ExistingResource[] {
  const found: ExistingResource[] = [];
  const seen = new Set<string>();
  for (const m of stderr.matchAll(/a resource with the ID "([^"]+)" already exists[^\n]*\n(?:[^\n]*\n)*?\s*with (\S.*?),\s*(?:\n|$)/g)) {
    const key = `${m[2]}\u0000${m[1]}`;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push({ address: m[2], id: m[1] });
  }
  return found;
}

/** The lock id out of OpenTofu's "Lock Info" block, if it printed one. */
export function staleLockId(text: string): string | undefined {
  const info = text.split(/lock info:/i)[1];
  return info ? /\bID:\s*([A-Za-z0-9-]+)/.exec(info)?.[1] : undefined;
}

/**
 * Destroy failures that describe a condition the cloud clears by itself, so the
 * reaper should take one more attempt instead of stopping for a person.
 *
 * `destroy-policy.ts` is deliberately a one-attempt policy, and this list is the
 * only exception to it. The bar is therefore not "might work next time" — it is
 * a message whose mechanism is *understood*, with runs on the record showing the
 * next attempt succeeding.
 *
 * One entry, and it has both. `aws_organizations_account` with
 * `close_on_deletion = true` calls CloseAccount and then waits ten minutes for
 * the account to stop reading as live. What it waits for is not the account
 * leaving the organization — a closed account stays in the org, SUSPENDED, for
 * about ninety days, and if that were the condition this really would be
 * hopeless. It is not: provider 5.100.0's `findAccountByID` maps SUSPENDED to
 * NotFound, so the wait is satisfied the moment the close lands, and a later
 * refresh drops the resource from state and makes the destroy a no-op. AWS takes
 * a bit over ten minutes to get there. The reaper ticks every five.
 *
 * Production agrees, five times out of five: `jdb-test-workshop` (2026-08-27)
 * hit this at 19:12:46 and was `destroyed` at 19:13:53, and `aws`,
 * `nationwide-insurnace` and `aws-platform-team` (twice) all recovered on the
 * attempt straight after. The reading this replaces — that the message was
 * permanent — cost three runs their automatic teardown before it was caught, and
 * attributed to this string a 572-attempt loop that belonged to a different
 * failure on `aws-platform` entirely.
 *
 * Note how narrowly it is still written. `GKE_CAPACITY_SIGNATURES` above
 * contains "timeout while waiting for state to become", which means move to
 * another zone at apply time; this is "timeout while waiting for resource to be
 * gone", which means tick the teardown again. Six words apart, different
 * machinery. Both fixtures assert against the other's classifier for exactly
 * that reason — collapsing either into the common prefix would compile, read
 * fine, and quietly swap them.
 */
export const SELF_CLEARING_DESTROY_SIGNATURES = [
  "timeout while waiting for resource to be gone",
  // Google Workspace refusing to delete an org unit whose users it has just
  // deleted. Read at first as Directory's lag; the real cause (2026-11-29) is
  // that a deleted user stays a member of its OU for 20 days. `retireUser` now
  // moves attendees out first and `deleteOrgUnit` treats an OU held only by
  // users deleted earlier as finished, so this should no longer reach here; it
  // stays for a move that has not become visible yet. `MAX_DESTROY_ATTEMPTS`
  // still bounds it.
  // Each attendee left behind holds a Workspace seat, which is how the domain
  // reaches its user limit and a later *build* fails ("Domain user limit
  // reached", 2026-09-22 and 2026-09-23).
  "cannot delete orgunit with following members",
] as const;

export function isSelfClearingDestroyFailure(text: string): boolean {
  return has(text, SELF_CLEARING_DESTROY_SIGNATURES);
}
