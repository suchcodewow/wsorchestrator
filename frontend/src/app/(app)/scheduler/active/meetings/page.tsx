/** The Meetings tab opens on its Configuration. */

import { redirect } from "next/navigation";
import { activeTabGate } from "../gate";

export default async function MeetingsPage() {
  await activeTabGate("/scheduler/active/meetings");
  redirect("/scheduler/active/meetings/configuration");
}
