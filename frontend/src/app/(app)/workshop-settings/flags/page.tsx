/** The site's feature flag groups, which anyone booking a workshop can tick. */

import { FlagGroupsView } from "@/components/flag-groups-view";
import { listFlagGroups } from "@/lib/feature-flag-groups";
import { FLAG_GROUP_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";

export default async function FlagGroupsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = parseListQuery(await searchParams, FLAG_GROUP_LIST);
  return <FlagGroupsView query={query} page={await listFlagGroups(null, query)} />;
}
