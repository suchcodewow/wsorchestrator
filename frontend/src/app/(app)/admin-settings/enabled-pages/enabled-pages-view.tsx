"use client";

/**
 * A switch for each page in the sidebar, grouped as the sidebar groups them.
 * Off takes the page out of everyone's menus; its address still opens.
 */

import { useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { PillSwitch } from "@/components/pill-switch";
import { riseChild, staggerParent } from "@/lib/motion";
import type { PageToggleRow } from "@/lib/hidden-pages";
import { cn } from "@/lib/utils";

const ERRORS: Record<string, string> = {
  not_found: "That page no longer exists — reload the page.",
  forbidden: "Your own role changed — reload the page.",
};

export function EnabledPagesView({ pages }: { pages: PageToggleRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hidden = pages.filter((page) => !page.enabled).length;
  const sections = [...new Set(pages.map((page) => page.section))];
  const inSection = (section: string) => pages.filter((page) => page.section === section);

  async function toggle(page: PageToggleRow, enabled: boolean) {
    setBusy(page.href);
    setError(null);
    try {
      const res = await fetch("/api/settings/enabled-pages", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ href: page.href, enabled }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        setError(ERRORS[body?.error ?? ""] ?? `Could not save (${res.status})`);
        return;
      }
      router.refresh();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-6">
      <motion.div variants={riseChild} className="space-y-1">
        <h2 className="text-xl font-medium tracking-tight">Enabled Pages</h2>
        <p className="text-sm text-muted-foreground">
          {hidden === 0 ? "Every page is shown." : `${hidden} of ${pages.length} pages hidden.`}
        </p>
      </motion.div>

      {error && (
        <motion.p variants={riseChild} role="alert" className="text-sm text-destructive">
          {error}
        </motion.p>
      )}

      {sections.map((section) => (
        <motion.section key={section} variants={riseChild} className="space-y-2">
          <h3 className="text-sm font-medium text-muted-foreground">{section}</h3>
          <div className={cn(inSection(section).length > 1 && "divide-y overflow-hidden rounded-2xl border bg-card shadow-sm")}>
            {inSection(section).map((page) => (
              <div key={page.href} className="flex items-center justify-between gap-4 px-5 py-2.5 text-sm">
                <span className="font-medium">{page.label}</span>
                <PillSwitch
                  label={page.enabled ? "On" : "Off"}
                  title={`${page.enabled ? "Hide" : "Show"} ${page.label} in the sidebar`}
                  on={page.enabled}
                  disabled={busy === page.href}
                  onChange={(next) => toggle(page, next)}
                />
              </div>
            ))}
          </div>
        </motion.section>
      ))}
    </motion.div>
  );
}
