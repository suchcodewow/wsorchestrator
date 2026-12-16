/** Contribute Settings → Recommendations: every change recommended for official content. */

import { listRecommendations } from "@/lib/contribute/captures";
import { RECOMMENDATION_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { RecommendationsView } from "./recommendations-view";

export default async function RecommendationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = parseListQuery(await searchParams, RECOMMENDATION_LIST);
  return <RecommendationsView query={query} page={await listRecommendations(query)} />;
}
