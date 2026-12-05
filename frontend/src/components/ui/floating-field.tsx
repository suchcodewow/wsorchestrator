/** Filled fields whose label sits inside them and floats up on focus or once they hold a value. */

import * as React from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

function FloatingField({
  id,
  label,
  className,
  wrapperClassName,
  ...props
}: Omit<React.ComponentProps<"input">, "placeholder"> & { id: string; label: string; wrapperClassName?: string }) {
  return (
    <div className={cn("float-field", wrapperClassName)}>
      {/* A blank placeholder is what lets `:placeholder-shown` tell an empty field from a filled one. */}
      <input id={id} placeholder=" " className={className} {...props} />
      <label htmlFor={id}>{label}</label>
    </div>
  );
}

/** A multi-line field in the same filled style; its label floats up like the others. */
function FloatingTextarea({
  id,
  label,
  className,
  wrapperClassName,
  ...props
}: Omit<React.ComponentProps<"textarea">, "placeholder"> & { id: string; label: string; wrapperClassName?: string }) {
  return (
    <div className={cn("float-field float-field-multiline", wrapperClassName)}>
      <textarea id={id} placeholder=" " className={className} {...props} />
      <label htmlFor={id}>{label}</label>
    </div>
  );
}

/** A native select in the same filled field; its label always sits raised, as a select always shows a value. */
function FloatingSelect({
  id,
  label,
  className,
  wrapperClassName,
  children,
  ...props
}: React.ComponentProps<"select"> & { id: string; label: string; wrapperClassName?: string }) {
  return (
    <div className={cn("float-field", wrapperClassName)}>
      <select id={id} className={cn("truncate", className)} {...props}>
        {children}
      </select>
      <label htmlFor={id}>{label}</label>
      <ChevronDown className="pointer-events-none absolute right-4 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
    </div>
  );
}

export { FloatingField, FloatingSelect, FloatingTextarea };
