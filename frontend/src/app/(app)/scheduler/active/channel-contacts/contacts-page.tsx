/**
 * One Additional Channel Contacts list: the Extra Bootcamp Contacts, added to
 * the active bootcamp's `sales-` Slack channels, or the Extra Engineer
 * Contacts, added to its `se-` ones. Each sorts, searches and pages on its own page.
 */

import type { ChannelContactKind } from "@/db/schema";
import { channelContactCounts, listChannelContacts } from "@/lib/cohorts/channel-contacts";
import { activeCohortChannels } from "@/lib/cohorts/slack-sync";
import { CHANNEL_CONTACT_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { ChannelContactsView } from "./channel-contacts-view";
import { activeTabGate } from "../gate";

export async function ChannelContactsPage({
  kind,
  searchParams,
}: {
  kind: ChannelContactKind;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await activeTabGate("/scheduler/active/channel-contacts");
  const query = parseListQuery(await searchParams, CHANNEL_CONTACT_LIST);

  const [page, counts, active] = await Promise.all([listChannelContacts(kind, query), channelContactCounts(), activeCohortChannels()]);

  return (
    <ChannelContactsView
      kind={kind}
      list={{
        query,
        count: counts[kind],
        channels: active?.channels.filter((c) => c.kind.startsWith(`${kind}_`)).map((c) => c.name) ?? [],
        page: { ...page, rows: page.rows.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })) },
      }}
    />
  );
}
