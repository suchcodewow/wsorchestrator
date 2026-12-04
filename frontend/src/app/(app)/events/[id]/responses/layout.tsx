/** An event's Responses tab: its RSVP responses and its Survey results. */

import { ResponseTabs } from "../event-header";

export default async function EventResponsesLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <div>
      <ResponseTabs id={id} />
      {children}
    </div>
  );
}
