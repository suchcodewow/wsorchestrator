/** The Slack tab opens on its Configuration. */

import { redirect } from "next/navigation";
import { activeTabGate } from "../gate";

export default async function SlackPage() {
  await activeTabGate("/scheduler/active/slack");
  redirect("/scheduler/active/slack/configuration");
}
