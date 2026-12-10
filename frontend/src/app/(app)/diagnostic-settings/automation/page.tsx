/**
 * Diagnostic Settings → Automation: the Mindtickle modules a placement assigns,
 * for each subject, a row per track and a column per level.
 */

import { notFound, redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { listAutomation } from "@/lib/iris/automation";
import { OPEN_SUBJECT_KEYS, isSubjectKey } from "@/lib/iris/subjects";
import { canManageIris } from "@/lib/roles";
import { AutomationView } from "./automation-view";

export default async function DiagnosticAutomationPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  if (!canManageIris(session.user.access)) notFound();

  const asked = (await searchParams).subject;
  const subject = isSubjectKey(asked) && OPEN_SUBJECT_KEYS.includes(asked) ? asked : OPEN_SUBJECT_KEYS[0];
  const modules = await listAutomation(subject);

  return (
    <AutomationView
      subject={subject}
      modules={modules.map((m) => ({
        id: m.id,
        track: m.track,
        level: m.level,
        seriesId: m.seriesId,
        moduleId: m.moduleId,
        seriesName: m.seriesName,
        moduleName: m.moduleName,
      }))}
    />
  );
}
