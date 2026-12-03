/** The active bootcamp's Superlatives tab: sending its class the survey, over the standing list it sends. */

import type { Metadata } from "next";
import { canManageTrainingSettings } from "@/lib/roles";
import { activeBootcamp } from "@/lib/scheduler/bootcamps";
import { mayEditBootcamp } from "@/lib/scheduler/staff-access";
import { getSuperlativeList, superlativeStatusOf } from "@/lib/surveys/superlatives";
import { SuperlativesTab } from "../../[id]/superlatives-editor";
import { activeTabGate } from "../gate";

export const metadata: Metadata = { title: "Superlatives" };
export const dynamic = "force-dynamic";

export default async function ActiveSuperlativesPage() {
  const user = await activeTabGate("/scheduler/active/superlatives");
  const active = await activeBootcamp();
  const of = active ? ({ kind: "bootcamp", id: active.id } as const) : null;
  const [list, status, canSend] = await Promise.all([
    getSuperlativeList(),
    of ? superlativeStatusOf(of) : null,
    active ? mayEditBootcamp({ access: user.access, email: user.email ?? null }, active.id) : false,
  ]);
  return <SuperlativesTab of={of} status={status} canSend={canSend} list={list} canEdit={canManageTrainingSettings(user.access)} />;
}
