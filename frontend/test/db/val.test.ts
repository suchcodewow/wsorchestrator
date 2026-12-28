/**
 * Val in Slack: the channels it may answer in, the lookups' SQL, and the
 * dispatcher, driven with Slack's Web API stubbed so nothing leaves the
 * machine and no model is asked.
 */

import "../support/test-env";

import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { eq, inArray } from "drizzle-orm";

import { db } from "@/db";
import { EVALS_SETTINGS_KEYS, employees, evalsSettings, valChannels, valMessages } from "@/db/schema";
import { countCurrentCohort } from "@/lib/evals/current-cohort";
import { VAL_CHANNEL_LIST } from "@/lib/list-specs";
import { bootcampScores } from "@/lib/reporting/bootcamp";
import type { Access } from "@/lib/roles";
import type { SlackClient } from "@/lib/slack";
import { actorOf } from "@/lib/val/actor";
import { addValChannel, channelAllowed, deleteValChannel, listValChannels, updateValChannel } from "@/lib/val/channels";
import { handleSlackEvent } from "@/lib/val/dispatch";
import { findPeople, type PeopleSearch } from "@/lib/val/people";
import { readApp } from "@/lib/val/read";
import { redeemTicket } from "@/lib/val/ticket";
import { NOT_HERE_TEXT, TROUBLE_LINES } from "@/lib/val/values";
import { PERSONAS } from "../support/access";
import { TEST_EMAIL_DOMAIN, TEST_PREFIX } from "../support/db";
import { testScope } from "../support/seed";

const scope = testScope("val");
const ALLOWED = "wo-test-val-allowed";
const OTHER = "wo-test-val-other";
const RENAMED = "wo-test-val-renamed";
const CHANNELS = { CVALTESTA: ALLOWED, CVALTESTB: OTHER } as Record<string, string>;
const BOT = "UVALTESTBOT";
const SETTINGS = [EVALS_SETTINGS_KEYS.slackSyncLive, EVALS_SETTINGS_KEYS.valAssistantOn, EVALS_SETTINGS_KEYS.teamNotificationsOn];

let actor: { id: string; email: string };
let saved: { key: string; value: string }[] = [];
const realFetch = globalThis.fetch;
const realKey = process.env.ANTHROPIC_API_KEY;
const realToken = process.env.SLACK_BOT_TOKEN;
let posts: { channel: string; thread_ts?: string; text: string }[] = [];

async function setting(key: string, value: string) {
  await db.insert(evalsSettings).values({ key, value }).onConflictDoUpdate({ target: evalsSettings.key, set: { value } });
}

before(async () => {
  await scope.setUp();
  actor = await scope.createUser("admin", PERSONAS.platform);
  saved = await db
    .select({ key: evalsSettings.key, value: evalsSettings.value })
    .from(evalsSettings)
    .where(inArray(evalsSettings.key, SETTINGS));
  delete process.env.ANTHROPIC_API_KEY;
  process.env.SLACK_BOT_TOKEN ||= "xoxb-test";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith("https://slack.com/api/")) return realFetch(input, init);
    const method = url.slice("https://slack.com/api/".length);
    const params = Object.fromEntries(new URLSearchParams(String(init?.body ?? "")));
    const reply = (body: object) =>
      new Response(JSON.stringify({ ok: true, ...body }), { headers: { "Content-Type": "application/json" } });
    if (method === "auth.test") return reply({ user_id: BOT, team_id: "TVALTEST" });
    if (method === "conversations.info") return reply({ channel: { name: CHANNELS[params.channel!] ?? "somewhere-else" } });
    if (method === "users.info") return reply({ user: { profile: {} } });
    if (method === "conversations.replies") return reply({ messages: [] });
    if (method === "chat.postMessage") {
      posts.push({ channel: params.channel!, thread_ts: params.thread_ts, text: params.text! });
      return reply({ ts: "9.9", channel: params.channel });
    }
    return reply({});
  }) as typeof fetch;
});

after(async () => {
  globalThis.fetch = realFetch;
  if (realKey !== undefined) process.env.ANTHROPIC_API_KEY = realKey;
  if (realToken === undefined) delete process.env.SLACK_BOT_TOKEN;
  await db.delete(valMessages).where(inArray(valMessages.channelId, ["CVALTESTA", "CVALTESTB", "DVALTEST"]));
  await db.delete(valChannels).where(inArray(valChannels.name, [ALLOWED, OTHER, RENAMED]));
  await db.delete(evalsSettings).where(inArray(evalsSettings.key, SETTINGS));
  for (const s of saved) await setting(s.key, s.value);
  await scope.tearDown();
});

const fakeSlack = (name: string | null): SlackClient => ({
  async call<T>() {
    return { channel: { name } } as T;
  },
});

describe("the channels Val answers in", () => {
  test("are added by Slack's name for them, once", async () => {
    assert.deepEqual(await addValChannel(actor, { name: `#${ALLOWED.toUpperCase()}`, note: " Team " }), { ok: true, name: ALLOWED });
    assert.deepEqual(await addValChannel(actor, { name: ALLOWED }), { ok: false, error: "duplicate" });
    assert.deepEqual(await addValChannel(actor, { name: "two words" }), { ok: false, error: "invalid" });
    const page = await listValChannels({ q: ALLOWED, sort: VAL_CHANNEL_LIST.sort, dir: VAL_CHANNEL_LIST.dir, page: 1 });
    const row = page.rows.find((r) => r.name === ALLOWED);
    assert.equal(row?.note, "Team");
    assert.equal(row?.addedBy, "admin");
  });

  test("let Val answer only in a listed channel", async () => {
    assert.equal(await channelAllowed(fakeSlack(ALLOWED), "CVALTESTX1"), true);
    assert.equal(await channelAllowed(fakeSlack(OTHER), "CVALTESTX2"), false);
    assert.equal(await channelAllowed(fakeSlack(null), "CVALTESTX3"), false);
  });

  test("can be renamed and removed", async () => {
    await addValChannel(actor, { name: OTHER });
    const [row] = await db.select().from(valChannels).where(eq(valChannels.name, OTHER));
    assert.deepEqual(await updateValChannel(row!.id, { name: ALLOWED }), { ok: false, error: "duplicate" });
    assert.deepEqual(await updateValChannel(row!.id, { name: RENAMED }), { ok: true, name: RENAMED });
    assert.deepEqual(await deleteValChannel(row!.id), { ok: true, name: RENAMED });
    assert.deepEqual(await deleteValChannel(row!.id), { ok: false, error: "not_found" });
  });
});

describe("who Val takes an asker for", () => {
  const slackFor = (email: string): SlackClient => ({
    async call<T>() {
      return { user: { profile: { email } } } as T;
    },
  });

  test("their account, when they have one", async () => {
    const found = await actorOf(slackFor(actor.email), "UVALTESTNONE");
    assert.deepEqual([found?.id, found?.hasAccount, found?.access.platform], [actor.id, true, true]);
  });

  test("an employee who has never signed in, with a new account's access", async () => {
    const email = await scope.createEmployee("newcomer");
    const domains = process.env.AUTH_ALLOWED_EMAIL_DOMAINS;
    process.env.AUTH_ALLOWED_EMAIL_DOMAINS = TEST_EMAIL_DOMAIN;
    try {
      const found = await actorOf(slackFor(email), "UVALTESTNONE");
      assert.deepEqual([found?.hasAccount, found?.email, found?.access.platform, found?.canSetTracks], [false, email, false, false]);
    } finally {
      if (domains === undefined) delete process.env.AUTH_ALLOWED_EMAIL_DOMAINS;
      else process.env.AUTH_ALLOWED_EMAIL_DOMAINS = domains;
    }
    assert.equal(await actorOf(slackFor("stranger@elsewhere.test"), "UVALTESTNONE"), null);
  });
});

describe("finding people", () => {
  const lead = `adam@${TEST_EMAIL_DOMAIN}`;
  const mid = `mid@${TEST_EMAIL_DOMAIN}`;
  const person = (key: string, fullName: string, reportsToEmail: string, companyChain: string, active = true) => ({
    id: `${TEST_PREFIX}valppl_${key}`,
    email: `${key}@${TEST_EMAIL_DOMAIN}`,
    fullName,
    title: "Account Executive",
    reportsToEmail,
    companyChain,
    active,
    raw: {},
  });
  const people = [
    person("hunter", "Hunter Toomajian", mid, `${lead};${mid}`),
    person("mid", "Morgan Middle", lead, lead),
    person("other", "Hunter Elsewhere", `boss@${TEST_EMAIL_DOMAIN}`, `boss@${TEST_EMAIL_DOMAIN}`),
    person("gone", "Hunter Gone", lead, lead, false),
    person("boss", "Blake Boss", "", ""),
  ];
  const ids = people.map((p) => p.id);
  const names = async (access: Access, search: PeopleSearch) => {
    const result = await findPeople({ email: lead, access }, search);
    return result.people?.map((p) => p.name) ?? [String(result.error)];
  };

  before(async () => {
    await db.delete(employees).where(inArray(employees.id, ids));
    await db.insert(employees).values(people);
  });
  after(async () => {
    await db.delete(employees).where(inArray(employees.id, ids));
  });

  test("in someone's own org, by part of a name, at any depth", async () => {
    assert.deepEqual(await names(PERSONAS.nobody, { name: "hunter", within: "my_org" }), ["Hunter Toomajian"]);
    assert.deepEqual(await names(PERSONAS.nobody, { name: "tooma HUNT", within: "my_org" }), ["Hunter Toomajian"]);
    assert.deepEqual(await names(PERSONAS.nobody, { role: "executive", within: "my_org" }), ["Hunter Toomajian", "Morgan Middle"]);
    assert.deepEqual(await names(PERSONAS.nobody, { within: "my_direct_reports" }), ["Morgan Middle"]);
  });

  test("across the company only for someone who may search employees", async () => {
    assert.match((await names(PERSONAS.nobody, { name: "hunter", within: "company" }))[0]!, /own org/);
    const all = await names(PERSONAS.platform, { name: "hunter", within: "company" });
    assert.equal(all[0], "Hunter Toomajian", "the asker's own org comes first");
    assert.ok(all.includes("Hunter Elsewhere") && !all.includes("Hunter Gone"));
  });

  test("under another leader, for someone who may search employees or has that leader in their org", async () => {
    const boss = `boss@${TEST_EMAIL_DOMAIN}`;
    // Morgan is in the asker's org; the lead of the other org is not.
    assert.deepEqual(await names(PERSONAS.nobody, { within: "leaders_org", leader: mid }), ["Hunter Toomajian"]);
    assert.match((await names(PERSONAS.nobody, { within: "leaders_org", leader: boss }))[0]!, /own org/);
    assert.deepEqual(await names(PERSONAS.platform, { within: "leaders_org", leader: boss.toUpperCase() }), ["Hunter Elsewhere"]);
    assert.match((await names(PERSONAS.platform, { within: "leaders_org", leader: `none@${TEST_EMAIL_DOMAIN}` }))[0]!, /No employee/);
    assert.match((await names(PERSONAS.platform, { within: "leaders_org" }))[0]!, /leader's email/);
  });
});

describe("reading a page", () => {
  const asker = () => ({ ...actor, hasAccount: true, name: null, access: PERSONAS.platform, canSetTracks: true });
  const later = () => Date.now() + 10_000;

  test("goes to the app itself with a ticket for the asker, and hides credentials", async () => {
    let seen: { url: string; bearer: string } | null = null;
    const result = await readApp(asker(), { path: "/api/runs", query: { q: "x" } }, later(), (async (url: string, init: RequestInit) => {
      seen = { url, bearer: new Headers(init.headers).get("authorization")!.slice("Bearer ".length) };
      return Response.json({ runs: [{ name: "One", tempPassword: "p" }] });
    }) as typeof fetch);
    assert.deepEqual(result, { data: { runs: [{ name: "One", tempPassword: "[hidden]" }] } });
    assert.match(seen!.url, /^http:\/\/127\.0\.0\.1:\d+\/api\/runs\?q=x$/);
    assert.equal(redeemTicket(seen!.bearer, { method: "GET", url: seen!.url })?.id, actor.id);
  });

  test("says so when the route refuses, and asks nothing for a path off the list", async () => {
    const refused = await readApp(asker(), { path: "/api/runs" }, later(), (async () =>
      Response.json({ error: "forbidden" }, { status: 403 })) as typeof fetch);
    assert.match((refused as { error: string }).error, /cannot see/);
    const off = await readApp(asker(), { path: "/api/backups" }, later(), (async () => assert.fail("asked")) as typeof fetch);
    assert.ok("error" in (off as object));
  });
});

describe("Val's lookups", () => {
  test("split the cohort cleanly into those who manage people and those who don't", async () => {
    const all = await countCurrentCohort({ stage: null, track: null });
    const managers = await countCurrentCohort({ stage: null, track: null, manages: true });
    const others = await countCurrentCohort({ stage: null, track: null, manages: false });
    assert.equal(managers + others, all);
  });

  test("split the cohort cleanly into those who have RSVP'd and those who haven't", async () => {
    const all = await countCurrentCohort({ stage: null, track: null });
    const rsvped = await countCurrentCohort({ stage: null, track: null, rsvped: true });
    const not = await countCurrentCohort({ stage: null, track: null, unanswered: true });
    assert.equal(rsvped + not, all);
  });

  test("give scores as whole numbers, within the range asked for", async () => {
    const reader = { all: true, email: actor.email, id: actor.id };
    const any = await bootcampScores(reader, { bootcamps: 3 });
    assert.ok(any.bootcampStarts.length <= 3 && any.rows.length <= 50);
    for (const r of any.rows) assert.ok(Number.isInteger(r.score) && r.score >= 1 && r.score <= 4);
    const twos = await bootcampScores(reader, { bootcamps: 3, minScore: 2, maxScore: 2 });
    for (const r of twos.rows) assert.equal(r.score, 2);
  });

  test("show nobody's scores to someone with no reach", async () => {
    const none = await bootcampScores({ all: false, email: null, id: null }, { bootcamps: 6 });
    assert.deepEqual(none.rows, []);
  });
});

describe("Val's dispatcher", () => {
  const appUrl = "http://localhost:3100";
  const deadline = () => Date.now() + 20_000;
  const mention = (channel: string, ts: string) => ({
    type: "app_mention",
    channel,
    ts,
    user: "UVALTESTASKER",
    text: `<@${BOT}> how many managers?`,
  });
  const dm = (ts: string) => ({
    type: "message",
    channel_type: "im",
    channel: "DVALTEST",
    ts,
    user: "UVALTESTASKER",
    text: "how many managers?",
  });

  test("does nothing while Slack is in dry run", async () => {
    await setting(EVALS_SETTINGS_KEYS.slackSyncLive, "false");
    posts = [];
    assert.equal(await handleSlackEvent(mention("CVALTESTB", "1.0001"), "TVALTEST", appUrl, deadline()), "skipped");
    assert.deepEqual(posts, []);
    await setting(EVALS_SETTINGS_KEYS.slackSyncLive, "true");
  });

  test("refuses, in the thread, in a channel not on the list, whatever the toggle, and only once", async () => {
    await setting(EVALS_SETTINGS_KEYS.valAssistantOn, "false");
    posts = [];
    assert.equal(await handleSlackEvent(mention("CVALTESTB", "1.0002"), "TVALTEST", appUrl, deadline()), "refused");
    assert.deepEqual(posts, [{ channel: "CVALTESTB", thread_ts: "1.0002", text: NOT_HERE_TEXT }]);
    assert.equal(await handleSlackEvent(mention("CVALTESTB", "1.0002"), "TVALTEST", appUrl, deadline()), "already_handled");
    assert.equal(posts.length, 1);
    const [row] = await db.select().from(valMessages).where(eq(valMessages.ts, "1.0002"));
    assert.equal(row?.intent, "refused");
    assert.equal(row?.kind, "mention");
  });

  test("stays quiet in a direct message while the assistant is off", async () => {
    await setting(EVALS_SETTINGS_KEYS.valAssistantOn, "false");
    posts = [];
    assert.equal(await handleSlackEvent(dm("1.0003"), "TVALTEST", appUrl, deadline()), "quiet");
    assert.deepEqual(posts, []);
  });

  test("answers a direct message in its thread, and a mention in an allowed channel tagging the asker", async () => {
    await setting(EVALS_SETTINGS_KEYS.valAssistantOn, "true");
    posts = [];
    // No model to hand here, so Val says it couldn't work it out, in its own words.
    assert.equal(await handleSlackEvent(dm("1.0004"), "TVALTEST", appUrl, deadline()), "unanswered");
    assert.equal(posts.length, 1);
    assert.equal(posts[0]!.thread_ts, "1.0004");
    assert.ok((TROUBLE_LINES as readonly string[]).includes(posts[0]!.text));

    assert.equal(await handleSlackEvent(mention("CVALTESTA", "1.0005"), "TVALTEST", appUrl, deadline()), "unanswered");
    assert.match(posts[1]!.text, /^<@UVALTESTASKER> /);
    assert.match(posts[1]!.text, /tag me/);
  });

  test("leaves its own messages, bots, other workspaces and other events alone", async () => {
    posts = [];
    assert.equal(await handleSlackEvent({ ...dm("1.0006"), user: BOT }, "TVALTEST", appUrl, deadline()), "not_ours");
    assert.equal(await handleSlackEvent({ ...dm("1.0007"), bot_id: "B1" }, "TVALTEST", appUrl, deadline()), "not_ours");
    assert.equal(
      await handleSlackEvent({ ...mention("CVALTESTA", "1.0008"), user_team: "TOTHER" }, "TVALTEST", appUrl, deadline()),
      "not_ours",
    );
    assert.equal(await handleSlackEvent({ ...dm("1.0009"), channel_type: "channel" }, "TVALTEST", appUrl, deadline()), "not_ours");
    assert.deepEqual(posts, []);
  });
});
