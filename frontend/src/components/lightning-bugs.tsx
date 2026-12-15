"use client";

/**
 * Lightning bug mode: dots that drift behind the app, each swelling and fading on its own beat and wandering at a
 * slightly different, slowly changing speed. Clicking one catches it: it leaves the sky and lands in a jar that slides up
 * from the bottom of the screen and stays until it is clicked, which pops the lid and lets every bug out: each flies around
 * for two to four seconds on a layer above the page, level with the jar, then zooms away and is gone. It reads the `dark` class on <html> each frame, so a theme change repaints it at once: warm
 * glows on additive blending in dark, deeper ink-like dots in light.
 *
 * Kept cheap on purpose: each dot is one drawImage of a sprite made once per theme (no gradient per dot per frame),
 * the frame rate is capped, the pixel ratio is 1, and nothing is drawn while the tab is hidden.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { DARK_CLASS } from "@/lib/theme";

const COUNT = 29;
const FRAME_MS = 1000 / 30;
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
const SPRITE = 64;
const CATCH_RADIUS = 24;
/** Anything a click should still reach: catching a bug never steals a click from a control. */
const INTERACTIVE =
  "a, button, input, select, textarea, label, summary, [role=button], [role=menuitem], [role=tab], [role=link], [contenteditable], [data-radix-popper-content-wrapper]";

type Caught = { id: number; left: number; top: number; delay: number; duration: number; drift: number; path: number[] };

const roam = () => (Math.random() * 2 - 1) * 14;

/** A bug let out of the jar: it flies for `life` ms from `born`, and spends the last `ZOOM_MS` of it speeding away. */
type Freed = Bug & { born: number; life: number };

const ZOOM_MS = 600;

type Palette = { rgb: string; glow: boolean; dotAlpha: number };

const DARK: Palette = { rgb: "214, 232, 96", glow: true, dotAlpha: 0.9 };
const LIGHT: Palette = { rgb: "52, 120, 70", glow: false, dotAlpha: 0.32 };

type Bug = {
  x: number;
  y: number;
  angle: number;
  /** Current pace, easing toward `target`, which is re-rolled at random every so often. */
  pace: number;
  target: number;
  retarget: number;
  r: number;
  phase: number;
  speed: number;
};

const MIN_PACE = 0.06;
const MAX_PACE = 0.4;
const randomPace = () => MIN_PACE + Math.random() * (MAX_PACE - MIN_PACE);

function newBug(x: number, y: number): Bug {
  const pace = randomPace();
  return {
    x,
    y,
    angle: Math.random() * Math.PI * 2,
    pace,
    target: pace,
    retarget: Math.random() * 120,
    r: Math.random() * 2 + 1.2,
    phase: Math.random() * Math.PI * 2,
    speed: Math.random() * 0.012 + 0.006,
  };
}

function seed(width: number, height: number): Bug[] {
  return Array.from({ length: COUNT }, () => newBug(Math.random() * width, Math.random() * height));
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
  const [caught, setCaught] = useState<Caught[]>([]);
  const [jarUp, setJarUp] = useState(false);
  const inBrowser = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const [opening, setOpening] = useState(false);
  const jarRef = useRef<HTMLButtonElement>(null);
  const releaseRef = useRef<(jarred: Caught[]) => void>(() => {});

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    // Made here, not rendered: the portal's target only exists after hydration, later than this effect first runs.
    // Just under the jar and over everything else, so a released bug is seen on top of any panel.
    const top = document.createElement("canvas");
    top.setAttribute("aria-hidden", "true");
    top.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:2147483646";
    document.body.appendChild(top);
    const topCtx = top.getContext("2d")!;

    const still = window.matchMedia(REDUCED_MOTION).matches;
    const sprites = new Map<Palette, HTMLCanvasElement>();
    let bugs: Bug[] = [];
    let freed: Freed[] = [];
    let frame = 0;
    let last = 0;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    let jarTimer: ReturnType<typeof setTimeout> | undefined;
    let nextId = 0;

    function size() {
      canvas!.width = window.innerWidth;
      canvas!.height = window.innerHeight;
      top.width = window.innerWidth;
      top.height = window.innerHeight;
    }

    /** The bugs let out of the jar, drawn on the canvas above everything so panels never hide them. */
    function drawFreed(now: number) {
      const w = top.width;
      const h = top.height;
      topCtx.clearRect(0, 0, w, h);
      freed = freed.filter((b) => now - b.born < b.life);
      if (freed.length === 0) return;
      const palette = document.documentElement.classList.contains(DARK_CLASS) ? DARK : LIGHT;
      let sprite = sprites.get(palette);
      if (!sprite) {
        sprite = makeSprite(palette);
        sprites.set(palette, sprite);
      }
      topCtx.globalCompositeOperation = palette.glow ? "lighter" : "source-over";
      for (const b of freed) {
        const age = now - b.born;
        // 0 while flying around, then 0 to 1 over the last stretch as it speeds off and fades.
        const zoom = Math.max(0, (age - (b.life - ZOOM_MS)) / ZOOM_MS);
        b.angle += (Math.random() - 0.5) * 0.3;
        const pace = b.pace * (1 + 9 * zoom * zoom);
        b.x += Math.cos(b.angle) * pace;
        b.y += Math.sin(b.angle) * pace;
        b.phase += b.speed * 3;
        const glow = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(b.phase));
        const span = b.r * (0.8 + 0.4 * glow) * (palette.glow ? 18 : 8) * (1 + 1.5 * zoom);
        topCtx.globalAlpha = Math.min(1, glow * palette.dotAlpha * 1.4) * (1 - zoom);
        topCtx.drawImage(sprite, b.x - span / 2, b.y - span / 2, span, span);
      }
      topCtx.globalAlpha = 1;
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

      for (let i = 0; i < bugs.length; i++) {
        const b = bugs[i];
        if (!still) {
          if (--b.retarget <= 0) {
            b.target = randomPace();
            b.retarget = 40 + Math.random() * 160;
          }
          b.pace += (b.target - b.pace) * 0.03;
          b.angle += (Math.random() - 0.5) * 0.12;
          b.x += Math.cos(b.angle) * b.pace;
          b.y += Math.sin(b.angle) * b.pace;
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
      }
      ctx!.globalAlpha = 1;
    }

    function tick(now: number) {
      frame = requestAnimationFrame(tick);
      if (document.hidden || now - last < FRAME_MS) return;
      last = now;
      draw();
      drawFreed(now);
    }

    function start() {
      size();
      bugs = seed(canvas!.width, canvas!.height);
      cancelAnimationFrame(frame);
      draw();
      if (!still) frame = requestAnimationFrame(tick);
    }

    // A click on the bare page (not a control) within reach of a bug catches the nearest one.
    const onClick = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest(INTERACTIVE)) return;
      let nearest = -1;
      let best = CATCH_RADIUS * CATCH_RADIUS;
      bugs.forEach((b, i) => {
        const sq = (b.x - e.clientX) ** 2 + (b.y - e.clientY) ** 2;
        if (sq < best) {
          best = sq;
          nearest = i;
        }
      });
      if (nearest < 0) return;
      bugs.splice(nearest, 1);
      if (still) draw();
      setCaught((c) => [
        ...c,
        {
          id: nextId++,
          left: 30 + Math.random() * 40,
          top: 42 + Math.random() * 40,
          drift: 9 + Math.random() * 8,
          path: Array.from({ length: 6 }, roam),
          delay: Math.random() * 2,
          duration: 1.2 + Math.random() * 1.6,
        },
      ]);
      // The jar stays up until it is clicked, so a catch only has to bring it up (and shut it, if it was mid-open).
      clearTimeout(jarTimer);
      setJarUp(true);
      setOpening(false);
    };

    // Clicking the jar lets everything in it go: each bug takes off from where it sat in the glass.
    releaseRef.current = (jarred) => {
      const box = jarRef.current?.getBoundingClientRect();
      if (!box) return;
      // Someone who asked for less motion gets the bugs back in the sky, still, instead of ones that fly off.
      const now = performance.now();
      for (const d of jarred) {
        const x = box.left + (d.left / 100) * box.width;
        const y = box.top + (d.top / 100) * box.height;
        if (still) {
          bugs.push(newBug(x, y));
          continue;
        }
        const bug = newBug(x, y);
        // Faster than the ones drifting behind the page, flying off in any direction for two to four seconds.
        freed.push({ ...bug, pace: 2 + Math.random() * 2.5, born: now, life: 2000 + Math.random() * 2000 });
      }
      setCaught([]);
      setOpening(true);
      if (still) draw();
      // The lid pops off first, then the jar drops away, and the lid is put back once it is out of sight.
      clearTimeout(jarTimer);
      jarTimer = setTimeout(() => {
        setJarUp(false);
        jarTimer = setTimeout(() => setOpening(false), 600);
      }, 450);
    };

    const onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(start, 200);
    };
    // A person who asked for less motion gets one still frame, redrawn when the theme flips.
    const themeWatch = new MutationObserver(() => still && draw());

    start();
    window.addEventListener("resize", onResize);
    window.addEventListener("click", onClick);
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(resizeTimer);
      clearTimeout(jarTimer);
      top.remove();
      window.removeEventListener("resize", onResize);
      window.removeEventListener("click", onClick);
      themeWatch.disconnect();
    };
  }, []);

  const jar = (
    <button
      ref={jarRef}
      type="button"
      aria-label="Let the lightning bugs go"
      tabIndex={jarUp ? 0 : -1}
      onClick={() => releaseRef.current(caught)}
      className={`fixed bottom-0 left-1/2 z-2147483647 h-40 w-32 -translate-x-1/2 transition-transform duration-500 ease-out ${
        jarUp ? "pointer-events-auto translate-y-0 cursor-pointer" : "pointer-events-none translate-y-full"
      }`}
    >
      <svg viewBox="0 0 100 125" className="absolute inset-0 h-full w-full overflow-visible text-slate-500 dark:text-slate-300">
        <path
          d="M22 22 h56 v8 q8 6 8 16 v62 q0 10 -10 10 h-52 q-10 0 -10 -10 v-62 q0 -10 8 -16 z"
          fill="currentColor"
          fillOpacity="0.15"
          stroke="currentColor"
          strokeOpacity="1"
          strokeWidth="2"
        />
        <g
          style={{
            transform: opening ? "translate(12px, -18px) rotate(28deg)" : "none",
            transformOrigin: "50px 16px",
            transition: "transform 300ms cubic-bezier(0.2, 1.4, 0.4, 1)",
          }}
        >
          <rect
            x="18"
            y="8"
            width="64"
            height="16"
            rx="3"
            fill="currentColor"
            fillOpacity="0.9"
            stroke="currentColor"
            strokeOpacity="1"
            strokeWidth="2"
          />
          {[28, 38, 48, 58, 68, 78].map((cx) => (
            <circle key={cx} cx={cx + 0} cy="16" r="1.8" fill="#000" fillOpacity="0.7" />
          ))}
        </g>
      </svg>
      {caught.map((d) => (
        <span
          key={d.id}
          className="jar-bug absolute"
          style={
            {
              left: `${d.left}%`,
              top: `${d.top}%`,
              animationDuration: `${d.drift}s`,
              "--x1": `${d.path[0]}px`,
              "--y1": `${d.path[1] * 0.8}px`,
              "--x2": `${d.path[2]}px`,
              "--y2": `${d.path[3] * 0.8}px`,
              "--x3": `${d.path[4]}px`,
              "--y3": `${d.path[5] * 0.8}px`,
            } as React.CSSProperties
          }
        >
          <span
            className="block size-2 animate-pulse rounded-full bg-green-700/70 dark:bg-[rgb(214,232,96)] dark:shadow-[0_0_8px_3px_rgba(214,232,96,0.6)]"
            style={{ animationDelay: `${d.delay}s`, animationDuration: `${d.duration}s` }}
          />
        </span>
      ))}
    </button>
  );

  return (
    <>
      <style>{`.jar-bug{animation:jar-roam 10s ease-in-out infinite}@keyframes jar-roam{0%,100%{transform:translate(0,0)}25%{transform:translate(var(--x1),var(--y1))}50%{transform:translate(var(--x2),var(--y2))}75%{transform:translate(var(--x3),var(--y3))}}`}</style>
      <canvas ref={ref} aria-hidden className="pointer-events-none fixed inset-0 -z-10 h-full w-full" />
      {inBrowser && createPortal(jar, document.body)}
    </>
  );
}
