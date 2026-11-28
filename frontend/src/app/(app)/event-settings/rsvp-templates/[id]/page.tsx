/** One RSVP template to edit, or `new` for a blank one. */

import { notFound } from "next/navigation";
import { isUuid } from "@/lib/utils";
import { getTemplate } from "@/lib/events/templates";
import { TemplateEditor } from "./template-editor";

export default async function RsvpTemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (id === "new") return <TemplateEditor template={null} />;
  if (!isUuid(id)) notFound();
  const template = await getTemplate(id);
  if (!template) notFound();
  return <TemplateEditor template={{ ...template, updatedAt: template.updatedAt.toISOString() }} />;
}
