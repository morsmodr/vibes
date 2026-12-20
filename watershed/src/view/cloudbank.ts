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
  // Precompute the interpolation weights for each octave.
  for (let level = 7, weight = 1; level >= 0; level--, weight *= 0.61) {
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
  // Project clusters of overlapping domes onto the three flight levels.
  // Smaller billows gather on their shoulders and break the silhouette.
  const height = h / bankCount;
  const domes = new Float32Array(mass.length);
  function billow(cx: number, cy: number, radius: number) {
    const x0 = Math.max(0, Math.floor(cx - radius));
    const x1 = Math.min(w, Math.ceil(cx + radius));
    const y1 = Math.min(h, Math.ceil(cy + radius));
    for (let y = Math.max(0, Math.floor(cy - radius)); y < y1; y++) {
      const r2 = radius * radius - (y - cy) ** 2;
      for (let x = x0; x < x1; x++) {
        const z2 = r2 - (x - cx) ** 2;
        const i = y * w + x;
        if (z2 > domes[i]) domes[i] = z2;
      }
    }
  }
  for (let j = 0; j < 38; j++) {
    const x = random() * w, y = random() * h;
    const size = 36 + random() * 52;
    billow(x, y, size);
    for (let k = 0; k < 19; k++) {
      const angle = random() * Math.PI * 2;
      const r = size * (0.62 + random() * 0.78);
      billow(x + r * Math.cos(angle), y + r * Math.sin(angle), size * (0.16 + 0.48 * random()));
    }
  }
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
      top[pad + i] = Math.max(0, Math.sqrt(domes[j]) * depth + 22 * mass[j] + 12 * mass[i] - 6);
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

export function opening({ basin }: Valley, wind: number, animate: boolean) {
  const sky = document.createElement("div");
  sky.setAttribute("aria-hidden", "true");
  sky.style.cssText = "position:fixed;inset:0;overflow:hidden;pointer-events:none;z-index:20";
  const light = basin ? "#efae77" : "#a8c9d6";
  const backdrop = document.createElement("div");
  backdrop.style.cssText = `position:absolute;inset:0;background:radial-gradient(ellipse at 38% 0%,#fff2c9,${light} 31%,#456177 81%,#2f4456)`;
  const ground = document.createElement("canvas");
  ground.style.cssText = "position:absolute;width:100%;height:100%;opacity:0;transition:opacity .6s";
  const mist = document.createElement("div");
  mist.style.cssText = "position:absolute;inset:0;background:linear-gradient(155deg,#ffefbe55,transparent 43%,#213e515e)";
  const title = document.createElement("div");
  title.textContent = "Watershed";
  title.style.cssText = `position:absolute;inset:0;display:grid;place-items:center;
    background:radial-gradient(ellipse at center,#10273669,transparent 64%);
    font:italic 400 clamp(52px,9vw,112px)/1 var(--water,Georgia,serif);letter-spacing:-.04em;
    text-shadow:0 2px 17px #10262ca3;color:#fff9e8`;
  backdrop.append(ground);
  sky.append(backdrop, mist, title);
  document.body.append(sky);
  if (animate) title.animate([{ transform: "translateY(1.6%) scale(.94)" }, { transform: "none" }],
    { duration: 2800, easing: "ease-out" });
  performance.mark("watershed-sky");

  function layers(field: ImageData) {
    for (let i = 0; i < bankCount; i++) {
      const layer = document.createElement("canvas");
      layer.width = field.width;
      const h = layer.height = field.height / bankCount;
      layer.getContext("2d")!.putImageData(field, 0, -i * h, 0, i * h, field.width, h);
      layer.style.cssText = "position:absolute;inset:0;width:100%;height:100%;object-fit:cover";
      layer.style.objectPosition = `${[36, 70, 51][i]}% ${[12, 93, 47][i]}%`;
      mist.append(layer);
      const duration = 4840 + i * 170;
      layer.animate([0, 0.23, 0.52, 0.78, 1].map((t, j) => {
        const scale = 1.12 / (1 - t * .74);
        return {
          offset: t, opacity: [0, 0.59, 0.98, 0.62, 0][j],
          transform: `translate3d(${wind * (t - .14) * 29}%,${(t - .1) * (i - .75) * 40}%,0) scale(${scale})`,
        };
      }), { duration, iterations: Infinity, delay: -duration * (0.16 + i / 3) });
    }
    mist.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 310 });
    performance.mark("watershed-clouds");
  }
  function reveal() {
    // Lose the map first. A last wisp crosses the real mountains as the
    // camera tips forward, hiding differences in relief and river width.
    title.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 380, fill: "forwards" });
    backdrop.animate([{ opacity: 1 }, { opacity: 0 }],
      { duration: 530, easing: "ease-in-out", fill: "forwards" });
    mist.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 1020, easing: "ease-in", fill: "forwards" });
    // The bank closest to the eye rushes past first. Keep the individual
    // drift animations running underneath the acceleration.
    for (const layer of mist.children) {
      const progress = Number(layer.getAnimations()[0]?.effect?.getComputedTiming().progress ?? 0);
      layer.animate([{ scale: "1" }, { scale: String(1.22 + 1.03 * progress) }],
        { duration: 1020, easing: "ease-in", fill: "forwards" });
    }
  }
  return { sky, ground, layers, reveal };
}
