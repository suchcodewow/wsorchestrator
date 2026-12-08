/** The sign-in page. */

import { redirect } from "next/navigation";
import { Activity, AlertTriangle, ArrowRight, CalendarDays, FlaskConical } from "lucide-react";
import { auth, googleHostedDomain, signIn } from "@/auth";
import { Button } from "@/components/ui/button";
import { returnPath } from "@/lib/request-path";
import { AmbientBackdrop } from "@/components/ambient-backdrop";
import { BrandMark } from "@/components/brand-mark";
import { FloatingField } from "@/components/ui/floating-field";
import { guestMailReady } from "@/lib/guest-sign-in";
import { FramedSignIn } from "./framed-sign-in";
import { SignInHero } from "./signin-hero";

const CAPABILITIES = [
  { Icon: CalendarDays, text: "Plan workshops and bootcamps" },
  { Icon: Activity, text: "Follow every workshop as it runs" },
  { Icon: FlaskConical, text: "Record how everyone scored" },
];

function errorMessage(error: string | undefined): string | null {
  if (!error) return null;
  switch (error) {
    case "AccessDenied":
      return "That account isn't allowed to sign in — use your organization's account instead.";
    case "OAuthAccountNotLinked":
      return "That address already signed in with a different provider.";
    case "Verification":
      return "That sign-in link has expired or was already used.";
    default:
      return "Sign-in isn't working right now — tell an administrator if it continues.";
  }
}

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ callbackUrl?: string; error?: string }> }) {
  const params = await searchParams;
  const target = returnPath(params.callbackUrl) ?? "/workshops";
  const problem = errorMessage(params.error);
  const guestLinks = await guestMailReady();

  const session = await auth();
  if (session) redirect(target);

  return (
    <main className="relative grid min-h-screen place-items-center overflow-hidden p-6">
      <AmbientBackdrop className="absolute inset-0" />

      <SignInHero>
        <div data-anim-card className="relative w-full max-w-sm rounded-2xl border bg-card/90 p-8 shadow-xl backdrop-blur-xl">
          <div data-anim className="flex items-center gap-2.5">
            <BrandMark />
            <span className="font-medium tracking-tight">Harness Events</span>
          </div>

          <h1 data-anim className="mt-7 text-3xl font-medium tracking-tight text-balance">
            Event Planning, Management, and Scoring.
          </h1>

          <p data-anim className="mt-3 text-sm leading-relaxed text-muted-foreground">
            Workshops and challenges arrive with their labs and clouds ready, and bootcamps run on schedule across your facilities.
          </p>

          <ul data-anim className="mt-7 space-y-3">
            {CAPABILITIES.map(({ Icon, text }) => (
              <li key={text} className="flex items-center gap-3 text-sm">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-brand/10 text-brand ring-1 ring-brand/15">
                  <Icon className="size-3.5" />
                </span>
                <span className="text-muted-foreground">{text}</span>
              </li>
            ))}
          </ul>

          {problem && (
            <div
              data-anim
              role="alert"
              className="mt-7 flex gap-2.5 rounded-lg border border-destructive/25 bg-destructive/10 p-3 text-sm leading-relaxed text-foreground"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
              <span>{problem}</span>
            </div>
          )}

          <FramedSignIn target={target} className={problem ? "mt-5" : "mt-8"}>
            <form
              data-anim
              className={problem ? "mt-5" : "mt-8"}
              action={async () => {
                "use server";
                const hd = await googleHostedDomain();
                await signIn("google", { redirectTo: target }, hd ? { hd } : undefined);
              }}
            >
              <Button type="submit" variant="brand" size="lg" className="group w-full">
                Continue with Google
                <ArrowRight className="transition-transform duration-200 group-hover:translate-x-0.5" />
              </Button>
            </form>
          </FramedSignIn>

          <p data-anim className="mt-4 text-center text-xs text-muted-foreground">
            Organizers sign in with their Workspace account.
          </p>

          {guestLinks && (
            <form
              data-anim
              className="mt-6 space-y-3 border-t pt-5"
              action={async (data: FormData) => {
                "use server";
                const email = String(data.get("email") ?? "").trim();
                if (!email) return;
                await signIn("guest-link", { email, redirectTo: target });
              }}
            >
              <FloatingField id="guest-email" name="email" type="email" label="Event guest email" autoComplete="email" required />
              <Button type="submit" variant="outline" size="lg" className="w-full">
                Email me a sign-in link
              </Button>
            </form>
          )}
        </div>
      </SignInHero>
    </main>
  );
}
