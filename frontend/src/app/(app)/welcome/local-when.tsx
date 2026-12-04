"use client";

/**
 * A moment as "Dec 6, 2026, 2:00 PM" in the viewer's own time zone. The server
 * cannot know it, so it renders nothing there and fills in once hydrated.
 */

import { useSyncExternalStore } from "react";
import { formatWhen } from "@/lib/format-values";

const subscribeNothing = () => () => {};

export function LocalWhen({ iso }: { iso: string }) {
  const text = useSyncExternalStore(
    subscribeNothing,
    () => formatWhen(iso),
    () => "",
  );
  return <time dateTime={iso}>{text}</time>;
}
