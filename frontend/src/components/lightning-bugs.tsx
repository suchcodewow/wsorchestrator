"use client";

/**
 * Lightning bug mode: dots that drift behind the app, each swelling and fading on its own beat, with a faint thread
 * between near neighbours. It reads the `dark` class on <html> each frame, so a theme change repaints it at once: warm
 * glows on additive blending in dark, deeper ink-like dots in light.
 *
 * Kept cheap on purpose: each dot is one drawImage of a sprite made once per theme (no gradient per dot per frame),
 * the frame rate is capped, the pixel ratio is 1, and nothing is drawn while the tab is hidden.
 */

import { useEffect, useRef } from "react";
import { DARK_CLASS } from "@/lib/theme";

const COUNT = 60;
const LINK_DISTANCE = 130;
const FRAME_MS = 1000 / 30;
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
const SPRITE = 64;

type Palette = { rgb: string; glow: boolean; dotAlpha: number; linkAlpha: number };

const DARK: Palette = { rgb: "214, 232, 96", glow: true, dotAlpha: 0.9, linkAlpha: 0.1 };
const LIGHT: Palette = { rgb: "52, 120, 70", glow: false, dotAlpha: 0.32, linkAlpha: 0.07 };

type Bug = { x: number; y: number; vx: number; vy: number; r: number; phase: number; speed: number };

function seed(width: number, height: number): Bug[] {
  return Array.from({ length: COUNT }, () => {
    const angle = Math.random() * Math.PI * 2;
    const drift = Math.random() * 0.09 + 0.025;
    return {
      x: Math.random() * width,
      y: Math.random() * height,
      vx: Math.cos(angle) * drift,
      vy: Math.sin(angle) * drift,
      r: Math.random() * 2 + 1.2,
      phase: Math.random() * Math.PI * 2,
      speed: Math.random() * 0.012 + 0.006,
    };
  });
}

/** One dot with its halo (dark) or a plain dot (light), drawn once and stamped for every bug. */
function makeSprite(palette: Palette): HTMLCanvasElement {
  const sprite = document.createElement("canvas");
  sprite.width = sprite.height = SPRITE;
  const c = sprite.getContext("2d")!;
  const mid = SPRITE / 2;
  const fade = c.createRadialGradient(mid, mid, 0, mid, mid, mid);
  if (palette.glow) {
    fade.addColorStop(0, `rgba(${palette.rgb}, 1)`);
    fade.addColorStop(0.12, `rgba(${palette.rgb}, 0.9)`);
    fade.addColorStop(0.2, `rgba(${palette.rgb}, 0.28)`);
    fade.addColorStop(1, `rgba(${palette.rgb}, 0)`);
  } else {
    fade.addColorStop(0, `rgba(${palette.rgb}, 1)`);
    fade.addColorStop(0.16, `rgba(${palette.rgb}, 1)`);
    fade.addColorStop(0.2, `rgba(${palette.rgb}, 0)`);
  }
  c.fillStyle = fade;
  c.fillRect(0, 0, SPRITE, SPRITE);
  return sprite;
}

export function LightningBugs() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const still = window.matchMedia(REDUCED_MOTION).matches;
    const sprites = new Map<Palette, HTMLCanvasElement>();
    let bugs: Bug[] = [];
    let frame = 0;
    let last = 0;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;

    function size() {
      canvas!.width = window.innerWidth;
      canvas!.height = window.innerHeight;
    }

    function draw() {
      const w = canvas!.width;
      const h = canvas!.height;
      const palette = document.documentElement.classList.contains(DARK_CLASS) ? DARK : LIGHT;
      let sprite = sprites.get(palette);
      if (!sprite) {
        sprite = makeSprite(palette);
        sprites.set(palette, sprite);
      }
      ctx!.clearRect(0, 0, w, h);
      ctx!.globalCompositeOperation = palette.glow ? "lighter" : "source-over";
      ctx!.lineWidth = 0.6;

      for (let i = 0; i < bugs.length; i++) {
        const b = bugs[i];
        if (!still) {
          b.x += b.vx;
          b.y += b.vy;
          b.phase += b.speed;
        }
        if (b.x < 0) b.x = w;
        else if (b.x > w) b.x = 0;
        if (b.y < 0) b.y = h;
        else if (b.y > h) b.y = 0;

        // Each one swells and dims on its own beat, between a quarter and full brightness.
        const glow = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(b.phase));
        const span = b.r * (0.8 + 0.4 * glow) * (palette.glow ? 14 : 6.25);
        ctx!.globalAlpha = glow * palette.dotAlpha;
        ctx!.drawImage(sprite, b.x - span / 2, b.y - span / 2, span, span);

        for (let j = i + 1; j < bugs.length; j++) {
          const o = bugs[j];
          const dx = b.x - o.x;
          const dy = b.y - o.y;
          const sq = dx * dx + dy * dy;
          if (sq >= LINK_DISTANCE * LINK_DISTANCE) continue;
          ctx!.globalAlpha = (1 - Math.sqrt(sq) / LINK_DISTANCE) * palette.linkAlpha;
          ctx!.strokeStyle = `rgb(${palette.rgb})`;
          ctx!.beginPath();
          ctx!.moveTo(b.x, b.y);
          ctx!.lineTo(o.x, o.y);
          ctx!.stroke();
        }
      }
      ctx!.globalAlpha = 1;
    }

    function tick(now: number) {
      frame = requestAnimationFrame(tick);
      if (document.hidden || now - last < FRAME_MS) return;
      last = now;
      draw();
    }

    function start() {
      size();
      bugs = seed(canvas!.width, canvas!.height);
      cancelAnimationFrame(frame);
      draw();
      if (!still) frame = requestAnimationFrame(tick);
    }

    const onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(start, 200);
    };
    // A person who asked for less motion gets one still frame, redrawn when the theme flips.
    const themeWatch = new MutationObserver(() => still && draw());

    start();
    window.addEventListener("resize", onResize);
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(resizeTimer);
      window.removeEventListener("resize", onResize);
      themeWatch.disconnect();
    };
  }, []);

  return <canvas ref={ref} aria-hidden className="pointer-events-none fixed inset-0 -z-10 h-full w-full" />;
}
