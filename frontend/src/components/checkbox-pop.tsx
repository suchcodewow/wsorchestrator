"use client";

/**
 * Plays the checkbox squish (`.cbx-pop` in globals.css) on the box a person just ticked. One listener for the whole
 * app, so no checkbox has to opt in, and a box that is already ticked when the page loads stays still.
 */

import { useEffect } from "react";

export function CheckboxPop() {
  useEffect(() => {
    const onChange = (e: Event) => {
      const box = e.target;
      if (!(box instanceof HTMLInputElement) || box.type !== "checkbox") return;
      box.classList.remove("cbx-pop");
      if (!box.checked) return;
      // Reading the layout between removing and adding the class restarts the animation on a quick re-tick.
      void box.offsetWidth;
      box.classList.add("cbx-pop");
      box.addEventListener("animationend", () => box.classList.remove("cbx-pop"), { once: true });
    };
    document.addEventListener("change", onChange);
    return () => document.removeEventListener("change", onChange);
  }, []);

  return null;
}
