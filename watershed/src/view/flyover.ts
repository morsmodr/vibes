import { surveyed, viewShiftPx } from "./framing.ts";
import { tiles } from "./tiles.ts";
import { simulation } from "./startup.ts";
import { basin, key, study, landmarks, loadValleyMatch, valleyMatch } from "./place.ts";
import { bearing, pitch, wind, balance, warmth, elevation } from "./light.ts";
import { eyeAt, rimByBed, riversByBed, type Course } from "./approach.ts";
import { clouds, opening } from "./cloudbank.ts";

const reduce = matchMedia("(prefers-reduced-motion: reduce)");
let dismissed = new URLSearchParams(location.search).has("still");
let revealing = false;
let preview: ReturnType<typeof opening> | undefined;
let stop = () => {};
export function previewElapsed(): number | null {
  return preview && !dismissed && !reduce.matches ? Math.max(0, timestamp() - preview.start) : null;
}
// During the dissolve follow the actual rendered eye, including eased
// frame steps after a late frame. Do not run a second landing clock.
type Eye = ReturnType<typeof eyeAt>;
let follow: ((eye: Eye) => void) | undefined;
export function matchEye(eye: Eye) { follow?.(eye); }
const timestamp = () => Number(document.timeline.currentTime ?? performance.now());

function frame() {
  const scale = Math.min(Math.max(1, devicePixelRatio), 2, Math.sqrt(1800000 / (innerWidth * innerHeight)));
  return {
    width: Math.round(innerWidth * scale), height: Math.round(innerHeight * scale),
    inset: (2 * viewShiftPx(innerHeight)) / innerHeight, cssWidth: innerWidth, cssHeight: innerHeight,
    start: performance.timeOrigin + (preview?.start ?? timestamp()),
  };
}

function release(fade = false) {
  stop();
  stop = () => {};
  const closing = preview;
  preview = undefined;
  if (!closing) return;
  if (fade) {
    closing.sky.style.willChange = "opacity";
    const anim = closing.sky.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, easing: "ease-out", fill: "forwards" });
    anim.onfinish = () => closing.sky.remove();
    return;
  }
  closing.sky.remove();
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

function settle(fade = false) {
  interrupt = undefined;
  dismissed = true;
  release(fade);
  removeEventListener("pointerdown", skip, true);
  removeEventListener("wheel", skip, true);
  removeEventListener("keydown", skip, true);
  performance.mark("watershed-landed");
  document.documentElement.dataset.landed = "true";
  window.dispatchEvent(new Event("watershed-clear"));
  window.dispatchEvent(new Event("watershed-landed"));
}

export function firstPaint() {
  if (dismissed) document.getElementById("dawn")?.remove();
  if (dismissed || preview) return;
  const valley = { key, basin, bearing, pitch, balance, warmth, elevation };
  preview = opening(valley, wind);
  if (reduce.matches) {
    // Keep the calm static valley gradient wash visible with zero parallax motion
    // while WebGPU initializes, then gently reveal the live valley when ready.
    preview.staticWash();
    dismissed = true;
    return;
  }
  addEventListener("pointerdown", skip, true);
  addEventListener("wheel", skip, { capture: true, passive: true });
  addEventListener("keydown", skip, true);
  const { ground, layers } = preview;
  function wet(resize: () => void) {
    if (preview?.ground !== ground || revealing) return;
    // The first visible relief now has exactly the same bearing, lens
    // and river as the rest of the trip. Never swap out a static view.
    ground.animate([{ opacity: 0 }, { opacity: 1 }],
      { duration: 735, easing: "cubic-bezier(.25,.06,.45,1)", fill: "forwards" });
    const dispose = stop;
    addEventListener("resize", resize);
    stop = () => { removeEventListener("resize", resize); dispose(); };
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
      let settled: Float32Array | undefined;
      let savedFocus: { x: number; y: number } | undefined;
      worker.onerror = fallback;
      worker.onmessage = ({ data }) => {
        if (dismissed || revealing || !preview) {
          if (data instanceof ImageBitmap) data.close();
          if (Array.isArray(data)) for (const bank of data) bank.close();
          return;
        }
        if (data?.focus) {
          savedFocus = data.focus;
          if (snapshot) surveyed.set(snapshot, data.focus);
          if (settled) surveyed.set(settled, data.focus);
          snapshot = undefined;
        } else if (Array.isArray(data) || data instanceof ImageData) {
          worker.onerror = null;
          layers(data);
        } else if (data?.prepared) {
          performance.mark("watershed-relief");
        } else if (data) wet(() => worker.postMessage(frame()));
      };
      worker.postMessage({ canvas, frame: frame(), valley, gpu: !new URLSearchParams(location.search).has("cpu") }, [canvas]);
      // Clone the two small maps already baked for the main renderer.
      // Never detach the live textures or wait for them to start flying.
      void tiles().then(maps => {
        if (!dismissed && !revealing) worker.postMessage({ maps });
      }).catch(() => {});
      if (!study) simulation().onSurface((heights, depth, homes) => {
        if (!depth) snapshot = heights;
        else {
          settled = heights;
          if (savedFocus) surveyed.set(heights, savedFocus);
        }
        const sendSurface = () => {
          if (!dismissed && !revealing) {
            const flow = riversByBed.get(heights);
            worker.postMessage({
              heights,
              depth,
              homes,
              rim: rimByBed.get(heights),
              outlets: flow?.outlets,
              outer: flow?.outer,
              rivers: flow?.rivers,
              landmarks: landmarks(heights),
              frame: frame(),
            });
          }
        };
        if (depth && !valleyMatch) void loadValleyMatch().then(sendSurface).catch(() => {});
        else sendSurface();
      });
    } catch { stop(); fallback(); }
    return;
  }
  fallback();
  let source: Float32Array | undefined;
  if (!study) simulation().onSurface((heights, depth, homes) => {
    if (!depth && basin) source = heights;
    if (dismissed || revealing || !depth) return;
    void Promise.all([import("./preview.ts"), import("../drainage.ts"), loadValleyMatch()]).then(([{ approach, survey }, { valleyFocus }]) => {
      const flow = riversByBed.get(heights);
      const surface = {
        heights,
        depth,
        homes,
        rim: rimByBed.get(heights),
        outlets: flow?.outlets,
        outer: flow?.outer,
        rivers: flow?.rivers,
        landmarks: landmarks(heights),
      };
      if (preview?.ground !== ground || revealing) return;
      // Match the worker's pre-settlement headwater phase in the fallback.
      const flight = approach(ground, frame(), valley, source ? { ...surface, heights: source } : surface);
      source = undefined;
      if (!flight) return;
      const focus = valleyFocus(heights, Math.sqrt(heights.length));
      const fit = () => survey({ ...surface, frame: frame() }, depth, focus);
      flight.wet({ ...surface, frame: frame() }, fit());
      follow = flight.draw;
      void tiles().then(maps => {
        if (!dismissed && !revealing) flight.detail(maps);
      }).catch(() => {});
      let raf = 0;
      function travel() {
        if (revealing) return;
        flight?.draw();
        raf = requestAnimationFrame(travel);
      }
      raf = requestAnimationFrame(travel);
      stop = () => { cancelAnimationFrame(raf); follow = undefined; flight.stop(); };
      wet(() => flight.resize(frame(), fit()));
    }).catch(error => console.warn("Relief preview unavailable", error));
  });
}

// Integrate a smooth ramp into cruise and a longer glide to rest. A
// symmetric quintic spent half the turn accelerating, then had to brake
// just as the near slopes and the horizon moved fastest.
export function glide(t: number) {
  const enter = .18, brake = .55;
  const ramp = (x: number, span: number) => span * (x - Math.sin(Math.PI * x) / Math.PI) / 2;
  const travel = 1 - (enter + brake) / 2;
  if (t < enter) return ramp(t / enter, enter) / travel;
  if (t > 1 - brake) return 1 - ramp((1 - t) / brake, brake) / travel;
  return (t - enter / 2) / travel;
}

export function descent(route: () => Course, remaining: (tilt: number, distance: number) => number, takeOrbit: () => void,
    land: (progress: number, eye: ReturnType<typeof eyeAt>, flight?: { start: number; duration: number }) => void) {
  const start = preview?.start ?? timestamp();
  let previous: number | undefined;
  let elapsed = 0, arc = 0, duration = 0;
  let step = 0;
  let blend: ((arc: number) => boolean) | undefined;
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
      duration = 2350 * remaining(tilt, Math.hypot(eye.x, eye.y - eye.cy, eye.z));
      interrupt = () => {
        takeOrbit();
        settle(true);
      };
      revealing = true;
      // The last wisps still glide on the compositor. Retire the
      // worker and its WebGL context as soon as the valley is opaque.
      blend = preview.reveal(elapsed, duration, () => {
        stop();
        stop = () => {};
      });
      window.dispatchEvent(new Event("watershed-settling"));
      performance.mark("watershed-flight");
      return land(0, eye, { start: now, duration });
    }
    // Seed step from the first real display interval so 120 Hz screens never
    // surge 1.84x faster than 60 Hz on the opening frames.
    const delta = Math.min(50, Math.max(1, now - (previous ?? now)));
    step = step === 0 ? Math.min(33.4, delta) : step + (delta - step) * 0.16;
    arc += step;
    elapsed += step;
    previous = now;
    if (dismissed || reduce.matches || arc >= duration) {
      const gentleFade = !!preview && dismissed && !reduce.matches;
      land(1, eyeAt(elapsed, route()));
      settle(gentleFade);
      return;
    }
    if (blend?.(arc)) blend = undefined;
    land(glide(arc / duration), eyeAt(elapsed, route()));
  };
}
