/** Sends /scheduler/active to its Schedule tab. */

import { redirect } from "next/navigation";
import { ACTIVE_BOOTCAMP_TABS } from "./tabs";

export default function ActiveBootcampPage() {
  redirect(ACTIVE_BOOTCAMP_TABS[0]!.href);
}
