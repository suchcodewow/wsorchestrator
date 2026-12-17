"use client";

/**
 * The application's dropdown. Props match a native `<select>` (`value`, `onChange`, `<option>` and `<optgroup>` children, `disabled`,
 * `className`) so it drops in; the list is a themed menu that opens directly under the trigger at its width. Never use a native `<select>`.
 */

import * as React from "react";
import { ChevronDown } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { INLINE_SELECT } from "@/components/ui/inline-select";
import { cn } from "@/lib/utils";

type Entry = { kind: "option"; value: string; label: React.ReactNode; disabled: boolean } | { kind: "group"; label: string };

function textOf(node: React.ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (React.isValidElement(node)) return textOf((node.props as { children?: React.ReactNode }).children);
  return "";
}

/** Flatten `<option>`, `<optgroup>` and fragments (and arrays from `.map`) into one list. */
function collect(children: React.ReactNode, out: Entry[]) {
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    const p = child.props as { value?: string | number; children?: React.ReactNode; disabled?: boolean; label?: string };
    if (child.type === React.Fragment) collect(p.children, out);
    else if (child.type === "optgroup") {
      out.push({ kind: "group", label: p.label ?? "" });
      collect(p.children, out);
    } else if (child.type === "option") {
      out.push({ kind: "option", value: String(p.value ?? textOf(p.children)), label: p.children, disabled: !!p.disabled });
    }
  });
}

type SelectProps = Omit<React.ComponentProps<"button">, "value" | "onChange" | "type" | "children"> & {
  value?: string | number | readonly string[];
  onChange?: (event: { target: { value: string } }) => void;
  children?: React.ReactNode;
  required?: boolean;
  /** The down arrow; off where the trigger is drawn as something else, such as a plus button. */
  caret?: boolean;
  /** Shown on the trigger while no option is chosen, without being an option in the list. */
  placeholder?: React.ReactNode;
};

export function Select({ value, onChange, children, className, disabled, required, caret = true, placeholder, ...props }: SelectProps) {
  const entries: Entry[] = [];
  collect(children, entries);
  const options = entries.filter((e): e is Extract<Entry, { kind: "option" }> => e.kind === "option");
  const current = String(value ?? "");
  const chosen = options.find((o) => o.value === current);
  const shown = chosen ?? (placeholder === undefined ? options[0] : undefined);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-required={required || undefined}
        {...props}
        className={cn(INLINE_SELECT, "flex items-center justify-between gap-2 text-left", className)}
      >
        <span className="truncate">{chosen || placeholder === undefined ? shown?.label : placeholder}</span>
        {caret && <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={2} className="min-w-(--radix-dropdown-menu-trigger-width) max-w-96">
        <DropdownMenuRadioGroup value={current} onValueChange={(v) => onChange?.({ target: { value: v } })}>
          {entries.map((e, i) =>
            e.kind === "group" ? (
              <React.Fragment key={`g${i}`}>
                {i > 0 && <DropdownMenuSeparator />}
                <DropdownMenuLabel className="text-xs text-muted-foreground">{e.label}</DropdownMenuLabel>
              </React.Fragment>
            ) : (
              <DropdownMenuRadioItem key={`${i}:${e.value}`} value={e.value} disabled={e.disabled}>
                {e.label}
              </DropdownMenuRadioItem>
            ),
          )}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
