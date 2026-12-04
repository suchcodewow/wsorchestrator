import { redirect } from "next/navigation";
import { responseTabs } from "../tabs";

export default async function EventResponsesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(responseTabs(id)[0]!.href);
}
