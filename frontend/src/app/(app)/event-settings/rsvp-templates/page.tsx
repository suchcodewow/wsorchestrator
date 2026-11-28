/** The RSVP Templates tab: the forms an event's RSVP can start from, a page at a time. */

import { listTemplates } from "@/lib/events/templates";
import { EVENT_TEMPLATE_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { TemplatesView } from "./templates-view";

export default async function RsvpTemplatesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = parseListQuery(await searchParams, EVENT_TEMPLATE_LIST);
  return <TemplatesView query={query} page={await listTemplates(query)} />;
}
