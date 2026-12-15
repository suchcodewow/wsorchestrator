/**
 * An event's Leader Choice for whoever is signed in and a leader on one of its
 * tracks: their org chart from them down, to choose how each person attends.
 * Anyone else is told it is not for them. It sits outside the app's sidebar,
 * like /rsvp, since being a leader opens nothing else of the event.
 */

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { AmbientBackdrop } from "@/components/ambient-backdrop";
import { SiteHeader } from "@/components/site-header";
import { actingLeader, leaderOrg, leaderSummary } from "@/lib/events/leader-choice";
import { isUuid } from "@/lib/utils";
import { IntakeNotice as Notice } from "../../intake/intake-shell";
import { LeaderChoiceView } from "./leader-choice-view";

export const metadata: Metadata = {
  title: "Leader Choice",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const SHELL = "max-w-5xl";

export default async function LeaderChoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  const { id } = await params;
  const email = session.user.email;
  const as = (await searchParams).as;
  // Event staff with Edit open a leader's page with ?as=, to choose for them.
  const leader = isUuid(id)
    ? await actingLeader({ access: session.user.access, email: email ?? null }, id, typeof as === "string" ? as : null)
    : null;
  const summary = leader ? await leaderSummary(id, leader) : null;
  const org = summary ? await leaderOrg(id, summary.leader.email, summary.leader.email, true, 1) : null;

  return (
    <div className="relative min-h-screen">
      <AmbientBackdrop className="fixed inset-0 -z-10" />
      <SiteHeader session={session} width={SHELL} />
      <main className={`relative mx-auto ${SHELL} px-3 py-6 sm:px-6 sm:py-10`}>
        {summary && org?.ok ? (
          <LeaderChoiceView
            summary={summary}
            initial={org.page}
            onBehalfOf={leader !== email?.toLowerCase() ? summary.leader.fullName : null}
          />
        ) : (
          <Notice heading="This page is not for you">
            It is for the leaders who choose how their org attends this event, and {email ?? "this account"} is not one of them.
          </Notice>
        )}
      </main>
    </div>
  );
}
