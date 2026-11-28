/**
 * An event's RSVP for whoever is signed in and on its roster, employee or
 * guest, with the answers they last saved. Anyone else is told it is not for
 * them. It sits outside the app's sidebar, like /intake, since a guest uses
 * nothing else.
 */

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { myRsvp } from "@/lib/events/rsvp";
import { isUuid } from "@/lib/utils";
import { IntakeNotice as Notice, IntakeShell } from "../../intake/intake-shell";
import { RsvpFiller } from "./rsvp-form";

export const metadata: Metadata = {
  title: "RSVP",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function RsvpPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  const { id } = await params;
  const mine = isUuid(id) && session.user.email ? await myRsvp(id, session.user.email) : null;

  return (
    <IntakeShell session={session}>
      {mine ? (
        <RsvpFiller rsvp={{ ...mine, submittedAt: mine.submittedAt?.toISOString() ?? null }} />
      ) : (
        <Notice heading="This RSVP is not for you">
          It is for the people on the event&apos;s list, and {session.user.email ?? "this account"} is not on it.
        </Notice>
      )}
    </IntakeShell>
  );
}
