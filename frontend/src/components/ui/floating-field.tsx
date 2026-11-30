/** A filled text field whose label sits inside it and floats up on focus or once it holds a value. */

import * as React from "react";

function FloatingField({
  id,
  label,
  className,
  ...props
}: Omit<React.ComponentProps<"input">, "placeholder"> & { id: string; label: string }) {
  return (
    <div className="float-field">
      {/* A blank placeholder is what lets `:placeholder-shown` tell an empty field from a filled one. */}
      <input id={id} placeholder=" " className={className} {...props} />
      <label htmlFor={id}>{label}</label>
    </div>
  );
}

export { FloatingField };
