"use client";

/**
 * The Capture content button, and a line per workshop captured before that
 * opens its changes. While any is waiting or capturing the page refreshes
 * itself, so its spinner turns into "Ready for review" on its own.
 */

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { ScanSearch } from "lucide-react";
import { Pager } from "@/components/data-table";
import { Button } from "@/components/ui/button";
import type { CaptureSummary } from "@/lib/contribute/captures";
import { riseChild, staggerParent } from "@/lib/motion";
import type { Page } from "@/lib/paging";
import { cn } from "@/lib/utils";
import { CaptureState } from "../../capture-state";
import { CaptureDialog } from "./capture-dialog";

const REFRESH_MS = 5_000;

export function CaptureView({ page }: { page: Page<CaptureSummary> }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const working = page.rows.some((c) => c.status === "queued" || c.status === "capturing");

  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [working, router]);

  // One capture sits plainly; two or more share a card.
  const boxed = page.rows.length > 1;

  return (
    <motion.div variants={staggerParent(0.05)} initial="hidden" animate="show" className="space-y-6">
      <motion.div variants={riseChild}>
        <Button variant="brand" onClick={() => setOpen(true)}>
          <ScanSearch />
          Capture content
        </Button>
      </motion.div>

      {page.rows.length > 0 && (
        <motion.div variants={riseChild} className={cn(boxed && "divide-y overflow-hidden rounded-2xl border bg-card shadow-sm")}>
          {page.rows.map((c) => (
            <Link
              key={c.id}
              href={`/contribute/${c.id}`}
              className={cn(
                "group flex items-center justify-between gap-4 py-2.5 transition-colors",
                boxed ? "px-5 hover:bg-muted/30" : "px-0",
              )}
            >
              <span className="min-w-0 truncate text-sm font-medium group-hover:underline">{c.workshopName}</span>
              <CaptureState status={c.status} error={c.error} className="max-w-[60%] shrink-0 text-right" />
            </Link>
          ))}
          <div className="empty:hidden">
            <Pager page={page} noun="captures" />
          </div>
        </motion.div>
      )}

      <CaptureDialog open={open} onOpenChange={setOpen} onCaptured={() => router.refresh()} />
    </motion.div>
  );
}
