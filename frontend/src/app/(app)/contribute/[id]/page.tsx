/** A capture's link, such as the one Val sends, opens its line on Capture Content. */

import { notFound, redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { getCapture } from "@/lib/contribute/captures";
import { canUseWorkshops } from "@/lib/roles";

export default async function CapturePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  if (!canUseWorkshops(session.user.access)) notFound();
  const { id } = await params;
  // A capture that is not theirs is a 404 rather than a redirect to an empty line.
  if (!(await getCapture(session.user.id, id))) notFound();
  redirect(`/contribute/capture?open=${id}`);
}
