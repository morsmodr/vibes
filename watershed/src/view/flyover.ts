import { basin, key } from "./place.ts";
import { bearing, pitch, wind } from "./light.ts";
import { eyeAt } from "./approach.ts";
import { clouds, opening } from "./cloudbank.ts";

const reduce = matchMedia("(prefers-reduced-motion: reduce)");
let dismissed = new URLSearchParams(location.search).has("still");
let revealing = false;
let preview: ReturnType<typeof opening> | undefined;
let stop = () => {};
let zoom: Animation | undefined;
const magnification = 0.84;

function frame() {
  const bank = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--bank")) || 0;
  const scale = Math.min(devicePixelRatio, 2, Math.sqrt(1800000 / (innerWidth * innerHeight)));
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
  zoom = undefined;
}

function skip() {
  dismissed = true;
}

export function firstPaint() {
  if (dismissed || preview) return;
  const valley = { key, basin, bearing, pitch };
  preview = opening(valley, wind, !reduce.matches);
  if (reduce.matches) return skip();
  addEventListener("pointerdown", skip, true);
  addEventListener("wheel", skip, { capture: true, passive: true });
  addEventListener("keydown", skip, true);
  const { ground, layers } = preview;
  const size = () => {
    const fit = frame();
    ground.style.transformOrigin = "50% " + (50 - fit.inset * 50) + "%";
    return fit;
  };
  function ready(resize: () => void) {
    if (preview?.ground !== ground || revealing) return;
    ground.style.opacity = "1";
    zoom = ground.animate([{ transform: "scale(1)" }, { transform: `scale(${1 + magnification})` }],
      { duration: 24000, easing: "cubic-bezier(.17,.46,.41,.86)", fill: "forwards" });
    const dispose = stop;
    addEventListener("resize", resize);
    stop = () => { removeEventListener("resize", resize); dispose(); };
    performance.mark("watershed-relief");
  }

  // A missing preview must never prevent the live scene from opening.
  function fallback() {
    if (preview?.ground === ground && !revealing) layers(clouds(valley));
  }
  if ("transferControlToOffscreen" in HTMLCanvasElement.prototype && typeof Worker !== "undefined") {
    try {
      const worker = new Worker(new URL("./approach.worker.ts", import.meta.url), { type: "module" });
      stop = () => worker.terminate();
      const canvas = ground.transferControlToOffscreen();
      worker.onerror = fallback;
      worker.onmessage = ({ data }) => {
        if (revealing || !preview) return;
        if (data instanceof ImageData) {
          worker.onerror = null;
          layers(data);
        } else if (data) ready(() => worker.postMessage(size()));
      };
      worker.postMessage({ canvas, frame: size(), valley }, [canvas]);
    } catch { stop(); fallback(); }
    return;
  }
  fallback();
  void import("./preview.ts").then(({ approach }) => {
    if (preview?.ground !== ground || revealing) return;
    const flight = approach(ground, size(), valley);
    if (!flight) return;
    stop = flight.stop;
    ready(() => flight.resize(size()));
  }).catch(error => console.warn("Relief preview unavailable", error));
}

export function descent(land: (progress: number, eye: ReturnType<typeof eyeAt>) => void) {
  const lead = 260, duration = 1740;
  let previous: number | undefined;
  let elapsed = 0;
  let settling = false;
  const eye = () => eyeAt(1 + magnification * Number(zoom?.effect?.getComputedTiming().progress ?? 0));
  return () => {
    const now = performance.now();
    if (previous === undefined && !dismissed) {
      previous = now;
      performance.mark("watershed-flight");
      return land(0, eye());
    }
    if (!revealing && preview && !dismissed) {
      revealing = true;
      preview.reveal();
    }
    elapsed += Math.min(50, now - (previous ?? now));
    previous = now;
    if (dismissed || reduce.matches || elapsed >= lead + duration) {
      dismissed = true;
      release();
      removeEventListener("pointerdown", skip, true);
      removeEventListener("wheel", skip, true);
      removeEventListener("keydown", skip, true);
      land(1, eye());
      performance.mark("watershed-landed");
      document.documentElement.dataset.landed = "true";
      window.dispatchEvent(new Event("watershed-landed"));
      return;
    }
    // A normal landing gives the HUD time to fade in. Skips and reduced
    // motion go straight to watershed-landed, which alone unlocks input.
    if (!settling && elapsed >= lead + duration - 450) {
      settling = true;
      window.dispatchEvent(new Event("watershed-settling"));
    }
    const t = Math.max(0, elapsed - lead) / duration;
    land(t * t * (3 - 2 * t), eye());
  };
}
