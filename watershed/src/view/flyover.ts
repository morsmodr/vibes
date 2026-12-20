import { surveyed } from "./framing.ts";
import { simulation } from "./startup.ts";
import { basin, key, study } from "./place.ts";
import { bearing, pitch, wind, balance, warmth, elevation } from "./light.ts";
import { eyeAt, projection, type Course } from "./approach.ts";
import { clouds, opening } from "./cloudbank.ts";

const reduce = matchMedia("(prefers-reduced-motion: reduce)");
let dismissed = new URLSearchParams(location.search).has("still");
let revealing = false;
let preview: ReturnType<typeof opening> | undefined;
let stop = () => {};
// During the dissolve follow the actual rendered eye, including eased
// frame steps after a late frame. Do not run a second landing clock.
type Eye = ReturnType<typeof eyeAt>;
let follow: ((eye: Eye) => void) | undefined;
export function matchEye(eye: Eye) { follow?.(eye); }
const timestamp = () => Number(document.timeline.currentTime ?? performance.now());

function frame() {
  const bank = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--bank")) || (innerWidth <= 700 ? 98 : 90);
  const scale = Math.min(Math.max(1.3, devicePixelRatio), 2, Math.sqrt(1800000 / (innerWidth * innerHeight)));
  return {
    width: Math.round(innerWidth * scale), height: Math.round(innerHeight * scale),
    inset: bank / innerHeight, cssWidth: innerWidth, cssHeight: innerHeight,
    start: performance.timeOrigin + (preview?.start ?? timestamp()),
  };
}

function release() {
  stop();
  stop = () => {};
  preview?.sky.remove();
  preview = undefined;
}

let interrupt: (() => void) | undefined;
function skip(event?: Event) {
  if (interrupt) {
    // A tap on opaque cloud is never a dig. Once the ground is clear
    // the same gesture can orbit, sculpt, select a home or start spring.
    if (event?.type === "pointerdown" && event.target instanceof Element &&
        event.target.closest("#valley") && preview?.obscured()) {
      event.stopImmediatePropagation();
      dismissed = true;
      return;
    }
    interrupt();
  } else {
    dismissed = true;
  }
}

function settle() {
  interrupt = undefined;
  dismissed = true;
  release();
  removeEventListener("pointerdown", skip, true);
  removeEventListener("wheel", skip, true);
  removeEventListener("keydown", skip, true);
  performance.mark("watershed-landed");
  document.documentElement.dataset.landed = "true";
  window.dispatchEvent(new Event("watershed-landed"));
}

export function firstPaint() {
  if (dismissed) document.getElementById("dawn")?.remove();
  if (dismissed || preview) return;
  const valley = { key, basin, bearing, pitch, balance, warmth, elevation };
  preview = opening(valley, wind, !reduce.matches);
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
      const keys = Array.from({ length: 73 }, (_, i) => {
        const offset = (i / 72) ** 3;
        return { offset, transform: projection(offset * 60000, motionHeight) };
      });
      motion = relief.animate(keys, { duration: 60000, fill: "forwards" });
      motion.startTime = start;
    }
    return fit;
  };
  function ready(resize: () => void) {
    if (preview?.ground !== ground || revealing) return;
    relief.animate([{ opacity: 0 }, { opacity: .42 }],
      { duration: 1000, easing: "cubic-bezier(.33,0,.57,1)", fill: "forwards" });
    const dispose = stop;
    addEventListener("resize", resize);
    stop = () => { removeEventListener("resize", resize); dispose(); };
    performance.mark("watershed-relief");
  }

  function wet(resize: () => void) {
    if (dry) {
      const layer = dry;
      relief.animate([{ opacity: 0 }], { duration: 320, fill: "forwards" });
      const fade = ground.animate([{ opacity: 0 }, { opacity: 1 }],
        { duration: 385, easing: "ease-in-out", fill: "forwards" });
      fade.onfinish = () => { layer.remove(); dry = undefined; };
    } else {
      ground.style.opacity = "1";
      ready(resize);
    }
    preview?.clearTitle();
    performance.mark("watershed-river");
  }

  // A missing preview must never prevent the live scene from opening.
  function fallback() {
    if (preview?.ground === ground && !dismissed && !revealing) layers(clouds(valley));
  }
  if ("transferControlToOffscreen" in HTMLCanvasElement.prototype && typeof Worker !== "undefined") {
    try {
      const worker = new Worker(new URL("./approach.worker.ts", import.meta.url), { type: "module" });
      follow = eye => worker.postMessage({ eye });
      stop = () => { follow = undefined; worker.terminate(); };
      const canvas = ground.transferControlToOffscreen();
      let snapshot: Float32Array | undefined;
      worker.onerror = fallback;
      worker.onmessage = ({ data }) => {
        if (dismissed || revealing || !preview) {
          if (data instanceof ImageBitmap) data.close();
          if (Array.isArray(data)) for (const bank of data) bank.close();
          return;
        }
        if (data?.focus) {
          if (snapshot) surveyed.set(snapshot, data.focus);
          snapshot = undefined;
        } else if (Array.isArray(data) || data instanceof ImageData) {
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
      if (!study) simulation().onSurface((heights, depth, homes) => {
        if (!depth) snapshot = heights;
        if (!dismissed && !revealing) worker.postMessage({ heights, depth, homes, frame: size() });
      });
    } catch { stop(); fallback(); }
    return;
  }
  fallback();
  if (!study) simulation().onSurface((heights, depth) => {
    if (dismissed || revealing || !depth) return;
    const surface = { heights, depth };
    void import("./preview.ts").then(({ approach }) => {
      if (preview?.ground !== ground || revealing) return;
      const flight = approach(ground, size(), valley, surface);
      if (!flight) return;
      stop = flight.stop;
      wet(() => flight.resize(size()));
    }).catch(error => console.warn("Relief preview unavailable", error));
  });
}

// Share only the high ground with the early pass. Never hold up the
// playable frame for a bitmap, and retire it if the projection changes.
export function showSummits(bitmap: ImageBitmap) {
  if (!preview || dismissed || revealing) return bitmap.close();
  const layer = preview.summits(bitmap);
  const remove = () => layer.remove();
  addEventListener("resize", remove, { once: true });
  const dispose = stop;
  stop = () => { removeEventListener("resize", remove); dispose(); };
  performance.mark("watershed-summits");
}

// Integrate a smooth ramp into cruise and a longer glide to rest. A
// symmetric quintic spent half the turn accelerating, then had to brake
// just as the near slopes and the horizon moved fastest.
function glide(t: number) {
  const enter = .18, brake = .55;
  const ramp = (x: number, span: number) => span * (x - Math.sin(Math.PI * x) / Math.PI) / 2;
  const travel = 1 - (enter + brake) / 2;
  if (t < enter) return ramp(t / enter, enter) / travel;
  if (t > 1 - brake) return 1 - ramp((1 - t) / brake, brake) / travel;
  return (t - enter / 2) / travel;
}

export function descent(route: () => Course, remaining: (tilt: number, distance: number) => number, takeOrbit: () => void,
    land: (progress: number, eye: ReturnType<typeof eyeAt>) => void) {
  const start = preview?.start ?? timestamp();
  let previous: number | undefined;
  let elapsed = 0, arc = 0, duration = 0;
  let step = 1000 / 60;
  return () => {
    const now = timestamp();
    if (previous === undefined && preview && !dismissed) {
      // The descent has been running throughout initialization. Match the
      // exact eye, then ease only the remaining tilt into the fitted orbit.
      elapsed = Math.max(0, now - start);
      previous = now;
      const eye = eyeAt(elapsed, route());
      const tilt = Math.atan2(eye.y - eye.cy, Math.hypot(eye.x, eye.z));
      // Budget by remaining rotation, including off-axis portraits.
      duration = 1850 * remaining(tilt, Math.hypot(eye.x, eye.y - eye.cy, eye.z));
      interrupt = () => {
        takeOrbit();
        settle();
      };
      revealing = true;
      // The last wisps still glide on the compositor. Retire the
      // worker and its WebGL context as soon as the valley is opaque.
      preview.reveal(elapsed).onfinish = () => { stop(); stop = () => {}; };
      window.dispatchEvent(new Event("watershed-settling"));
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
      land(1, eyeAt(elapsed, route()));
      settle();
      return;
    }
    land(glide(arc / duration), eyeAt(elapsed, route()));
  };
}
