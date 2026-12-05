/** The multi-line counterpart of the input primitive. */

import * as React from "react";
import { cn } from "@/lib/utils";

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "flex min-h-20 w-full rounded-t-md bg-field px-3 py-2 text-sm shadow-[inset_0_-1px_0_var(--muted-foreground)] transition-shadow placeholder:text-muted-foreground focus-visible:shadow-[inset_0_-2px_0_var(--brand)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
