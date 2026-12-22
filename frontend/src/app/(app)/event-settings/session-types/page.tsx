/** The Session types tab of Event Settings: the quick starts for a new session, in the order the session dialog offers them. */

import { SESSION_TYPE_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { listEventSessionTypes } from "@/lib/events/session-types";
import { SessionTypesView } from "../../scheduler-settings/session-types/session-types-view";

export default async function SessionTypesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = parseListQuery(await searchParams, SESSION_TYPE_LIST);
  return <SessionTypesView apiBase="/api/event-settings/session-types" query={query} page={await listEventSessionTypes(query)} />;
}
