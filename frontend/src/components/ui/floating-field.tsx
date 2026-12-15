/** Filled fields whose label sits inside them and floats up on focus or once they hold a value. */

import * as React from "react";
import { Select } from "@/components/ui/select";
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
      <label htmlFor={id}>
        {label}
        {props.required && <span aria-hidden> *</span>}
      </label>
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

/** A dropdown in the same filled field; its label always sits raised, as a select always shows a value. */
function FloatingSelect({
  id,
  label,
  className,
  wrapperClassName,
  children,
  ...props
}: React.ComponentProps<typeof Select> & { id: string; label: string; wrapperClassName?: string }) {
  return (
    <div className={cn("float-field", wrapperClassName)}>
      <Select
        id={id}
        data-float-trigger
        className={cn("h-12 rounded-none bg-transparent px-4 pb-1.5 pt-5 text-base shadow-none focus-visible:shadow-none", className)}
        {...props}
      >
        {children}
      </Select>
      <label htmlFor={id}>
        {label}
        {props.required && <span aria-hidden> *</span>}
      </label>
    </div>
  );
}

export { FloatingField, FloatingSelect, FloatingTextarea };
