/** The Enabled Pages tab: a switch for each sidebar page, shown or hidden for everyone. */

import { listPageToggles } from "@/lib/hidden-pages";
import { EnabledPagesView } from "./enabled-pages-view";

export default async function EnabledPagesPage() {
  return <EnabledPagesView pages={await listPageToggles()} />;
}
