/** The input primitive: the filled field of `FloatingField`, for places a floating label does not fit (a search box, a cell, an inline edit). */

import * as React from "react";
import { cn } from "@/lib/utils";

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "flex h-9 w-full rounded-t-md bg-field px-3 py-1 text-sm shadow-[inset_0_-1px_0_var(--muted-foreground)] transition-shadow placeholder:text-muted-foreground focus-visible:shadow-[inset_0_-2px_0_var(--brand)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
