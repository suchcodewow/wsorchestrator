/**
 * Every provider message a workshop has died on, run back through the
 * classifiers that should have handled it.
 *
 * The corpus in `fixtures/production-failures.ts` carries the expected verdict
 * with each string, so this file is mostly a loop. The value is not in the
 * assertions being clever — it is that a real failure from August cannot recur
 * in October without turning this suite red first.
 */

import { test, describe } from "node:test";
import assert from "node:assert/strict";

import {
  AWS_ACCOUNT_WARMUP_SIGNATURES,
  applyFailureKind,
  existingResourcesToImport,
  isAzureCapacityError,
  isGkeCapacityError,
  isPermanentBuildFailure,
  isSelfClearingDestroyFailure,
  staleLockId,
} from "../src/classify.js";
import { azureLocations } from "../src/config.js";
import { PRODUCTION_FAILURES, expecting, failure } from "./fixtures/production-failures.js";

/** What each expectation in the corpus means for an apply. */
const APPLY_KIND = {
  "retry-warmup": "warmup",
  "retry-contention": "contention",
  "retry-other-zone": "capacity",
  "retry-propagation": "propagation",
  "unlock-stale": "stale-lock",
  fail: "permanent",
} as const;

describe("applyFailureKind", () => {
  for (const [expect, kind] of Object.entries(APPLY_KIND)) {
    // A destroy-time message never reaches the apply classifier; what it
    // means for a teardown is `isSelfClearingDestroyFailure`'s business below.
    for (const f of expecting(expect as keyof typeof APPLY_KIND).filter((f) => !f.selfClearingDestroy)) {
      test(`reads ${f.id} (${f.run}, ${f.date}) as ${kind}`, () => {
        assert.equal(applyFailureKind(f.message), kind, f.because);
      });
    }
  }

  test("classifies whatever case the provider happens to use", () => {
    // Providers are not consistent about casing between services, and every
    // signature is stored lowercase, so the folding is load-bearing rather than
    // cosmetic.
    const { message } = failure("aws-iam-invalid-token-getuser");
    assert.equal(applyFailureKind(message.toUpperCase()), "warmup");
    assert.equal(applyFailureKind(message.toLowerCase()), "warmup");
  });

  test("an empty capture is not a reason to retry", () => {
    // A crash that printed nothing must not read as a retryable condition, or
    // the apply loops on an error nobody can see.
    assert.equal(applyFailureKind(""), "permanent");
    assert.equal(applyFailureKind("  \n "), "permanent");
  });

  test("a bare AccessDenied is not warm-up", () => {
    // Pinned as its own case because it is the tempting wrong fix: it looks
    // exactly like the InvalidClientTokenId failures beside it in the corpus,
    // and adding it would turn a missing IAM policy into an eleven-minute wait
    // followed by a timeout that names the wrong cause.
    assert.ok(!AWS_ACCOUNT_WARMUP_SIGNATURES.some((s) => s.includes("accessdenied")), "see fixture aws-iam-access-denied-orchestrator");
    assert.equal(applyFailureKind(failure("aws-iam-access-denied-orchestrator").message), "permanent");
  });

  test("the AssumeRole race is warm-up although it says AccessDenied", () => {
    // The two fixtures differ only in what was refused. Reading the narrow
    // retryable phrase before the broad permanent word is what separates them.
    const race = failure("aws-assume-role-into-new-account").message;
    assert.match(race.toLowerCase(), /accessdenied/);
    assert.equal(applyFailureKind(race), "warmup");
  });

  test("a message nobody has seen before gets one more attempt, not a verdict", () => {
    assert.equal(applyFailureKind("Error: something no provider has said before"), "unrecognised");
  });

  test("reads documented transient shapes from every cloud as transient", () => {
    for (const message of [
      "Error: creating EKS Cluster: operation error EKS: CreateCluster, https response error StatusCode: 503, api error ServiceUnavailableException",
      'Error: Get "https://management.azure.com/subscriptions/x": dial tcp: lookup management.azure.com: no such host',
      "Error: googleapi: Error 503: The service is currently unavailable., backendError",
      "Error: Failed to query available provider packages: could not connect to registry.opentofu.org",
      "Error: Plugin did not respond",
      "Error: creating AKS Managed Cluster: unexpected status 429 (429 Too Many Requests)",
    ]) {
      assert.equal(applyFailureKind(message), "transient", message);
    }
  });

  test("reads documented propagation shapes as propagation", () => {
    for (const message of [
      "InvalidParameterException: Role with arn: arn:aws:iam::1:role/x, could not be assumed because it does not exist or the trusted entity is not correct",
      "Error: creating Role Assignment: PrincipalNotFound: Principal 1234 does not exist in the directory 5678.",
      "Error 400: Service account ws-x@ws-x.iam.gserviceaccount.com does not exist.",
    ]) {
      assert.equal(applyFailureKind(message), "propagation", message);
    }
  });

  test("stops on documented quota and configuration shapes", () => {
    for (const message of [
      "Error: Quota 'CPUS' exceeded. Limit: 24.0 in region us-west1.",
      "OperationNotAllowed: Operation could not be completed as it results in exceeding approved standardDav6Family Cores quota.",
      'Error: Unsupported argument\n  on main.tf line 4: An argument named "foo" is not expected here.',
      "ConstraintViolationException: You have exceeded the allowed number of AWS accounts.",
    ]) {
      assert.equal(applyFailureKind(message), "permanent", message);
    }
  });
});

describe("staleLockId", () => {
  test("reads the id out of the lock info a killed run left", () => {
    assert.equal(staleLockId(failure("tofu-state-lock-held").message), "1786234898762790");
  });

  test("finds nothing when tofu printed no lock info", () => {
    assert.equal(staleLockId("Error: Error acquiring the state lock"), undefined);
  });
});

describe("isPermanentBuildFailure", () => {
  test("gives a build that ran out of a retry budget another go", () => {
    // The whole-build retry exists for exactly this: a warm-up that outlasted
    // eleven minutes, a provider having a bad half hour.
    assert.equal(isPermanentBuildFailure(failure("aws-assume-role-into-new-account").message), false);
    assert.equal(isPermanentBuildFailure("Harness POST /ng/api/projects failed (503): unavailable (after up to 6 attempts)"), false);
  });

  test("does not restart a build only a person can unblock", () => {
    for (const message of [
      failure("workspace-domain-user-limit").message,
      failure("azure-app-registration-denied").message,
      "Preflight check failed, so nothing was built: Harness API key — refused",
      "this deployment has no credentials for the cloud(s) this workshop targets",
    ]) {
      assert.equal(isPermanentBuildFailure(message), true, message);
    }
  });
});

describe("isGkeCapacityError", () => {
  for (const f of expecting("retry-other-zone")) {
    test(`moves zone for ${f.id}`, () => {
      assert.equal(isGkeCapacityError(f.message), true, f.because);
    });
  }

  test("does not claim failures that belong to another cloud", () => {
    // The zone-hopping path re-applies somewhere else. Sending an AWS or
    // Harness failure down it would rebuild in a second zone and fail again
    // identically, doubling the wait before the run reports anything useful.
    for (const f of PRODUCTION_FAILURES) {
      if (f.expect === "retry-other-zone") continue;
      assert.equal(isGkeCapacityError(f.message), false, `${f.id} must not be read as a GKE stockout — ${f.because}`);
    }
  });

  test("an empty capture is not a stockout", () => {
    assert.equal(isGkeCapacityError(""), false);
  });
});

describe("isSelfClearingDestroyFailure", () => {
  for (const f of PRODUCTION_FAILURES.filter((f) => f.selfClearingDestroy)) {
    test(`gives the teardown another tick on ${f.id} (${f.run}, ${f.date})`, () => {
      assert.equal(isSelfClearingDestroyFailure(f.message), true, f.because);
    });
  }

  test("does not retry anything else in the corpus", () => {
    // The default is one attempt and then a person, so this list is an exception
    // to the policy and has to stay the size of its evidence. A false positive
    // does not loop forever — `MAX_DESTROY_ATTEMPTS` bounds it — but it does
    // spend Cloud Run executions re-deriving a known answer, which is the habit
    // this module has twice been rewritten to break. Every message not marked
    // self-clearing must read as final.
    for (const f of PRODUCTION_FAILURES) {
      if (f.selfClearingDestroy) continue;
      assert.equal(isSelfClearingDestroyFailure(f.message), false, `${f.id} must not earn a teardown retry — ${f.because}`);
    }
  });

  test("stays six words away from the GKE capacity signature", () => {
    // "timeout while waiting for resource to be gone" (tick the teardown again)
    // against "timeout while waiting for state to become 'DONE'" (a starved
    // zone: move, at apply time). Both prefixes are identical for five words,
    // and they drive different machinery. Pinned in both directions because a
    // future edit that shortens either signature to the common prefix would
    // compile, read fine, and silently swap the two.
    const close = failure("aws-org-account-delete-timeout").message;
    const capacity = failure("gke-create-timeout").message;

    assert.ok(isSelfClearingDestroyFailure(close));
    assert.ok(!isGkeCapacityError(close));

    assert.ok(isGkeCapacityError(capacity));
    assert.ok(!isSelfClearingDestroyFailure(capacity));
  });

  test("matches whatever case the provider used", () => {
    const { message } = failure("aws-org-account-delete-timeout");
    assert.equal(isSelfClearingDestroyFailure(message.toUpperCase()), true);
    assert.equal(isSelfClearingDestroyFailure(message.toLowerCase()), true);
  });

  test("an empty capture earns no retry", () => {
    // A destroy that crashed without printing anything is unexplained, and an
    // unexplained failure is not a known-self-clearing one. This is also the
    // shape a killed attempt arrives in, which `decideDestroyFailure` refuses
    // separately — belt and braces, because waving a death through here would
    // hand it the retry loop that `claimDestroy` exists to stop.
    assert.equal(isSelfClearingDestroyFailure(""), false);
  });
});

describe("the corpus itself", () => {
  test("has unique ids", () => {
    const ids = PRODUCTION_FAILURES.map((f) => f.id);
    assert.deepEqual(
      ids.filter((id, i) => ids.indexOf(id) !== i),
      [],
      "duplicate fixture ids make a red test impossible to trace back to a run",
    );
  });

  test("dates every entry, so a recurrence is visible as one", () => {
    for (const f of PRODUCTION_FAILURES) {
      assert.match(f.date, /^\d{4}-\d{2}-\d{2}$/, `${f.id} needs a real date`);
      assert.ok(f.because.length > 40, `${f.id} needs a real explanation`);
    }
  });
});

describe("existingResourcesToImport", () => {
  for (const f of expecting("import-existing")) {
    test(`names what to import from ${f.id} (${f.run}, ${f.date})`, () => {
      const [only, ...rest] = existingResourcesToImport(f.message);
      assert.equal(rest.length, 0, f.because);
      assert.equal(only.address, "module.aks.azurerm_kubernetes_cluster.this");
      assert.match(only.id, /^\/subscriptions\/.+\/managedClusters\/k8s-azure-addons-9b0021$/);
    });
  }

  test("reads every block of a multi-error failure, and an indexed address", () => {
    const two =
      'Error: a resource with the ID "/a/1" already exists - to be managed via Terraform this resource needs to be imported into the State.\n' +
      '  with azurerm_thing.many["x y"],\n  on main.tf line 1:\n\n' +
      'Error: a resource with the ID "/b/2" already exists - to be managed via Terraform this resource needs to be imported into the State.\n' +
      "  with module.m.azurerm_other.this,\n  on main.tf line 9:";
    assert.deepEqual(existingResourcesToImport(two), [
      { address: 'azurerm_thing.many["x y"]', id: "/a/1" },
      { address: "module.m.azurerm_other.this", id: "/b/2" },
    ]);
  });

  test("ignores every other failure", () => {
    for (const f of expecting("fail")) assert.deepEqual(existingResourcesToImport(f.message), [], f.id);
    assert.deepEqual(existingResourcesToImport(""), []);
  });
});

describe("isAzureCapacityError", () => {
  const capacity = [
    'Error: creating Kubernetes Cluster: Code="AllocationFailed" Message="Allocation failed. We do not have sufficient capacity for the requested VM size in this region."',
    'Code="SkuNotAvailable" Message="The requested VM size Standard_D4as_v6 is currently not available in location \'centralus\'."',
    'Code="ZonalAllocationFailed" Message="Allocation failed in zone 1."',
    'Code="OverconstrainedAllocationRequest" Message="Allocation failed."',
    'Code="InsufficientVCPUQuota" Message="Insufficient regional vcpu quota left for location centralus."',
    "waiting for creation of Kubernetes Cluster: context deadline exceeded",
  ];
  for (const text of capacity) {
    test(`moves region on: ${text.slice(0, 50)}`, () => assert.ok(isAzureCapacityError(text)));
  }

  test("does not move region on a failure any region would repeat", () => {
    assert.ok(!isAzureCapacityError('Error: authorization failed: Code="AuthorizationFailed"'));
    assert.ok(!isAzureCapacityError("Error: Unsupported argument"));
    assert.ok(!isAzureCapacityError(""));
  });
});

describe("azureLocations", () => {
  test("defaults to Central US with South Central US as backup", () => {
    assert.deepEqual(azureLocations({}), ["centralus", "southcentralus"]);
  });
  test("reads an ordered, trimmed, de-duplicated list", () => {
    assert.deepEqual(azureLocations({ AZURE_LOCATIONS: " CentralUS, southcentralus ,centralus" }), ["centralus", "southcentralus"]);
  });
  test("still honours a single AZURE_LOCATION", () => {
    assert.deepEqual(azureLocations({ AZURE_LOCATION: "westus2" }), ["westus2"]);
  });
  test("AZURE_LOCATIONS wins over AZURE_LOCATION", () => {
    assert.deepEqual(azureLocations({ AZURE_LOCATIONS: "eastus2", AZURE_LOCATION: "westus2" }), ["eastus2"]);
  });
});
