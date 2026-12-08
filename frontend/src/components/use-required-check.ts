"use client";

/**
 * The house behaviour for a form whose Save / OK / Create button is always
 * clickable. The button is never greyed out for a missing field; clicking it
 * with something required missing does not submit. It marks each missing field
 * red (and any tab that holds one) and shakes them once, so the person sees
 * what is left. Ids are whatever the form chooses, usually the field's own id.
 *
 *   const missing = new Set<string>();
 *   if (!name.trim()) missing.add("name");
 *   const check = useRequiredCheck(missing);
 *   <form onSubmit={check.submit(save)}>
 *     <FloatingField id="name" required {...check.flag("name")} wrapperClassName={check.shake("name")} />
 *     <Button type="submit">Save</Button>
 *
 * A tab strip marks a tab with `check.tab(bad)` where `bad` is whether any
 * field on that tab is missing. A save wired to `onClick` rather than a form
 * calls `check.run(save)`. `event-dialog.tsx` is the shape to copy.
 */

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { cn } from "@/lib/utils";

export function useRequiredCheck(missing: ReadonlySet<string>) {
  /** A click found something missing: fields now show red until they are filled. */
  const [tried, setTried] = useState(false);
  /** The shake plays once per refused click. */
  const [shaking, setShaking] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const refuse = useCallback(() => {
    setTried(true);
    setShaking(false);
    // A frame later, so a second refused click restarts the animation.
    requestAnimationFrame(() => setShaking(true));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setShaking(false), 600);
  }, []);

  /** Props for a field: red once a click has found it missing. */
  const flag = (id: string) => ({ "aria-invalid": tried && missing.has(id) ? (true as const) : undefined });
  /** A `wrapperClassName` (or `className`) that shakes the field on the click that found it missing. */
  const shake = (id: string) => (shaking && tried && missing.has(id) ? "shake" : undefined);
  /** Classes for a tab or section header holding fields that may be missing. */
  const tab = (bad: boolean) => cn(tried && bad && "text-destructive hover:text-destructive", shaking && tried && bad && "shake");

  /** Run `go` if nothing is missing, else refuse the click. */
  const run = (go: () => void | Promise<void>) => {
    if (missing.size > 0) refuse();
    else void go();
  };
  /** A form's `onSubmit`. */
  const submit = (go: () => void | Promise<void>) => (e?: FormEvent) => {
    e?.preventDefault();
    run(go);
  };
  /** Forget the refusal, e.g. when a dialog reopens on a fresh draft. */
  const reset = useCallback(() => {
    setTried(false);
    setShaking(false);
  }, []);

  return { tried, flag, shake, tab, run, submit, refuse, reset };
}
