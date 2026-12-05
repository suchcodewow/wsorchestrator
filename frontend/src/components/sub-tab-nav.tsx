"use client";

/** A row of plain tabs inside a page: a pill track with the current one raised. No icons, never a favorite. */

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export type SubTabItem = { href: string; label: string };

export function SubTabNav({ tabs, label }: { tabs: readonly SubTabItem[]; label: string }) {
  const pathname = usePathname();
  return (
    <nav className="mb-6 inline-flex gap-1 rounded-lg bg-muted p-1" aria-label={label}>
      {tabs.map(({ href, label: text }) => {
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "rounded-md px-4 py-1.5 text-sm font-medium transition-colors",
              active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {text}
          </Link>
        );
      })}
    </nav>
  );
}
