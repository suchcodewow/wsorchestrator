/** Contribute → My Content: each workshop's changes kept to build into the next. */

import { redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { listMyContent } from "@/lib/contribute/captures";
import { MY_CONTENT_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { MyContentView } from "./my-content-view";

export default async function MyContentPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  const query = parseListQuery(await searchParams, MY_CONTENT_LIST);
  return <MyContentView page={await listMyContent(session.user.id, query)} />;
}
