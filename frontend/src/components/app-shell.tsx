/** The chrome around every page, signed in or not. */

import { cookies } from "next/headers";
import type { Session } from "next-auth";
import { signOut } from "@/auth";
import { AmbientBackdrop } from "@/components/ambient-backdrop";
import { FavoriteTabsProvider } from "@/components/favorite-tabs";
import { LightningBugs } from "@/components/lightning-bugs";
import { NavigationPending } from "@/components/navigation-pending";
import { AppSidebar } from "@/components/app-sidebar";
import { SiteHeader } from "@/components/site-header";
import { TourProvider } from "@/components/tour/tour-provider";
import { buildInfo } from "@/lib/build-info";
import { hiddenPageHrefs } from "@/lib/hidden-pages";
import { SIDEBAR_COOKIE, parseSidebarState } from "@/lib/sidebar";
import { getUserPreferences } from "@/lib/user-preferences";
import { cn } from "@/lib/utils";

export async function AppShell({
  session,
  scroll = "pane",
  children,
}: {
  session: Session | null;
  scroll?: "pane" | "document";
  children: React.ReactNode;
}) {
  const user = session?.user;

  if (!user) {
    return (
      <div className="relative min-h-screen">
        <AmbientBackdrop className="fixed inset-0 -z-10" />

        <SiteHeader session={session} />

        <main className="relative mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-10">{children}</main>
      </div>
    );
  }

  const [{ themePreference, favoriteTabs, lightningBugMode }, hiddenPages] = await Promise.all([getUserPreferences(), hiddenPageHrefs()]);
  const collapsed = parseSidebarState((await cookies()).get(SIDEBAR_COOKIE)?.value) === "collapsed";

  const pane = scroll === "pane";

  return (
    <div className={cn("relative flex min-h-screen flex-col", pane && "lg:h-screen lg:min-h-0 lg:overflow-hidden")}>
      <AmbientBackdrop className="fixed inset-0 -z-10" />
      {lightningBugMode && <LightningBugs />}

      <TourProvider autoPlay={!session.impersonator}>
        <SiteHeader session={session} width="max-w-none" sidebar />

        <FavoriteTabsProvider initial={favoriteTabs}>
          <div className="flex min-h-0 flex-1">
            <AppSidebar
              name={user.name ?? null}
              email={user.email ?? ""}
              image={user.image ?? null}
              access={user.access}
              hiddenPages={[...hiddenPages]}
              initialTheme={themePreference}
              build={buildInfo()}
              impersonator={session.impersonator ?? null}
              defaultCollapsed={collapsed}
              sticky={!pane}
              signOutAction={async () => {
                "use server";
                await signOut({ redirectTo: "/" });
              }}
            />

            <main className={cn("@container relative min-w-0 flex-1", pane && "lg:overflow-y-auto")}>
              <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-10">
                <NavigationPending>{children}</NavigationPending>
              </div>
            </main>
          </div>
        </FavoriteTabsProvider>
      </TourProvider>
    </div>
  );
}
