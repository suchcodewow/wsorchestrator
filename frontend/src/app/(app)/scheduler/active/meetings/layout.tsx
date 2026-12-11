/** The Meetings tab: its sub-tabs above whichever page is open. */

import { MeetingsSubTabs } from "./meetings-tabs";

export default function MeetingsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <MeetingsSubTabs />
      {children}
    </div>
  );
}
