/**
 * The Mindtickle modules a Diagnostic placement assigns, against a real
 * database. Adding goes through Mindtickle's own list, so these rows are
 * written directly; what is checked is what the table and its readers hold.
 *
 * 1. A subject's modules read back with their track and level, and only that subject's.
 * 2. The same module in the same cell twice is refused; in another cell it is fine.
 * 3. A track or level outside the Diagnostic's is refused.
 * 4. Removing a row removes it alone.
 */

import "../support/test-env";

import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { inArray } from "drizzle-orm";

import { db } from "@/db";
import { irisAutomationModules } from "@/db/schema";
import { getAutomationModule, listAutomation, removeAutomationModule } from "@/lib/iris/automation";

// A subject key no real subject uses, so the suite never touches a real mapping.
const SUBJECT = "zz-automation-test";
const made: string[] = [];

const cell = (track: string, level: number, moduleId: string) => ({
  subject: SUBJECT,
  track,
  level,
  seriesId: "s1",
  moduleId,
  seriesName: "Series",
  moduleName: `Module ${moduleId}`,
});

async function add(values: ReturnType<typeof cell>) {
  const [row] = await db.insert(irisAutomationModules).values(values).returning();
  made.push(row.id);
  return row;
}

after(async () => {
  if (made.length) await db.delete(irisAutomationModules).where(inArray(irisAutomationModules.id, made));
});

describe("Diagnostic automation modules", () => {
  test("a cell's modules read back, and the same module twice in one cell is refused", async () => {
    const a = await add(cell("AE", 1, "m1"));
    await add(cell("AE", 2, "m1"));
    await assert.rejects(add(cell("AE", 1, "m1")));

    const rows = (await listAutomation(SUBJECT as never)).filter((r) => made.includes(r.id));
    assert.equal(rows.length, 2);
    assert.deepEqual(
      rows.map((r) => [r.track, r.level]),
      [
        ["AE", 1],
        ["AE", 2],
      ],
    );
    assert.equal((await getAutomationModule(a.id))?.moduleName, "Module m1");
  });

  test("a track or level the Diagnostic does not have is refused", async () => {
    await assert.rejects(add(cell("VP", 1, "m2")));
    await assert.rejects(add(cell("SE", 4, "m2")));
  });

  test("removing one row leaves the others", async () => {
    const keep = await add(cell("SE", 3, "m3"));
    const drop = await add(cell("SDR", 3, "m3"));
    await removeAutomationModule(drop.id);
    assert.equal(await getAutomationModule(drop.id), null);
    assert.ok(await getAutomationModule(keep.id));
  });
});
