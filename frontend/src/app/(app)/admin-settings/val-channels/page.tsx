/** The Allow Channel Responses tab: the Slack channels Val answers in. */

import { notFound, redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { VAL_CHANNEL_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { canManageSignInDomains } from "@/lib/roles";
import { listValChannels } from "@/lib/val/channels";
import { ValChannelsView } from "./val-channels-view";

export default async function ValChannelsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  if (!canManageSignInDomains(session.user.access)) notFound();

  const query = parseListQuery(await searchParams, VAL_CHANNEL_LIST);
  const page = await listValChannels(query);
  return <ValChannelsView query={query} page={{ ...page, rows: page.rows.map((c) => ({ ...c, createdAt: c.createdAt.toISOString() })) }} />;
}
