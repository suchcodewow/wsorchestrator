/**
 * The Slack channels Val answers in, as a platform administrator edits them on
 * Admin Settings → Allow Channel Responses. Val answers a direct message, and
 * a message that tags it in one of these; anywhere else it only says it
 * cannot answer there (`lib/val/dispatch.ts`). Kept by name, so a channel
 * can be listed before Val is in it.
 */

import "server-only";

import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { users, valChannels } from "@/db/schema";
import type { Actor } from "@/lib/allowed-domains";
import type { ValChannelSort } from "@/lib/list-specs";
import { pageWindow, toPage, type ListQuery, type Page } from "@/lib/paging";
import { blankAsNull, orderFor, searchAny } from "@/lib/paging-sql";
import { SlackError, type SlackClient } from "@/lib/slack";
import { normalizeChannelName } from "@/lib/val/channel-values";

export type ValChannelRow = { id: string; name: string; note: string; createdAt: Date; addedBy: string | null };

const SORT_COLUMNS = {
  name: valChannels.name,
  note: sql`lower(${blankAsNull(valChannels.note)})`,
  addedBy: sql`lower(coalesce(nullif(${users.name}, ''), ${users.email}))`,
} as const;

/** One page of the channels; the search matches the name, the note or who added it. */
export async function listValChannels(query: ListQuery<ValChannelSort>): Promise<Page<ValChannelRow>> {
  const { limit, offset } = pageWindow(query.page);
  const rows = await db
    .select({
      id: valChannels.id,
      name: valChannels.name,
      note: valChannels.note,
      createdAt: valChannels.createdAt,
      addedByName: users.name,
      addedByEmail: users.email,
    })
    .from(valChannels)
    .leftJoin(users, eq(users.id, valChannels.createdBy))
    .where(searchAny(query.q, [valChannels.name, valChannels.note, users.name, users.email]))
    .orderBy(...orderFor(SORT_COLUMNS[query.sort], query.dir, valChannels.name))
    .limit(limit)
    .offset(offset);
  return toPage(
    rows.map(({ addedByName, addedByEmail, ...row }) => ({ ...row, addedBy: addedByName ?? addedByEmail })),
    query.page,
  );
}

export type ValChannelError = "invalid" | "duplicate" | "not_found";
type Result = { ok: true; name: string } | { ok: false; error: ValChannelError };

export const VAL_CHANNEL_STATUS_FOR: Record<ValChannelError, number> = { invalid: 400, duplicate: 409, not_found: 404 };

async function taken(name: string, exceptId?: string): Promise<boolean> {
  const [row] = await db.select({ id: valChannels.id }).from(valChannels).where(eq(valChannels.name, name)).limit(1);
  return Boolean(row && row.id !== exceptId);
}

export async function addValChannel(actor: Actor, input: { name: string; note?: string }): Promise<Result> {
  const name = normalizeChannelName(input.name);
  if (!name) return { ok: false, error: "invalid" };
  if (await taken(name)) return { ok: false, error: "duplicate" };
  await db.insert(valChannels).values({ name, note: input.note?.trim() ?? "", createdBy: actor.id });
  return { ok: true, name };
}

export async function updateValChannel(id: string, input: { name: string; note?: string }): Promise<Result> {
  const name = normalizeChannelName(input.name);
  if (!name) return { ok: false, error: "invalid" };
  if (await taken(name, id)) return { ok: false, error: "duplicate" };
  const [row] = await db
    .update(valChannels)
    .set({ name, note: input.note?.trim() ?? "" })
    .where(eq(valChannels.id, id))
    .returning({ name: valChannels.name });
  return row ? { ok: true, name: row.name } : { ok: false, error: "not_found" };
}

export async function deleteValChannel(id: string): Promise<Result> {
  const [row] = await db.delete(valChannels).where(eq(valChannels.id, id)).returning({ name: valChannels.name });
  return row ? { ok: true, name: row.name } : { ok: false, error: "not_found" };
}

/** How long an instance remembers a channel's name; a rename in Slack reaches Val within this. */
const NAME_TTL_MS = 10 * 60_000;
const names = new Map<string, { name: string | null; at: number }>();

/** A channel's name in Slack, or null when Slack will not say. */
async function channelName(slack: SlackClient, channelId: string): Promise<string | null> {
  const cached = names.get(channelId);
  if (cached && Date.now() - cached.at < NAME_TTL_MS) return cached.name;
  let name: string | null = null;
  try {
    const { channel } = await slack.call<{ channel: { name?: string } }>("conversations.info", { channel: channelId });
    name = channel.name?.toLowerCase() ?? null;
  } catch (err) {
    if (!(err instanceof SlackError)) throw err;
  }
  names.set(channelId, { name, at: Date.now() });
  return name;
}

/** Whether Val may answer in the channel `channelId`: it is on the list, read fresh each time. */
export async function channelAllowed(slack: SlackClient, channelId: string): Promise<boolean> {
  const name = await channelName(slack, channelId);
  if (!name) return false;
  const [row] = await db.select({ id: valChannels.id }).from(valChannels).where(eq(valChannels.name, name)).limit(1);
  return Boolean(row);
}
