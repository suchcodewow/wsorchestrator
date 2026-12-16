"use client";

/** A capture's tabs, and while the runner is still capturing it a refresh every few seconds so its changes arrive on their own. */

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { TabNav } from "@/components/tab-nav";
import type { CaptureSource } from "@/db/schema";
import { captureTabs } from "./tabs";

const REFRESH_MS = 5_000;

export function CaptureTabs({ id, counts, working }: { id: string; counts: Record<CaptureSource, number>; working: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [working, router]);
  return <TabNav tabs={captureTabs(id, counts)} label="Capture" />;
}
