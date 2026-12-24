/**
 * An event's Custom jobs: finding a Google Sheet's id in what an administrator
 * pastes, and what a saved job's fields must be.
 */

import { describe, test } from "node:test";
import assert from "node:assert/strict";

import { customJobSchema } from "@/lib/events/custom-jobs/jobs";
import { spreadsheetIdOf } from "@/lib/events/custom-jobs/sheets";

const ID = "1teYpMQzcmlEvmzkgXoNJ4Ziavsdj4k4YDazf16pzsw4";

describe("spreadsheetIdOf", () => {
  test("reads the id out of a sheet's link", () => {
    assert.equal(spreadsheetIdOf(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=0#gid=0`), ID);
    assert.equal(spreadsheetIdOf(`  https://docs.google.com/spreadsheets/d/${ID}  `), ID);
  });

  test("takes a bare id", () => {
    assert.equal(spreadsheetIdOf(ID), ID);
  });

  test("refuses anything else", () => {
    assert.equal(spreadsheetIdOf("https://example.com/not-a-sheet"), null);
    assert.equal(spreadsheetIdOf("short"), null);
    assert.equal(spreadsheetIdOf(""), null);
  });
});

describe("customJobSchema", () => {
  const job = { name: "Partner sync", prompt: "Add new partners.", cron: "*/15 * * * *", timeZone: "America/Chicago" };

  test("fills in the defaults", () => {
    const parsed = customJobSchema.parse(job);
    assert.equal(parsed.enabled, true);
    assert.deepEqual(parsed.sheets, []);
    assert.deepEqual(parsed.channels, []);
  });

  test("needs a name, a prompt and a schedule", () => {
    for (const field of ["name", "prompt", "cron", "timeZone"] as const) {
      assert.equal(customJobSchema.safeParse({ ...job, [field]: "  " }).success, false, field);
    }
  });

  test("keeps a job's sheets and channels to twenty each", () => {
    const sheets = Array.from({ length: 21 }, (_, i) => ({ name: `s${i}`, url: "x" }));
    assert.equal(customJobSchema.safeParse({ ...job, sheets }).success, false);
  });
});
