/** The Slack tab: its sub-tabs above whichever page is open. */

import { SlackSubTabs } from "./slack-tabs";

export default function SlackLayout({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <SlackSubTabs />
      {children}
    </div>
  );
}
