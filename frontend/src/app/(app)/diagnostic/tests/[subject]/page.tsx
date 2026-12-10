/** One Diagnostic subject, a question at a time, for a Participant. An administrator's preview is on Diagnostic Settings. */

import { notFound, redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { canSitPostIntermediate } from "@/lib/iris/participants";
import { SUBJECTS, isSubjectKey } from "@/lib/iris/subjects";
import { canTakeIris } from "@/lib/roles";
import { SittingScreen } from "./sitting-screen";

export default async function IrisSittingPage({
  params,
  searchParams,
}: {
  params: Promise<{ subject: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  if (!canTakeIris(session.user.access)) notFound();

  const { subject } = await params;
  if (!isSubjectKey(subject)) notFound();

  // Form C, the retake after Intermediate, opens only for someone Post-Intermediate Auto-Enroll covers.
  const form = (await searchParams).form === "C" ? "C" : "A";
  if (form === "C" && !(await canSitPostIntermediate(session.user.id))) notFound();

  return <SittingScreen subject={subject} name={SUBJECTS[subject].name} mode="live" form={form} />;
}
