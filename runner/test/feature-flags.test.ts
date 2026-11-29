import { test } from "node:test";
import assert from "node:assert/strict";
import { isMissingFlag, variationsFor } from "../src/feature-flags.js";
import { flagEnvironmentOf } from "../src/harness.js";

test("the account's cluster is spelled the way the FF service names its environment", () => {
  assert.equal(flagEnvironmentOf("prod-1"), "Prod1");
  assert.equal(flagEnvironmentOf("prod-2"), "Prod2");
  assert.equal(flagEnvironmentOf("prod0"), "Prod0");
});

test("each flag reads as the variation this account is served, or blank where it is on none", () => {
  const features = [
    {
      identifier: "CDS_ON",
      envProperties: {
        variationMap: [
          { variation: "false", targets: [{ identifier: "other" }] },
          { variation: "true", targets: [{ identifier: "acct" }, { identifier: "another" }] },
        ],
      },
    },
    { identifier: "CDS_OFF", envProperties: { variationMap: [{ variation: "false", targets: [{ identifier: "acct" }] }] } },
    { identifier: "CDS_UNSET", envProperties: { variationMap: [{ variation: "true", targets: [{ identifier: "other" }] }] } },
    { identifier: "CDS_BARE" },
  ];
  const got = variationsFor(features, "acct");
  assert.deepEqual(Object.fromEntries(got), { CDS_ON: "true", CDS_OFF: "false", CDS_UNSET: "", CDS_BARE: "" });
});

test("a flag Harness no longer has is recognised from the reference's message", () => {
  assert.ok(isMissingFlag("Harness feature flags PATCH /cf/admin/targets/x failed (400: Failed to find feature activation for X)"));
  assert.ok(!isMissingFlag("Harness feature flags PATCH /cf/admin/targets/x failed (401: Unauthorized)"));
});
