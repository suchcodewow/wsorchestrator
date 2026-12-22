/** Where a capture stands, as its card and its page show it: a spinner while the runner works, then ready or the error. */

import { Loader2 } from "lucide-react";
import type { CaptureStatus } from "@/db/schema";
import { cn } from "@/lib/utils";

export const CAPTURE_STATE_LABELS: Record<CaptureStatus, string> = {
  queued: "Waiting to capture",
  capturing: "Capturing... will DM you when done",
  ready: "Ready for review",
  failed: "Capture failed",
};

export function CaptureState({ status, error, className }: { status: CaptureStatus; error: string | null; className?: string }) {
  if (status === "queued" || status === "capturing") {
    return (
      <span className={cn("inline-flex items-center gap-1.5 text-xs text-muted-foreground", className)}>
        <Loader2 className="size-3.5 animate-spin" />
        {CAPTURE_STATE_LABELS[status]}
      </span>
    );
  }
  if (status === "failed") {
    return <span className={cn("line-clamp-2 text-xs text-destructive", className)}>{error ?? CAPTURE_STATE_LABELS.failed}</span>;
  }
  return <span className={cn("text-xs font-medium text-brand", className)}>{CAPTURE_STATE_LABELS.ready}</span>;
}
