import { seededRandom } from "../random.ts";
import type { Valley } from "./approach.ts";

// Three distinct cloud banks share one transfer. Integrate light through
// the billows once in the preview worker, leaving only compositing in flight.
const bankCount = 3;
export function clouds({ key, basin, pitch, bearing }: Valley) {
  const w = 576, h = 384 * bankCount;
  const image = new ImageData(w, h);
  const mass = new Float32Array(w * h);
  const random = seededRandom(key ^ 0x4a2e19);
  noise(mass, w, h, 7, random);
  const height = h / bankCount;
  // Empty rows above the atlas let light probes see open sky.
  const pad = 48 * w;
  const top = new Float32Array(mass.length + pad);
  for (let y = 0; y < h; y++) {
    // Reflect the warp at the edge to avoid a seam in the nearest layer.
    const rowU = w * (h - 1 - Math.abs(h - 1 - y - 93));
    const rowV = w * (h - 1 - Math.abs(h - 1 - y - 227));
    const depth = y < 2 * height ? 0.78 : 0.42;
    for (let x = 0; x < w; x++) {
      const u = Math.max(0, Math.min(w - 1, Math.round(x + 33 * mass[rowU + x])));
      const v = Math.max(0, Math.min(h - 1, Math.round(y + 31 * mass[rowV + x])));
      const i = y * w + x, j = v * w + u;
      top[pad + i] = Math.max(0, (19 + 83 * mass[j] + 22 * mass[i]) * depth);
    }
  }
  // Follow the sun across successively wider parts of the cloud. The
  // upper surface and its interior see different lengths of shadow.
  const pixel = image.data;
  const [near, mid, far, high] = [3, 9, 22, 47].map(d => Math.round(d * bearing) - w * d);
  for (let i = pad; i < top.length; i++) {
    const z = top[i];
    if (z === 0) continue;
    const a = top[i + near] - z - pitch * 3;
    const b = top[i + mid] - z - pitch * 9;
    const c = top[i + far] - z - pitch * 22;
    const d = top[i + high] - z - pitch * 47;
    const shade = Math.max(0, a, b, c, d);
    const scatter = 0.44 * Math.max(0, b + 12) + 0.36 * Math.max(0, c + 12) + 0.2 * Math.max(0, d + 12);
    const light = 0.28 / (1 + shade * 0.54) + 0.72 / (1 + scatter * 0.34);
    const sun = Math.min(1, light + Math.min(0.19, Math.max(-0.1, -a * 0.031)));
    const rim = Math.max(0, 1 - z / 36) * light;
    pixel[4 * (i - pad)] = (basin ? 76 : 46) + sun * 207 + rim * 98;
    pixel[4 * (i - pad) + 1] = (basin ? 76 : 85) + sun * 159 + rim * 41;
    pixel[4 * (i - pad) + 2] = (basin ? 106 : 140) + sun * 92 + rim * 9;
    pixel[4 * (i - pad) + 3] = 255 * z * z / (z * z + 234);
  }
  return image;
}

function noise(mass: Float32Array, w: number, h: number, coarse: number, random: () => number) {
  // Precompute the interpolation weights for each octave.
  for (let level = coarse, weight = 1; level >= 0; level--, weight *= 0.61) {
    const span = 1 << level;
    const stride = Math.ceil(w / span) + 1;
    const grid = new Float32Array(stride * (Math.ceil(h / span) + 1));
    for (let j = 0; j < grid.length; j++) grid[j] = random() - 0.5;
    const blend = new Float32Array(span);
    for (let i = 0; i < span; i++) {
      const t = i / span;
      blend[i] = t * t * (3 - 2 * t);
    }
    const row = new Float32Array(stride);
    for (let y = 0; y < h; y++) {
      const start = (y >> level) * stride, v = blend[y & (span - 1)];
      for (let k = 0; k < stride; k++) {
        const a = grid[start + k];
        row[k] = weight * (a + (grid[start + k + stride] - a) * v);
      }
      for (let x = 0; x < w; x++) {
        const i = x >> level;
        mass[y * w + x] += row[i] + (row[i + 1] - row[i]) * blend[x & (span - 1)];
      }
    }
  }
}

export function opening({ basin, key, bearing }: Valley, wind: number, animate: boolean) {
  const sky = document.createElement("div");
  sky.setAttribute("aria-hidden", "true");
  sky.style.cssText = "position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:20";
  const wash = seededRandom(key ^ 0xd7a42f);
  const lit = basin ? "#db975f" : "#abb581";
  const shade = basin ? "#643e3e" : "#345547";
  const backdrop = document.createElement("div");
  // Light and shadow start in the valley palette. The wind veil leaves
  // earth beneath it even if the game or preview is slow to arrive.
  backdrop.style.cssText = `position:absolute;inset:0;background:
    radial-gradient(ellipse at ${50 + bearing * 100}% 6%,#fff6d8b5,transparent 53%),
    radial-gradient(ellipse at ${22 + wash()*56}% ${45 + wash()*43}%,${lit},transparent 65%),
    linear-gradient(${116 + wash()*57}deg,${basin ? "#996651" : "#607c76"},${shade} 72%,#27343b)`;
  const relief = document.createElement("div");
  relief.style.cssText = "position:absolute;inset:0;opacity:0";
  const ground = document.createElement("canvas");
  ground.style.cssText = "position:absolute;inset:0;width:100%;height:100%;opacity:0";

  function showGround(bitmap: ImageBitmap) {
    const dry = document.createElement("canvas");
    dry.width = bitmap.width;
    dry.height = bitmap.height;
    dry.style.cssText = "position:absolute;inset:0;width:100%;height:100%";
    const context = dry.getContext("bitmaprenderer");
    if (context) context.transferFromImageBitmap(bitmap);
    else {
      dry.getContext("2d")!.drawImage(bitmap, 0, 0);
      bitmap.close();
    }
    relief.prepend(dry);
    return dry;
  }
  function summits(bitmap: ImageBitmap) {
    // Only the uplands are complete before the river arrives. Keep the
    // warmer, water-aware centre of the preview visible through its valleys.
    const layer = showGround(bitmap);
    layer.style.maskImage = "linear-gradient(black 12%, transparent 49%)";
    relief.append(layer);
    layer.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 400, easing: "ease-in-out" });
    return layer;
  }
  const mist = document.createElement("div");
  mist.style.cssText = "position:absolute;inset:0;background:linear-gradient(155deg,#ffdf9736,transparent 42%,#172e4e51)";
  const title = document.createElement("div");
  title.textContent = "Watershed";
  title.style.cssText = `position:absolute;inset:0;display:grid;place-items:center;
    background:radial-gradient(ellipse at center,#10273669,transparent 64%);
    font:italic 400 clamp(52px,9vw,112px)/1 Georgia,serif;letter-spacing:-.04em;
    text-shadow:0 2px 12px #10262c99,0 1px 3px #10262c55;color:#fff9e8`;
  sky.append(backdrop, mist, title);
  document.body.append(sky);
  const dawn = document.getElementById("dawn");
  const start = performance.getEntriesByName("watershed-dawn")[0]?.startTime
    ?? Number(document.timeline.currentTime ?? performance.now());
  if (dawn) {
    backdrop.append(dawn);
    if (animate) {
      const flight = dawn.getAnimations()[0];
      if (flight) flight.startTime = start;
    }
  }
  backdrop.append(relief, ground);

  if (animate) title.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 205, easing: "ease-in-out" });
  performance.mark("watershed-sky");

  const alpha = (v: number) => v * v * (3 - 2 * v);
  function layers(field: ImageData | ImageBitmap[]) {
    for (let i = 0; i < bankCount; i++) {
      const layer = document.createElement("canvas");
      if (field instanceof ImageData) {
        layer.width = field.width;
        const h = layer.height = field.height / bankCount;
        layer.getContext("2d")!.putImageData(field, 0, -i * h, 0, i * h, field.width, h);
      } else {
        const bitmap = field[i];
        layer.width = bitmap.width;
        layer.height = bitmap.height;
        const context = layer.getContext("bitmaprenderer");
        if (context) context.transferFromImageBitmap(bitmap);
        else {
          layer.getContext("2d")!.drawImage(bitmap, 0, 0);
          bitmap.close();
        }
      }
      layer.style.cssText = "position:absolute;inset:0;width:100%;height:100%;object-fit:cover";
      layer.style.objectPosition = `${[36, 70, 51][i]}% ${[12, 93, 47][i]}%`;
      mist.append(layer);
      // The eye descends through horizontal sheets. They all pass the
      // same point below centre, with projected size inversely proportional
      // to the distance left. Never kick the clouds on game readiness.
      // The low deck stretches out along the ridgeline. Let it slip by
      // once, slowly, even if the renderer takes several seconds to arrive.
      const duration = i ? 3170 + (2 - i) * 840 : 24000;
      layer.style.transformOrigin = "50% 83%";
      if (!i) layer.style.maskImage = "linear-gradient(105deg,black 27%,#0004 49%,black 71%)";
      const flight = layer.animate(Array.from({ length: 49 }, (_, j) => {
        const offset = (j / 48) ** (i ? 1 : 2);
        const t = i ? offset : .14 + .86 * (offset * 7 / (1 + offset * 6));
        const scale = 1.035 / (1 - .76 * t);
        const enter = Math.min(1, t / .41);
        const pass = Math.min(1, (1 - t) / (i ? .4 : .31));
        // Thin the low deck after crossing it. At full opacity it hid
        // the approaching river until the renderer happened to be ready.
        const density = i ? 1 : 1 - .62 * alpha(Math.min(1, Math.max(0, (t - .36) / .35)));
        return {
          offset, opacity: alpha(enter) * alpha(pass) * density,
          transform: `translateX(${wind * (scale - 1) * 2}%) scale(${scale})`,
        };
      }), { duration, fill: "both", delay: i ? -duration * (.045 + i / 3) : 0 });
      flight.startTime = start;
    }
    // Let the detailed banks replace the first-paint grain as they form.
    dawn?.animate([{ opacity: 1 }, { opacity: .22 }], { duration: 590, fill: "forwards" });
    mist.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 315 });
    performance.mark("watershed-clouds");
  }
  let fading = false;
  function clearTitle() {
    if (fading) return;
    fading = true;
    title.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 420, fill: "forwards" });
  }
  function reveal(elapsed: number) {
    // Long arrivals expose the riverbed in clear air. Hold the near
    // material longer while the sky and upper slopes come into focus.
    const duration = 360 + 210 * alpha(Math.min(1, Math.max(0, (elapsed - 2000) / 4700)));
    clearTitle();
    // Clear the skyline first. Keep the last low wisp over the river.
    backdrop.style.maskImage = "linear-gradient(transparent, transparent 29%, black 69%, black)";
    backdrop.style.maskSize = "100% 350%";
    backdrop.animate([{ maskPosition: "0 100%" }, { maskPosition: "0 0%" }],
      { duration: duration * 1.4, fill: "both", easing: "ease-in-out" });
    const fade = backdrop.animate([{ opacity: 1 }, { opacity: 0 }],
      { duration, easing: "ease-in-out", fill: "forwards" });
    mist.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 630, easing: "cubic-bezier(.32,.02,.57,1)", fill: "forwards" });
    return fade;
  }
  return { start, sky, ground, relief, showGround, summits, layers, clearTitle, reveal,
    obscured: () => parseFloat(getComputedStyle(backdrop).opacity) > .2 };
}
