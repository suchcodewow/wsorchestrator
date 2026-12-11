"use client";

/**
 * Lightning bug mode: dots that drift behind the app, each swelling and fading on its own beat, with a faint thread
 * between near neighbours and a nudge away from the pointer. It reads the `dark` class on <html> every frame, so a
 * theme change repaints it at once: warm glows on additive blending in dark, deeper ink-like dots in light.
 */

import { useEffect, useRef } from "react";
import { DARK_CLASS } from "@/lib/theme";

const COUNT = 90;
const LINK_DISTANCE = 140;
const POINTER_RADIUS = 160;
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

type Palette = { dot: string; link: string; glow: boolean; dotAlpha: number; linkAlpha: number };

const DARK: Palette = { dot: "214, 232, 96", link: "214, 232, 96", glow: true, dotAlpha: 0.75, linkAlpha: 0.1 };
const LIGHT: Palette = { dot: "52, 120, 70", link: "52, 120, 70", glow: false, dotAlpha: 0.32, linkAlpha: 0.07 };

type Bug = { x: number; y: number; vx: number; vy: number; r: number; phase: number; speed: number; ox: number; oy: number };

function seed(width: number, height: number): Bug[] {
  return Array.from({ length: COUNT }, () => {
    const angle = Math.random() * Math.PI * 2;
    const drift = Math.random() * 0.18 + 0.05;
    return {
      x: Math.random() * width,
      y: Math.random() * height,
      vx: Math.cos(angle) * drift,
      vy: Math.sin(angle) * drift,
      r: Math.random() * 2 + 1.2,
      phase: Math.random() * Math.PI * 2,
      speed: Math.random() * 0.012 + 0.006,
      ox: 0,
      oy: 0,
    };
  });
}

export function LightningBugs() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    const still = window.matchMedia(REDUCED_MOTION).matches;
    const pointer = { x: -1000, y: -1000 };
    let bugs: Bug[] = [];
    let frame = 0;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;

    function size() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas!.width = window.innerWidth * dpr;
      canvas!.height = window.innerHeight * dpr;
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function draw() {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const palette = document.documentElement.classList.contains(DARK_CLASS) ? DARK : LIGHT;
      ctx!.clearRect(0, 0, w, h);
      ctx!.globalCompositeOperation = palette.glow ? "lighter" : "source-over";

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

        const dx = b.x - pointer.x;
        const dy = b.y - pointer.y;
        const d = Math.hypot(dx, dy);
        if (d < POINTER_RADIUS && d > 0) {
          const push = (1 - d / POINTER_RADIUS) * 18;
          b.ox += (dx / d) * push - b.ox * 0.08;
          b.oy += (dy / d) * push - b.oy * 0.08;
        } else {
          b.ox *= 0.94;
          b.oy *= 0.94;
        }

        const x = b.x + b.ox;
        const y = b.y + b.oy;
        // Each one swells and dims on its own beat, between a quarter and full brightness.
        const glow = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(b.phase));
        const radius = b.r * (0.8 + 0.4 * glow);

        if (palette.glow) {
          const halo = ctx!.createRadialGradient(x, y, 0, x, y, radius * 7);
          halo.addColorStop(0, `rgba(${palette.dot}, ${0.35 * glow})`);
          halo.addColorStop(1, `rgba(${palette.dot}, 0)`);
          ctx!.fillStyle = halo;
          ctx!.beginPath();
          ctx!.arc(x, y, radius * 7, 0, Math.PI * 2);
          ctx!.fill();
        }
        ctx!.fillStyle = `rgba(${palette.dot}, ${palette.dotAlpha * glow})`;
        ctx!.beginPath();
        ctx!.arc(x, y, radius, 0, Math.PI * 2);
        ctx!.fill();

        for (let j = i + 1; j < bugs.length; j++) {
          const o = bugs[j];
          const gap = Math.hypot(x - (o.x + o.ox), y - (o.y + o.oy));
          if (gap >= LINK_DISTANCE) continue;
          ctx!.strokeStyle = `rgba(${palette.link}, ${(1 - gap / LINK_DISTANCE) * palette.linkAlpha})`;
          ctx!.lineWidth = 0.6;
          ctx!.beginPath();
          ctx!.moveTo(x, y);
          ctx!.lineTo(o.x + o.ox, o.y + o.oy);
          ctx!.stroke();
        }
      }
      if (!still) frame = requestAnimationFrame(draw);
    }

    function start() {
      size();
      bugs = seed(window.innerWidth, window.innerHeight);
      cancelAnimationFrame(frame);
      draw();
    }

    const onMove = (e: PointerEvent) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
    };
    const onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(start, 200);
    };
    // A person who asked for less motion gets one still frame, redrawn when the theme flips.
    const themeWatch = new MutationObserver(() => still && draw());

    start();
    window.addEventListener("pointermove", onMove);
    window.addEventListener("resize", onResize);
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(resizeTimer);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("resize", onResize);
      themeWatch.disconnect();
    };
  }, []);

  return <canvas ref={ref} aria-hidden className="pointer-events-none fixed inset-0 -z-10 h-full w-full" />;
}
