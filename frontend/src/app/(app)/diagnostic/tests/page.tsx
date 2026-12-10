/**
 * Someone's Diagnostic: their track, and each subject to start, continue or
 * that is done. Nobody sees a level, administrators included. An administrator
 * who is not a Participant is told none are assigned to them.
 */

import { notFound, redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { myIris } from "@/lib/iris/attempts";
import { canSitPostIntermediate } from "@/lib/iris/participants";
import { canManageIris, canSeeIris, canTakeIris } from "@/lib/roles";
import { TestsView } from "./tests-view";

export default async function IrisTestsPage() {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  if (!canSeeIris(session.user.access)) notFound();

  if (!canTakeIris(session.user.access)) {
    return (
      <p className="rounded-2xl border bg-card px-5 py-8 text-center text-sm text-muted-foreground shadow-sm">
        No Tests currently assigned to you.
      </p>
    );
  }

  const admin = canManageIris(session.user.access);
  const [mine, retake] = await Promise.all([
    myIris(session.user.id, "A"),
    (await canSitPostIntermediate(session.user.id)) ? myIris(session.user.id, "C") : null,
  ]);
  return <TestsView mine={mine} retake={retake} selfId={admin ? session.user.id : null} />;
}
