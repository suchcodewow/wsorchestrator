/** The layout for Contribute's tabs: capturing workshops, and the content kept from them. */

import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { auth, signInPath } from "@/auth";
import { canUseWorkshops } from "@/lib/roles";
import { ContributeTabs } from "./contribute-tabs";

export const metadata: Metadata = { title: "Contribute" };

export default async function ContributeLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user) redirect(await signInPath());
  if (!canUseWorkshops(session.user.access)) notFound();

  return (
    <div className="space-y-8">
      <h1 className="text-3xl font-medium tracking-tight">Contribute</h1>

      <ContributeTabs />

      {children}
    </div>
  );
}
