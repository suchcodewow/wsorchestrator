/** An event's Superlatives tab: sending its roster the survey, over the standing list it sends. */

import type { Metadata } from "next";
import { atLeast } from "@/lib/events/levels";
import { eventPageGate } from "@/lib/events/page-gate";
import { canManageTrainingSettings } from "@/lib/roles";
import { getSuperlativeList, superlativeStatusOf } from "@/lib/surveys/superlatives";
import { SuperlativesTab } from "@/app/(app)/scheduler/[id]/superlatives-editor";

export const metadata: Metadata = { title: "Superlatives" };
export const dynamic = "force-dynamic";

export default async function EventSuperlativesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { user, level } = await eventPageGate(id);
  const of = { kind: "event", id } as const;
  const [list, status] = await Promise.all([getSuperlativeList(), superlativeStatusOf(of)]);
  return (
    <SuperlativesTab
      of={of}
      status={status}
      canSend={atLeast(level, "edit")}
      list={list}
      canEdit={canManageTrainingSettings(user.access)}
    />
  );
}
