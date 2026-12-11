/** The Extra Engineer Contacts. */

import { ChannelContactsPage } from "../contacts-page";

export default function ExtraEngineerContactsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <ChannelContactsPage kind="se" searchParams={searchParams} />;
}
