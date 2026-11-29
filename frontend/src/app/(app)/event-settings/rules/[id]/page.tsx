/** One rule group to edit, or `new` for a blank one. */

import { notFound } from "next/navigation";
import { getRuleGroup } from "@/lib/events/rule-groups";
import { isUuid } from "@/lib/utils";
import { RuleGroupEditor } from "./rule-group-editor";

export default async function RuleGroupPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (id === "new") return <RuleGroupEditor group={null} />;
  if (!isUuid(id)) notFound();
  const group = await getRuleGroup(id);
  if (!group) notFound();
  return <RuleGroupEditor group={{ ...group, updatedAt: group.updatedAt.toISOString() }} />;
}
