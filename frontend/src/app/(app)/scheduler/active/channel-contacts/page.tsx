/** Additional Channel Contacts opens on its first list. */

import { redirect } from "next/navigation";
import { activeTabGate } from "../gate";

export default async function ChannelContactsPage() {
  await activeTabGate("/scheduler/active/channel-contacts");
  redirect("/scheduler/active/channel-contacts/bootcamp");
}
