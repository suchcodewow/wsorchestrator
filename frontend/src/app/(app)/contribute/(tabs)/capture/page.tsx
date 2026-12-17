/** Contribute → Capture Content: capture a live workshop, and every workshop captured before. */

import { redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { listCaptures } from "@/lib/contribute/captures";
import { CAPTURE_LIST } from "@/lib/list-specs";
import { parseListQuery } from "@/lib/paging";
import { CaptureView } from "./capture-view";

export default async function CapturePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  const query = parseListQuery(await searchParams, CAPTURE_LIST);
  return <CaptureView page={await listCaptures(session.user.id, query)} query={query} />;
}
