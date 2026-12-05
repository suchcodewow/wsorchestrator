/** An event's Forms tab: its RSVP, its Survey and its Superlatives. */

import { FormTabs } from "../event-header";

export default async function EventFormsLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <div>
      <FormTabs id={id} />
      {children}
    </div>
  );
}
