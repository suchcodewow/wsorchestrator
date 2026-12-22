/**
 * An event's Team Details for whoever is signed in, invited to it and with
 * someone reporting to them: their org chart from them down, read-only, with
 * where the roster puts each person on the tracks they are invited to
 * themselves. Anyone else is told it is not for them. Like /leader-choice it
 * sits outside the app's sidebar, since it opens nothing else of the event.
 */

import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { auth, signInPath } from "@/auth";
import { AmbientBackdrop } from "@/components/ambient-backdrop";
import { SiteHeader } from "@/components/site-header";
import { teamOrg, teamSummary } from "@/lib/events/team-details";
import { WELCOME_HREF } from "@/lib/nav";
import { isUuid } from "@/lib/utils";
import { IntakeNotice as Notice } from "../../intake/intake-shell";
import { LeaderChoiceView } from "../../leader-choice/[id]/leader-choice-view";

export const metadata: Metadata = {
  title: "Team Details",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const SHELL = "max-w-5xl";

export default async function TeamDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  const { id } = await params;
  const email = session.user.email;
  const summary = isUuid(id) && email ? await teamSummary(id, email) : null;
  const org = summary ? await teamOrg(summary, summary.leader.email, 1) : null;

  return (
    <div className="relative min-h-screen">
      <AmbientBackdrop className="fixed inset-0 -z-10" />
      <SiteHeader session={session} width={SHELL} />
      <main className={`relative mx-auto ${SHELL} px-3 py-6 sm:px-6 sm:py-10`}>
        <Link href={WELCOME_HREF} className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-3.5" />
          Back to Welcome Page
        </Link>
        {summary && org ? (
          <LeaderChoiceView summary={summary} initial={org} />
        ) : (
          <Notice heading="This page is not for you">
            It is for people leaders invited to this event, and {email ?? "this account"} is not one of them.
          </Notice>
        )}
      </main>
    </div>
  );
}
