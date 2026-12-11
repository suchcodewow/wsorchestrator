/** Additional Channel Contacts: its sub-tabs above whichever list is open. */

import { ContactSubTabs } from "./contact-tabs";

export default function ChannelContactsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <ContactSubTabs />
      {children}
    </div>
  );
}
