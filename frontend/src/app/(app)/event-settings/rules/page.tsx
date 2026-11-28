/** The Rules tab: the named groups of HiBob rules an event's roster can follow, a page at a time. */

import { listRuleGroups } from "@/lib/events/rule-groups";
import { EVENT_RULE_GROUP_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { RuleGroupsView } from "./rule-groups-view";

export default async function RulesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = parseListQuery(await searchParams, EVENT_RULE_GROUP_LIST);
  return <RuleGroupsView query={query} page={await listRuleGroups(query)} />;
}
