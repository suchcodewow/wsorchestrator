/** An event's Forms tab: its RSVP, its Survey and its Superlatives. */

import { TabNav } from "@/components/tab-nav";
import { formTabs } from "../tabs";

export default async function EventFormsLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <div>
      <TabNav tabs={formTabs(id)} label="Forms" />
      {children}
    </div>
  );
}
