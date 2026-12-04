/**
 * An event's Slack tab, against a real database: its switch, off until turned
 * on, its channel's name, and Sync now and Preview, each logged as a run of
 * the event's own, kept apart from the cohort sync's.
 *
 * The suite has no Slack connected, so each sync here is a dry run that cannot
 * look in Slack: it lists the channel as one to make and everyone on the
 * roster as one to invite. If a token is ever found, the syncs are skipped
 * rather than sent to a real workspace.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

import { listSlackSyncChanges, listSlackSyncRuns, runEventSlackSync } from "@/lib/cohorts/slack-sync";
import { createEvent, eventInputSchema } from "@/lib/events/events";
import { addEmployee } from "@/lib/events/roster";
import { eventSlackPatchSchema, eventSlackSettings, saveEventSlackSettings } from "@/lib/events/slack";
import { SLACK_SYNC_CHANGE_LIST, SLACK_SYNC_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { slackToken } from "@/lib/slack";
import { PERSONAS } from "../support/access";
import { testScope, type TestUser } from "../support/seed";

const scope = testScope("evslack");

let admin: TestUser;
let eventId: string;
let ana: string;
let ben: string;
let connected: boolean;

before(async () => {
  await scope.setUp();
  admin = await scope.createUser("admin", PERSONAS.eventsAdmin);
  const created = await createEvent(
    admin.id,
    eventInputSchema.parse({
      name: "evslack Summit: Partners!",
      tracks: [{ name: "Main", startDate: "2027-06-07", endDate: "2027-06-07" }],
    }),
  );
  assert.ok(created.ok, JSON.stringify(created));
  eventId = created.id;
  ana = await scope.createEmployee("ana");
  ben = await scope.createEmployee("ben");
  for (const email of [ana, ben]) assert.ok((await addEmployee(eventId, admin.id, email)).ok);
  connected = (await slackToken()) !== null;
});
after(() => scope.tearDown());

describe("an event's Slack tab", () => {
  test("is off, with the channel made from the event's name", async () => {
    const settings = (await eventSlackSettings(eventId))!;
    assert.deepEqual([settings.enabled, settings.channel, settings.defaultChannel], [false, "", "evslack-summit-partners"]);
  });

  test("names its channel only as Slack takes one", async () => {
    assert.equal(eventSlackPatchSchema.safeParse({ channel: "Has Spaces" }).success, false);
    assert.equal(eventSlackPatchSchema.safeParse({}).success, false);
    assert.equal(await saveEventSlackSettings(eventId, eventSlackPatchSchema.parse({ channel: "  Evslack-Partners " })), "saved");
    assert.equal((await eventSlackSettings(eventId))!.channel, "evslack-partners");
  });

  test("does not sync while off, but previews", async (t) => {
    if (connected) return t.skip("a Slack token is set; not sending a sync to a real workspace");
    assert.deepEqual(await runEventSlackSync(eventId, admin.id, Date.now() + 60_000), { ok: false, runId: null, error: "off" });
    const preview = await runEventSlackSync(eventId, admin.id, Date.now() + 60_000, { preview: true });
    assert.ok(preview.ok, JSON.stringify(preview));
    assert.deepEqual([preview.dryRun, preview.invited, preview.removed], [true, 2, 0]);
  });

  test("turned on, syncs: logged as the event's run, with everyone on the roster to invite", async (t) => {
    if (connected) return t.skip("a Slack token is set; not sending a sync to a real workspace");
    assert.equal(await saveEventSlackSettings(eventId, { enabled: true }), "saved");
    const run = await runEventSlackSync(eventId, admin.id, Date.now() + 60_000);
    assert.ok(run.ok, JSON.stringify(run));
    const changes = await listSlackSyncChanges(run.runId, parseListQuery({}, SLACK_SYNC_CHANGE_LIST), null);
    assert.deepEqual(
      changes.rows
        .filter((c) => c.action === "invited")
        .map((c) => [c.channelName, c.email])
        .sort(),
      [
        ["evslack-partners", ana],
        ["evslack-partners", ben],
      ].sort(),
    );

    const mine = await listSlackSyncRuns(parseListQuery({}, SLACK_SYNC_LIST), eventId);
    assert.deepEqual(
      mine.rows.map((r) => [r.scope, r.eventId]),
      [
        ["event", eventId],
        ["event", eventId],
      ],
    );
    const cohort = await listSlackSyncRuns(parseListQuery({}, SLACK_SYNC_LIST));
    assert.ok(!cohort.rows.some((r) => r.eventId === eventId));
  });
});
