/** The tabs across the top of a capture: the Harness org, then each cloud it has changes for. */

import { Boxes, Cloud, type LucideIcon } from "lucide-react";
import { CAPTURE_SOURCES, CAPTURE_SOURCE_LABELS, type CaptureSource } from "@/db/schema";

export type CaptureTab = { href: string; label: string; Icon: LucideIcon; count: number; source: CaptureSource };

export function captureTabs(id: string, counts: Record<CaptureSource, number>): CaptureTab[] {
  return CAPTURE_SOURCES.filter((s) => s === "harness" || counts[s] > 0).map((source) => ({
    href: `/contribute/${id}/${source}`,
    label: CAPTURE_SOURCE_LABELS[source],
    Icon: source === "harness" ? Boxes : Cloud,
    count: counts[source],
    source,
  }));
}
