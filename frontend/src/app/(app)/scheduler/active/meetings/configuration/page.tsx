/** The Meetings tab's Configuration: the active bootcamp's switches, its classes' meetings, Preview and Sync now. */

import { bootcampMeetingsSettings } from "@/lib/scheduler/bootcamp-meetings";
import { BootcampMeetingsView } from "../meetings-view";
import { activeTabGate } from "../../gate";

export const dynamic = "force-dynamic";

export default async function MeetingsConfigurationPage() {
  await activeTabGate("/scheduler/active/meetings");
  const settings = await bootcampMeetingsSettings();
  if (!settings) return <p className="text-sm text-muted-foreground">No bootcamp is active in the Scheduler.</p>;
  return <BootcampMeetingsView settings={settings} />;
}
