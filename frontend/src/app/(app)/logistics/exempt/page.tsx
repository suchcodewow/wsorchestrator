/** The Exempt tab: everyone an administrator exempted from Bootcamp by hand, a page at a time. */

import { listExempt } from "@/lib/evals/exempt";
import { EXEMPT_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { auth } from "@/auth";
import { canManageTrainingSettings } from "@/lib/roles";
import { ExemptView } from "./exempt-view";

export default async function ExemptPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = parseListQuery(await searchParams, EXEMPT_LIST);
  const [session, page] = await Promise.all([auth(), listExempt(query)]);
  return (
    <ExemptView
      query={query}
      page={page}

      canRemove={session?.user ? canManageTrainingSettings(session.user.access) : false}
    />
  );
}
