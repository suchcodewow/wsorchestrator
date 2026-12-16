/** One tab of a capture: that source's changes, each with its choice. */

import { notFound, redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { isCaptureSource, listChanges } from "@/lib/contribute/captures";
import { CAPTURE_CHANGE_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { canUseWorkshops } from "@/lib/roles";
import { ChangesView } from "./changes-view";

export default async function CaptureSourcePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; source: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  if (!canUseWorkshops(session.user.access)) notFound();
  const { id, source } = await params;
  if (!isCaptureSource(source)) notFound();
  const page = await listChanges(session.user.id, id, source, parseListQuery(await searchParams, CAPTURE_CHANGE_LIST));
  if (!page) notFound();
  return <ChangesView page={page} />;
}
