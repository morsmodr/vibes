import { basin, key } from "./place.ts";
import { bearing, pitch, wind } from "./light.ts";
import { eyeAt } from "./approach.ts";

const reduce = matchMedia("(prefers-reduced-motion: reduce)");
let dismissed = new URLSearchParams(location.search).has("still") || reduce.matches;
let preview: { canvas: HTMLCanvasElement; stop(): void } | undefined;
let started: number | undefined;
let requested = false;

function frame() {
  const bank = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--bank")) || 0;
  const scale = Math.min(devicePixelRatio, 2, Math.sqrt(2400000 / (innerWidth * innerHeight)));
  return {
    width: Math.round(innerWidth * scale), height: Math.round(innerHeight * scale),
    inset: bank / innerHeight,
  };
}

function release() {
  preview?.stop();
  preview?.canvas.remove();
  preview = undefined;
}

export function firstPaint() {
  if (dismissed || requested) return;
  requested = true;
  const valley = { key, basin, bearing, pitch, wind };
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:fixed;inset:0;width:100%;height:100%;z-index:20;pointer-events:none";
  let resize = () => {};
  let stop = () => {};
  preview = { canvas, stop() { removeEventListener("resize", resize); stop(); } };
  function ready(time: number | null) {
    if (preview?.canvas !== canvas) return;
    if (time === null) return release();
    started = time - performance.timeOrigin;
    addEventListener("resize", resize);
    document.body.append(canvas);
    performance.mark("watershed-relief");
  }

  // Keep drawing even while Three builds materials and compiles the scene.
  if ("transferControlToOffscreen" in HTMLCanvasElement.prototype && typeof Worker !== "undefined") {
    try {
      const worker = new Worker(new URL("./approach.worker.ts", import.meta.url), { type: "module" });
      stop = () => worker.terminate();
      const offscreen = canvas.transferControlToOffscreen();
      resize = () => worker.postMessage(frame());
      worker.onmessage = e => ready(e.data);
      worker.onerror = () => ready(null);
      worker.postMessage({ canvas: offscreen, frame: frame(), valley }, [offscreen]);
      return;
    } catch {
      return release();
    }
  }
  // Load the main-thread renderer only on browsers that need it.
  void import("./preview.ts").then(({ approach }) => {
    if (preview?.canvas !== canvas) return;
    const flight = approach(canvas, frame(), valley);
    if (!flight) return release();
    resize = () => flight.resize(frame());
    stop = flight.stop;
    ready(flight.started);
  }).catch(() => ready(null));
}

export function descent(land: (progress: number, eye: ReturnType<typeof eyeAt>) => void) {
  let previous: number | undefined;
  let elapsed = 0;
  let landed = false;
  const position = (now: number) => eyeAt(started === undefined ? 0 : (now - started) / 1000);
  function finish() {
    if (landed) return;
    landed = true;
    dismissed = true;
    release();
    removeEventListener("pointerdown", finish, true);
    removeEventListener("wheel", finish, true);
    removeEventListener("keydown", finish, true);
    land(1, position(performance.now()));
    performance.mark("watershed-landed");
    document.documentElement.dataset.landed = "true";
    window.dispatchEvent(new Event("watershed-landed"));
  }
  return () => {
    if (dismissed) return finish();
    const now = performance.now();
    if (previous === undefined) {
      previous = now;
      // Prime the live renderer behind the moving preview before starting
      // the fade. A late preview must never cover an already visible game.
      if (started === undefined) release();
      performance.mark("watershed-flight");
      addEventListener("pointerdown", finish, true);
      addEventListener("wheel", finish, true);
      addEventListener("keydown", finish, true);
      return land(0, position(now));
    }
    if (reduce.matches) return finish();
    const fade = 700;
    elapsed += Math.min(50, now - previous);
    previous = now;
    if (preview) {
      const p = Math.min(1, elapsed / fade);
      preview.canvas.style.opacity = String(1 - p * p * (3 - 2 * p));
      if (p === 1) release();
    }
    // Stay on the shared path until the clouds thin. Then bank into the valley.
    const t = Math.max(0, elapsed - (started === undefined ? 0 : fade - 100)) / 2540;
    if (t >= 1) return finish();
    land(t * t * (3 - 2 * t), position(now));
  };
}
