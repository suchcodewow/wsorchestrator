/** The Extra Bootcamp Contacts. */

import { ChannelContactsPage } from "../contacts-page";

export default function ExtraBootcampContactsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <ChannelContactsPage kind="sales" searchParams={searchParams} />;
}
