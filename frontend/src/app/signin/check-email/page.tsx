/** Where Auth.js sends someone after they ask for a sign-in link. It reads the same whether or not a link was sent. */

import Link from "next/link";
import { MailCheck } from "lucide-react";
import { AmbientBackdrop } from "@/components/ambient-backdrop";
import { GUEST_LINK_MAX_AGE_SECONDS } from "@/lib/guest-sign-in";

export default function CheckEmailPage() {
  return (
    <main className="relative grid min-h-screen place-items-center overflow-hidden p-6">
      <AmbientBackdrop className="absolute inset-0" />
      <div className="relative w-full max-w-sm rounded-2xl border bg-card/90 p-8 shadow-xl backdrop-blur-xl">
        <MailCheck className="size-6 text-brand" />
        <h1 className="mt-4 text-2xl font-medium tracking-tight">Check your email</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          If that address is on an event, a sign-in link is on its way. It works once and lasts {GUEST_LINK_MAX_AGE_SECONDS / 60} minutes.
        </p>
        <Link href="/signin" className="mt-6 inline-block text-sm text-brand hover:underline">
          Back to sign in
        </Link>
      </div>
    </main>
  );
}
