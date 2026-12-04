import { redirect } from "next/navigation";
import { formTabs } from "../tabs";

export default async function EventFormsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(formTabs(id)[0]!.href);
}
