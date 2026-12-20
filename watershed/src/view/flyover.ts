import { simulation } from "./startup.ts";
import { basin, key, study } from "./place.ts";
import { bearing, elevation, pitch, wind } from "./light.ts";
import { eyeAt, projection } from "./approach.ts";
import { clouds, opening } from "./cloudbank.ts";

const reduce = matchMedia("(prefers-reduced-motion: reduce)");
let dismissed = new URLSearchParams(location.search).has("still");
let revealing = false;
let preview: ReturnType<typeof opening> | undefined;
let stop = () => {};
const timestamp = () => Number(document.timeline.currentTime ?? performance.now());

function frame() {
  const bank = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--bank")) || (innerWidth <= 700 ? 98 : 90);
  const scale = Math.min(Math.max(1.3, devicePixelRatio), 2, Math.sqrt(1800000 / (innerWidth * innerHeight)));
  return {
    width: Math.round(innerWidth * scale), height: Math.round(innerHeight * scale),
    inset: bank / innerHeight,
  };
}

function release() {
  stop();
  stop = () => {};
  preview?.sky.remove();
  preview = undefined;
}

function skip() {
  dismissed = true;
}

export function firstPaint() {
  if (dismissed) document.getElementById("dawn")?.remove();
  if (dismissed || preview) return;
  const valley = { key, basin, bearing, pitch };
  preview = opening(valley, wind, !reduce.matches, elevation);
  if (reduce.matches) return skip();
  addEventListener("pointerdown", skip, true);
  addEventListener("wheel", skip, { capture: true, passive: true });
  addEventListener("keydown", skip, true);
  const { start, ground, relief, layers, showGround } = preview;
  let dry: HTMLCanvasElement | undefined;
  let motion: Animation | undefined, motionHeight = 0;
  const size = () => {
    const fit = frame();
    relief.style.transformOrigin = "50% " + (50 - fit.inset * 50) + "%";
    // Sample densely near the start, sparsely as vertical speed eases.
    if (!motion || motionHeight !== innerHeight) {
      motionHeight = innerHeight;
      motion?.cancel();
      const keys = Array.from({ length: 49 }, (_, i) => {
        const offset = (i / 48) ** 2;
        return { offset, transform: projection(offset * 12000, motionHeight) };
      });
      motion = relief.animate(keys, { duration: 12000, fill: "forwards" });
      motion.startTime = start;
    }
    return fit;
  };
  function ready(resize: () => void) {
    if (preview?.ground !== ground || revealing) return;
    relief.animate([{ opacity: 0 }, { opacity: 1 }],
      { duration: 870, easing: "cubic-bezier(.33,0,.57,1)", fill: "forwards" });
    const dispose = stop;
    addEventListener("resize", resize);
    stop = () => { removeEventListener("resize", resize); dispose(); };
    performance.mark("watershed-relief");
  }

  function wet(resize: () => void) {
    if (dry) {
      const layer = dry;
      const fade = ground.animate([{ opacity: 0 }, { opacity: 1 }],
        { duration: 385, easing: "ease-in-out", fill: "forwards" });
      fade.onfinish = () => { layer.remove(); dry = undefined; };
    } else {
      ground.style.opacity = "1";
      ready(resize);
    }
    performance.mark("watershed-river");
  }

  // A missing preview must never prevent the live scene from opening.
  function fallback() {
    if (preview?.ground === ground && !dismissed && !revealing) layers(clouds(valley));
  }
  if ("transferControlToOffscreen" in HTMLCanvasElement.prototype && typeof Worker !== "undefined") {
    try {
      const worker = new Worker(new URL("./approach.worker.ts", import.meta.url), { type: "module" });
      stop = () => worker.terminate();
      const canvas = ground.transferControlToOffscreen();
      worker.onerror = fallback;
      worker.onmessage = ({ data }) => {
        if (dismissed || revealing || !preview) {
          if (data instanceof ImageBitmap) data.close();
          if (Array.isArray(data)) for (const bank of data) bank.close();
          return;
        }
        if (Array.isArray(data) || data instanceof ImageData) {
          worker.onerror = null;
          layers(data);
        } else if (data instanceof ImageBitmap) {
          const old = dry;
          dry = showGround(data);
          if (old) old.remove(); // rotated while the river was warming
          else ready(() => worker.postMessage(size()));
        } else if (data) wet(() => worker.postMessage(size()));
      };
      worker.postMessage({ canvas, frame: size(), valley }, [canvas]);
      if (!study) simulation().onSurface((heights, depth) => {
        if (!dismissed && !revealing) worker.postMessage({ heights, depth, frame: size() });
      });
    } catch { stop(); fallback(); }
    return;
  }
  fallback();
  if (!study) simulation().onSurface((heights, depth) => {
    if (dismissed || revealing || !depth) return;
    const surface = { heights, depth: depth.slice() };
    void import("./preview.ts").then(({ approach }) => {
      if (preview?.ground !== ground || revealing) return;
      const flight = approach(ground, size(), valley, surface);
      if (!flight) return;
      stop = flight.stop;
      wet(() => flight.resize(size()));
    }).catch(error => console.warn("Relief preview unavailable", error));
  });
}

export function descent(remaining: (tilt: number) => number,
    land: (progress: number, eye: ReturnType<typeof eyeAt>) => void) {
  const start = preview?.start ?? timestamp();
  let previous: number | undefined;
  let elapsed = 0, arc = 0, duration = 0;
  let step = 1000 / 60;
  let settling = false;
  return () => {
    const now = timestamp();
    if (previous === undefined && preview && !dismissed) {
      // The descent has been running throughout initialization. Match the
      // exact eye, then ease only the remaining tilt into the fitted orbit.
      elapsed = Math.max(0, now - start);
      previous = now;
      const eye = eyeAt(elapsed);
      const tilt = Math.atan2(eye.y - 12, Math.hypot(eye.x, eye.z));
      // Budget by remaining rotation, including off-axis portraits.
      duration = Math.max(640, 1140 * remaining(tilt));
      revealing = true;
      preview.reveal();
      performance.mark("watershed-flight");
      return land(0, eye);
    }
    // Spread a missed frame across the next few positions instead of
    // lurching ahead. Track sustained 30 Hz and 120 Hz at their own pace.
    const delta = Math.min(50, now - (previous ?? now));
    step += (delta - step) * 0.16;
    arc += step;
    elapsed += step;
    previous = now;
    if (dismissed || reduce.matches || arc >= duration) {
      dismissed = true;
      release();
      removeEventListener("pointerdown", skip, true);
      removeEventListener("wheel", skip, true);
      removeEventListener("keydown", skip, true);
      land(1, eyeAt(elapsed));
      performance.mark("watershed-landed");
      document.documentElement.dataset.landed = "true";
      window.dispatchEvent(new Event("watershed-landed"));
      return;
    }
    // A normal landing gives the HUD time to fade in. Skips and reduced
    // motion go straight to watershed-landed, which alone unlocks input.
    if (!settling && arc >= duration - 450) {
      settling = true;
      window.dispatchEvent(new Event("watershed-settling"));
    }
    const t = arc / duration;
    // Keep the river registered during the dissolve, then carry that
    // velocity into the turn. Both ends have zero angular acceleration.
    land(t ** 3 * (10 - 15 * t + 6 * t * t), eyeAt(elapsed));
  };
}
