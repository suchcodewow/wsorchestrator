/** This account's own feature flag groups. */

import { notFound, redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { FlagGroupsView } from "@/components/flag-groups-view";
import { listFlagGroups } from "@/lib/feature-flag-groups";
import { FLAG_GROUP_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { canSeeMySettingsTab } from "../tabs";

export default async function MyFlagGroupsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  if (!canSeeMySettingsTab(session.user.access, "/me/flags")) notFound();

  const query = parseListQuery(await searchParams, FLAG_GROUP_LIST);
  return <FlagGroupsView mine query={query} page={await listFlagGroups(session.user.id, query)} />;
}
