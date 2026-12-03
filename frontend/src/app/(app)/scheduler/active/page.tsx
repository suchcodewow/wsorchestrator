/** Sends /scheduler/active to the first of its tabs the viewer can see. */

import { notFound, redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { canSeeScheduler } from "@/lib/roles";
import { visibleActiveBootcampTabs } from "./tabs";

export default async function ActiveBootcampPage() {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  if (!canSeeScheduler(session.user.access)) notFound();
  redirect(visibleActiveBootcampTabs(session.user.access)[0]!.href);
}
